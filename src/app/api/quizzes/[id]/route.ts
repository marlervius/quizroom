import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateRoomCode } from "@/lib/room-code";
import {
  sanitizeQuizSettings,
  validateQuestionsPayload,
} from "@/lib/quizzes/validation";
import {
  parseBluffConfig,
  parseClosestConfig,
  parseFreeTextConfig,
  parseQuestionType,
  toQuestionOptions,
} from "@/lib/game/room-state";
import type { Json } from "@/types/database";
import type { DraftQuestion, QuizSettings } from "@/types/quizrom";

async function getSignedInUserId() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId =
    typeof claimsData?.claims?.sub === "string" ? claimsData.claims.sub : null;
  return { supabase, userId };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const { supabase, userId } = await getSignedInUserId();

  if (!userId) {
    return NextResponse.json(
      { error: "Du må være logget inn for å redigere en lagret quiz." },
      { status: 401 },
    );
  }

  const { data: quiz, error: quizError } = await supabase
    .from("quizzes")
    .select("id, title, settings")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (quizError || !quiz) {
    return NextResponse.json(
      { error: "Fant ikke quizen i biblioteket ditt." },
      { status: 404 },
    );
  }

  const { data: rows, error: qError } = await supabase
    .from("questions")
    .select(
      "id, position, question_type, prompt, options, correct_index, config, fun_fact, time_limit_sec",
    )
    .eq("quiz_id", quiz.id)
    .order("position", { ascending: true });

  if (qError) {
    return NextResponse.json(
      { error: "Kunne ikke laste spørsmålene." },
      { status: 500 },
    );
  }

  const questions: DraftQuestion[] = (rows ?? []).map((row) => {
    const qType = parseQuestionType(row.question_type);
    const config =
      qType === "closest_number"
        ? parseClosestConfig(row.config)
        : qType === "free_text"
          ? parseFreeTextConfig(row.config)
          : qType === "bluff"
            ? parseBluffConfig(row.config)
            : {};

    return {
      id: row.id,
      questionType: qType,
      prompt: row.prompt,
      options: toQuestionOptions(row.options) ?? ["", "", "", ""],
      correctIndex: row.correct_index ?? 0,
      config,
      funFact: row.fun_fact ?? "",
      timeLimitSec: row.time_limit_sec,
    };
  });

  return NextResponse.json({
    id: quiz.id,
    title: quiz.title,
    settings: (quiz.settings ?? {}) as QuizSettings,
    questions,
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const { supabase, userId } = await getSignedInUserId();

  if (!userId) {
    return NextResponse.json(
      { error: "Du må være logget inn for å oppdatere en quiz." },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Ugyldig JSON i forespørselen." },
      { status: 400 },
    );
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 1 || title.length > 140) {
    return NextResponse.json(
      { error: "Quizen må ha en tittel (1–140 tegn)." },
      { status: 400 },
    );
  }

  const validatedQuestions = validateQuestionsPayload(body.questions);
  if (typeof validatedQuestions === "string") {
    return NextResponse.json({ error: validatedQuestions }, { status: 400 });
  }

  const settings = sanitizeQuizSettings(body.settings);
  const createRoom = Boolean(body.createRoom);

  const { data: existing, error: fetchError } = await supabase
    .from("quizzes")
    .select("id")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (fetchError || !existing) {
    return NextResponse.json(
      { error: "Fant ikke quizen i biblioteket ditt." },
      { status: 404 },
    );
  }

  const { error: updateQuizError } = await supabase
    .from("quizzes")
    .update({ title, settings })
    .eq("id", id)
    .eq("owner_id", userId);

  if (updateQuizError) {
    return NextResponse.json(
      { error: "Kunne ikke oppdatere quizen." },
      { status: 500 },
    );
  }

  // Replace questions cleanly under RLS
  const { error: deleteError } = await supabase
    .from("questions")
    .delete()
    .eq("quiz_id", id);

  if (deleteError) {
    return NextResponse.json(
      { error: "Kunne ikke oppdatere spørsmålene." },
      { status: 500 },
    );
  }

  const { error: insertError } = await supabase.from("questions").insert(
    validatedQuestions.map((q) => ({
      quiz_id: id,
      position: q.position,
      question_type: q.question_type,
      prompt: q.prompt,
      options: (q.options as Json | null) ?? null,
      correct_index: q.correct_index,
      config: q.config,
      fun_fact: q.fun_fact,
      time_limit_sec: q.time_limit_sec,
    })),
  );

  if (insertError) {
    return NextResponse.json(
      { error: "Kunne ikke lagre oppdaterte spørsmål." },
      { status: 500 },
    );
  }

  if (!createRoom) {
    return NextResponse.json({ quizId: id, updated: true });
  }

  const admin = createAdminClient();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode(4);
    const { data: room, error: roomError } = await admin
      .from("rooms")
      .insert({
        code,
        quiz_id: id,
        status: "lobby",
        current_question_index: 0,
      })
      .select("id, code, host_secret")
      .single();

    if (!roomError && room) {
      return NextResponse.json({
        quizId: id,
        roomId: room.id,
        roomCode: room.code,
        hostSecret: room.host_secret,
      });
    }

    if (roomError?.code !== "23505") {
      return NextResponse.json(
        { error: "Quizen ble lagret, men kunne ikke opprette rom." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    { error: "Kunne ikke generere en ledig romkode." },
    { status: 500 },
  );
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const { supabase, userId } = await getSignedInUserId();

  if (!userId) {
    return NextResponse.json(
      { error: "Du må være logget inn for å slette en quiz." },
      { status: 401 },
    );
  }

  const { data: deleted, error } = await supabase
    .from("quizzes")
    .delete()
    .eq("id", id)
    .eq("owner_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: "Kunne ikke slette quizen." },
      { status: 500 },
    );
  }

  if (!deleted) {
    return NextResponse.json(
      { error: "Fant ikke quizen i biblioteket ditt." },
      { status: 404 },
    );
  }

  return NextResponse.json({ deleted: true, id: deleted.id });
}

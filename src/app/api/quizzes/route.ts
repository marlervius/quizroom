import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { generateRoomCode } from "@/lib/room-code";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  sanitizeQuizSettings,
  validateQuestionsPayload,
} from "@/lib/quizzes/validation";
import type { Json } from "@/types/database";

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, {
    bucket: "quiz-create",
    limit: 15,
    windowMs: 5 * 60_000,
  });
  if (limited) return limited;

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
  const createRoom = body.createRoom !== false;

  // Optional host authentication: attach owner_id if logged in, otherwise null (guest host)
  let ownerId: string | null = null;
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    if (typeof data?.claims?.sub === "string") {
      ownerId = data.claims.sub;
    }
  } catch {
    // Guest host without session
  }

  if (!createRoom && !ownerId) {
    return NextResponse.json(
      { error: "Logg inn under «Mine quizer» for å lagre utkast uten å starte et rom." },
      { status: 401 },
    );
  }

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Supabase-servernøkkel mangler.";
    return NextResponse.json({ error: message }, { status: 503 });
  }

  const { data: quiz, error: quizError } = await admin
    .from("quizzes")
    .insert({
      owner_id: ownerId,
      title,
      settings,
    })
    .select("id")
    .single();

  if (quizError || !quiz) {
    return NextResponse.json(
      { error: "Kunne ikke lagre quizen i databasen." },
      { status: 500 },
    );
  }

  const questionRows = validatedQuestions.map((q) => ({
    quiz_id: quiz.id,
    position: q.position,
    question_type: q.question_type,
    prompt: q.prompt,
    options: (q.options as Json | null) ?? null,
    correct_index: q.correct_index,
    config: q.config,
    fun_fact: q.fun_fact,
    time_limit_sec: q.time_limit_sec,
  }));

  const { error: questionsError } = await admin
    .from("questions")
    .insert(questionRows);

  if (questionsError) {
    await admin.from("quizzes").delete().eq("id", quiz.id);
    return NextResponse.json(
      { error: "Kunne ikke lagre spørsmålene i databasen." },
      { status: 500 },
    );
  }

  if (!createRoom) {
    return NextResponse.json({ quizId: quiz.id }, { status: 201 });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode(4);
    const { data: room, error: roomError } = await admin
      .from("rooms")
      .insert({
        code,
        quiz_id: quiz.id,
        status: "lobby",
        current_question_index: 0,
      })
      .select("id, code, host_secret")
      .single();

    if (!roomError && room) {
      return NextResponse.json(
        {
          quizId: quiz.id,
          roomId: room.id,
          roomCode: room.code,
          hostSecret: room.host_secret,
        },
        { status: 201 },
      );
    }

    if (roomError?.code !== "23505") {
      return NextResponse.json(
        { error: "Quizen ble lagret, men kunne ikke opprette spillrom." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    { error: "Kunne ikke generere en ledig romkode. Prøv igjen." },
    { status: 500 },
  );
}

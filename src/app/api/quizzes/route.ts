import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { generateRoomCode } from "@/lib/room-code";
import type { Json } from "@/types/database";
import type { QuizSettings } from "@/types/quizrom";

interface IncomingQuestion {
  prompt: unknown;
  options: unknown;
  correctIndex: unknown;
  funFact?: unknown;
  timeLimitSec?: unknown;
}

interface ValidatedQuestion {
  position: number;
  prompt: string;
  options: [string, string, string, string];
  correct_index: number;
  fun_fact: string | null;
  time_limit_sec: number;
}

function validateQuestions(raw: unknown): ValidatedQuestion[] | string {
  if (!Array.isArray(raw) || raw.length === 0) {
    return "Quizen må inneholde minst ett spørsmål.";
  }
  if (raw.length > 50) {
    return "Quizen kan ha maks 50 spørsmål i v1.";
  }

  const validated: ValidatedQuestion[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as IncomingQuestion | null;
    if (!item || typeof item !== "object") {
      return `Spørsmål ${i + 1} er ugyldig.`;
    }

    const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!prompt) {
      return `Spørsmål ${i + 1} mangler spørsmålstekst.`;
    }

    if (!Array.isArray(item.options) || item.options.length !== 4) {
      return `Spørsmål ${i + 1} må ha nøyaktig 4 svaralternativer.`;
    }

    const options = item.options.map((opt) =>
      typeof opt === "string" ? opt.trim() : "",
    );
    if (options.some((opt) => opt.length === 0)) {
      return `Alle 4 svaralternativer i spørsmål ${i + 1} må fylles ut.`;
    }

    const correctIndex =
      typeof item.correctIndex === "number"
        ? Math.trunc(item.correctIndex)
        : -1;
    if (correctIndex < 0 || correctIndex > 3) {
      return `Spørsmål ${i + 1} må ha et gyldig riktig svar (A–D).`;
    }

    const rawTime =
      typeof item.timeLimitSec === "number"
        ? Math.trunc(item.timeLimitSec)
        : 20;
    const timeLimitSec = Math.min(Math.max(rawTime, 5), 120);

    const funFact =
      typeof item.funFact === "string" && item.funFact.trim().length > 0
        ? item.funFact.trim()
        : null;

    validated.push({
      position: i,
      prompt,
      options: options as [string, string, string, string],
      correct_index: correctIndex,
      fun_fact: funFact,
      time_limit_sec: timeLimitSec,
    });
  }

  return validated;
}

export async function POST(request: Request) {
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

  const validatedQuestions = validateQuestions(body.questions);
  if (typeof validatedQuestions === "string") {
    return NextResponse.json({ error: validatedQuestions }, { status: 400 });
  }

  const rawSettings =
    body.settings && typeof body.settings === "object"
      ? (body.settings as QuizSettings)
      : {};
  const settings: Json = {
    theme: typeof rawSettings.theme === "string" ? rawSettings.theme.trim() : "",
    keywords: Array.isArray(rawSettings.keywords)
      ? rawSettings.keywords.filter((k): k is string => typeof k === "string")
      : [],
    difficulty: rawSettings.difficulty ?? "middels",
    tone: rawSettings.tone ?? "pubquiz",
    timeBonus: rawSettings.timeBonus !== false,
    defaultTimeLimitSec:
      typeof rawSettings.defaultTimeLimitSec === "number"
        ? Math.min(Math.max(Math.trunc(rawSettings.defaultTimeLimitSec), 5), 120)
        : 20,
  };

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
    prompt: q.prompt,
    options: q.options as Json,
    correct_index: q.correct_index,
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

  // Generate a unique 4-char room code (retry on collision)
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

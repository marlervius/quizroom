import { NextResponse } from "next/server";
import { generateQuizDraft } from "@/lib/ai/quiz-generator";
import type { QuizDifficulty, QuizTone } from "@/types/quizrom";

const VALID_DIFFICULTIES = new Set<QuizDifficulty>([
  "lett",
  "middels",
  "vanskelig",
]);
const VALID_TONES = new Set<QuizTone>([
  "folkelig",
  "pubquiz",
  "nerdete",
  "leken",
]);

function parseKeywords(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 12);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 12);
  }
  return [];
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

  const theme = typeof body.theme === "string" ? body.theme.trim() : "";
  if (theme.length < 2 || theme.length > 140) {
    return NextResponse.json(
      { error: "Oppgi et tema på mellom 2 og 140 tegn." },
      { status: 400 },
    );
  }

  const difficulty = VALID_DIFFICULTIES.has(body.difficulty as QuizDifficulty)
    ? (body.difficulty as QuizDifficulty)
    : "middels";

  const tone = VALID_TONES.has(body.tone as QuizTone)
    ? (body.tone as QuizTone)
    : "pubquiz";

  const rawCount =
    typeof body.questionCount === "number" ? Math.trunc(body.questionCount) : 8;
  const questionCount = Math.min(Math.max(rawCount, 3), 20);

  const rawTimeLimit =
    typeof body.defaultTimeLimitSec === "number"
      ? Math.trunc(body.defaultTimeLimitSec)
      : 20;
  const defaultTimeLimitSec = Math.min(Math.max(rawTimeLimit, 5), 120);

  const keywords = parseKeywords(body.keywords);

  try {
    const draft = await generateQuizDraft({
      theme,
      keywords,
      difficulty,
      tone,
      questionCount,
      defaultTimeLimitSec,
    });
    return NextResponse.json(draft);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Kunne ikke generere quiz med AI.";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

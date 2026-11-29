import { NextResponse } from "next/server";
import { regenerateSingleQuestion } from "@/lib/ai/quiz-generator";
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
      { error: "Oppgi et tema for å regenerere et spørsmål." },
      { status: 400 },
    );
  }

  const difficulty = VALID_DIFFICULTIES.has(body.difficulty as QuizDifficulty)
    ? (body.difficulty as QuizDifficulty)
    : "middels";

  const tone = VALID_TONES.has(body.tone as QuizTone)
    ? (body.tone as QuizTone)
    : "pubquiz";

  const rawTimeLimit =
    typeof body.defaultTimeLimitSec === "number"
      ? Math.trunc(body.defaultTimeLimitSec)
      : 20;
  const defaultTimeLimitSec = Math.min(Math.max(rawTimeLimit, 5), 120);

  const keywords = Array.isArray(body.keywords)
    ? body.keywords
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12)
    : typeof body.keywords === "string"
      ? body.keywords
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 12)
      : [];

  const existingPrompts = Array.isArray(body.existingPrompts)
    ? body.existingPrompts
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 30)
    : [];

  try {
    const question = await regenerateSingleQuestion({
      theme,
      keywords,
      difficulty,
      tone,
      existingPrompts,
      defaultTimeLimitSec,
    });
    return NextResponse.json({ question });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Kunne ikke regenerere spørsmålet.";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

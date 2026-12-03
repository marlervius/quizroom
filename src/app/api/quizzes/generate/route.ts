import { NextResponse } from "next/server";
import {
  generateQuizDraft,
  type SourceFileInput,
} from "@/lib/ai/quiz-generator";
import { enforceRateLimit } from "@/lib/rate-limit";
import type { QuestionType, QuizDifficulty, QuizTone } from "@/types/quizrom";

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
const VALID_QUESTION_TYPES = new Set<QuestionType>([
  "multiple_choice",
  "closest_number",
  "free_text",
  "bluff",
]);
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "text/plain",
  "text/markdown",
  "text/csv",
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

function parsePublicHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host === "0.0.0.0" ||
      host.endsWith(".local")
    ) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function parseSourceFile(raw: unknown): SourceFileInput | null | string {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const base64 = typeof obj.base64 === "string" ? obj.base64.trim() : "";
  const mimeType =
    typeof obj.mimeType === "string" ? obj.mimeType.trim().toLowerCase() : "";
  const fileName =
    typeof obj.fileName === "string" ? obj.fileName.trim().slice(0, 120) : undefined;

  if (!base64 || !mimeType) return null;
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
    return "Filtypen støttes ikke. Last opp PDF, bilde (PNG/JPG/WebP) eller tekstfil.";
  }
  // Max ~6 MB decoded (~8 MB base64)
  if (base64.length > 8_500_000) {
    return "Filen er for stor (maks 6 MB).";
  }

  return { base64, mimeType, fileName };
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(
    request,
    { bucket: "quiz-generate", limit: 8, windowMs: 5 * 60_000 },
    "Du har generert mange quizer på kort tid. Vent litt før du prøver igjen.",
  );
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

  const theme = typeof body.theme === "string" ? body.theme.trim() : "";
  const sourceText =
    typeof body.sourceText === "string"
      ? body.sourceText.trim().slice(0, 25_000)
      : "";
  const rawSourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
  const sourceUrl = parsePublicHttpUrl(rawSourceUrl);
  if (rawSourceUrl && !sourceUrl) {
    return NextResponse.json(
      { error: "Oppgi en gyldig offentlig nettadresse (https://...)." },
      { status: 400 },
    );
  }

  const parsedFile = parseSourceFile(body.sourceFile);
  if (typeof parsedFile === "string") {
    return NextResponse.json({ error: parsedFile }, { status: 400 });
  }

  if (
    theme.length < 2 &&
    sourceText.length < 20 &&
    !sourceUrl &&
    !parsedFile
  ) {
    return NextResponse.json(
      {
        error:
          "Oppgi et tema (minst 2 tegn), eller legg ved tekst, en nettside-URL eller en fil.",
      },
      { status: 400 },
    );
  }

  if (theme.length > 140) {
    return NextResponse.json(
      { error: "Temaet kan være maks 140 tegn." },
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

  const rawTypes = Array.isArray(body.questionTypes)
    ? body.questionTypes.filter((t): t is QuestionType =>
        VALID_QUESTION_TYPES.has(t as QuestionType),
      )
    : [];
  const questionTypes: QuestionType[] =
    rawTypes.length > 0 ? rawTypes : ["multiple_choice"];

  const useSearchGrounding = Boolean(body.useSearchGrounding);

  try {
    const draft = await generateQuizDraft({
      theme,
      keywords,
      difficulty,
      tone,
      questionCount,
      defaultTimeLimitSec,
      questionTypes,
      sourceText: sourceText || undefined,
      sourceUrl,
      sourceFile: parsedFile,
      useSearchGrounding,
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

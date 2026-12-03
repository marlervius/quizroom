import type { Json } from "@/types/database";
import type {
  HostPersona,
  QuestionType,
  QuizDifficulty,
  QuizSettings,
  QuizTone,
} from "@/types/quizrom";

const VALID_QUESTION_TYPES = new Set<QuestionType>([
  "multiple_choice",
  "closest_number",
  "free_text",
  "bluff",
]);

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

const VALID_PERSONAS = new Set<HostPersona>([
  "pubvert",
  "gameshow",
  "hyttevert",
]);

export interface ValidatedQuestionRow {
  position: number;
  question_type: QuestionType;
  prompt: string;
  options: [string, string, string, string] | null;
  correct_index: number | null;
  config: NonNullable<Json>;
  fun_fact: string | null;
  time_limit_sec: number;
}

export function validateQuestionsPayload(
  raw: unknown,
): ValidatedQuestionRow[] | string {
  if (!Array.isArray(raw) || raw.length === 0) {
    return "Quizen må inneholde minst ett spørsmål.";
  }
  if (raw.length > 50) {
    return "Quizen kan ha maks 50 spørsmål.";
  }

  const validated: ValidatedQuestionRow[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") {
      return `Spørsmål ${i + 1} er ugyldig.`;
    }

    const questionType: QuestionType = VALID_QUESTION_TYPES.has(
      item.questionType as QuestionType,
    )
      ? (item.questionType as QuestionType)
      : "multiple_choice";

    const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!prompt) {
      return `Spørsmål ${i + 1} mangler spørsmålstekst.`;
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

    if (questionType === "multiple_choice") {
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

      validated.push({
        position: i,
        question_type: "multiple_choice",
        prompt,
        options: options as [string, string, string, string],
        correct_index: correctIndex,
        config: {},
        fun_fact: funFact,
        time_limit_sec: timeLimitSec,
      });
      continue;
    }

    const cfg =
      item.config && typeof item.config === "object"
        ? (item.config as Record<string, unknown>)
        : {};

    if (questionType === "closest_number") {
      const target =
        typeof cfg.target === "number" && Number.isFinite(cfg.target)
          ? cfg.target
          : NaN;
      const min =
        typeof cfg.min === "number" && Number.isFinite(cfg.min) ? cfg.min : NaN;
      const max =
        typeof cfg.max === "number" && Number.isFinite(cfg.max) ? cfg.max : NaN;
      if (!Number.isFinite(target) || !Number.isFinite(min) || !Number.isFinite(max)) {
        return `Spørsmål ${i + 1} (Nærmest vinner) må ha gyldig fasit, min og maks.`;
      }
      if (max <= min) {
        return `Spørsmål ${i + 1} må ha maks-verdi som er større enn min-verdi.`;
      }
      if (target < min || target > max) {
        return `Fasit på spørsmål ${i + 1} må ligge mellom min og maks.`;
      }
      const step =
        typeof cfg.step === "number" && Number.isFinite(cfg.step) && cfg.step > 0
          ? cfg.step
          : 1;
      const unit =
        typeof cfg.unit === "string" && cfg.unit.trim()
          ? cfg.unit.trim().slice(0, 24)
          : "";
      const exactTolerance =
        typeof cfg.exactTolerance === "number" &&
        Number.isFinite(cfg.exactTolerance) &&
        cfg.exactTolerance >= 0
          ? cfg.exactTolerance
          : 0;

      validated.push({
        position: i,
        question_type: "closest_number",
        prompt,
        options: null,
        correct_index: null,
        config: {
          target,
          min,
          max,
          step,
          ...(unit ? { unit } : {}),
          exactTolerance,
        },
        fun_fact: funFact,
        time_limit_sec: timeLimitSec,
      });
      continue;
    }

    if (questionType === "free_text") {
      const acceptedAnswers = Array.isArray(cfg.acceptedAnswers)
        ? cfg.acceptedAnswers
            .filter((s): s is string => typeof s === "string")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
      if (acceptedAnswers.length === 0) {
        return `Spørsmål ${i + 1} (Fritekst) må ha minst ett godkjent fasitsvar.`;
      }
      const hint =
        typeof cfg.hint === "string" && cfg.hint.trim()
          ? cfg.hint.trim().slice(0, 120)
          : null;

      validated.push({
        position: i,
        question_type: "free_text",
        prompt,
        options: null,
        correct_index: null,
        config: {
          acceptedAnswers,
          hint,
        },
        fun_fact: funFact,
        time_limit_sec: timeLimitSec,
      });
      continue;
    }

    // bluff
    const realAnswer =
      typeof cfg.realAnswer === "string" ? cfg.realAnswer.trim() : "";
    if (!realAnswer || realAnswer.length > 80) {
      return `Spørsmål ${i + 1} (Bløffmaker) må ha et ekte svar (1–80 tegn).`;
    }
    const placeholder =
      typeof cfg.placeholder === "string" && cfg.placeholder.trim()
        ? cfg.placeholder.trim().slice(0, 100)
        : "Skriv en troverdig løgn …";

    validated.push({
      position: i,
      question_type: "bluff",
      prompt,
      options: null,
      correct_index: null,
      config: {
        realAnswer,
        placeholder,
      },
      fun_fact: funFact,
      time_limit_sec: timeLimitSec,
    });
  }

  return validated;
}

export function sanitizeQuizSettings(raw: unknown): NonNullable<Json> {
  const s =
    raw && typeof raw === "object" ? (raw as QuizSettings) : {};

  const difficulty: QuizDifficulty = VALID_DIFFICULTIES.has(
    s.difficulty as QuizDifficulty,
  )
    ? (s.difficulty as QuizDifficulty)
    : "middels";

  const tone: QuizTone = VALID_TONES.has(s.tone as QuizTone)
    ? (s.tone as QuizTone)
    : "pubquiz";

  const hostPersona: HostPersona = VALID_PERSONAS.has(
    s.hostPersona as HostPersona,
  )
    ? (s.hostPersona as HostPersona)
    : "pubvert";

  const questionTypes: QuestionType[] = Array.isArray(s.questionTypes)
    ? s.questionTypes.filter((t): t is QuestionType =>
        VALID_QUESTION_TYPES.has(t),
      )
    : ["multiple_choice"];

  return {
    theme: typeof s.theme === "string" ? s.theme.trim().slice(0, 140) : "",
    keywords: Array.isArray(s.keywords)
      ? s.keywords
          .filter((k): k is string => typeof k === "string")
          .map((k) => k.trim())
          .filter(Boolean)
          .slice(0, 12)
      : [],
    difficulty,
    tone,
    timeBonus: s.timeBonus !== false,
    defaultTimeLimitSec:
      typeof s.defaultTimeLimitSec === "number"
        ? Math.min(Math.max(Math.trunc(s.defaultTimeLimitSec), 5), 120)
        : 20,
    hostPersona,
    aiCommentary: s.aiCommentary !== false,
    questionTypes:
      questionTypes.length > 0 ? questionTypes : ["multiple_choice"],
    useSearchGrounding: Boolean(s.useSearchGrounding),
  };
}

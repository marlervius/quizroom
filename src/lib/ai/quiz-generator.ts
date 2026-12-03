import { GoogleGenAI } from "@google/genai";
import type {
  BluffConfig,
  ClosestNumberConfig,
  DraftQuestion,
  FreeTextConfig,
  QuestionOptions,
  QuestionType,
  QuizDifficulty,
  QuizTone,
} from "@/types/quizrom";

const QUIZ_MODEL = "gemini-4-hydrogen";

export type { DraftQuestion };

export interface GeneratedQuizDraft {
  title: string;
  questions: DraftQuestion[];
}

export interface SourceFileInput {
  base64: string;
  mimeType: string;
  fileName?: string;
}

export interface GenerateQuizInput {
  theme: string;
  keywords?: string[];
  difficulty: QuizDifficulty;
  tone: QuizTone;
  questionCount: number;
  defaultTimeLimitSec: number;
  questionTypes?: QuestionType[];
  sourceText?: string;
  sourceUrl?: string;
  sourceFile?: SourceFileInput | null;
  useSearchGrounding?: boolean;
}

export interface RegenerateQuestionInput {
  theme: string;
  keywords?: string[];
  difficulty: QuizDifficulty;
  tone: QuizTone;
  questionType: QuestionType;
  existingPrompts: string[];
  defaultTimeLimitSec: number;
}

const DIFFICULTY_DESCRIPTION: Record<QuizDifficulty, string> = {
  lett: "Lett — folkelig og tilgjengelig for de fleste, tydelige riktige svar uten obskure feller.",
  middels:
    "Middels — klassisk pubquiz-nivå der man ofte må tenke seg litt om, men der svaret føles rettferdig.",
  vanskelig:
    "Vanskelig — krevende for quiz-entusiaster, med smarte distraktorer og presise fakta.",
};

const TONE_DESCRIPTION: Record<QuizTone, string> = {
  folkelig: "Varm, inkluderende og lettbeint på naturlig norsk bokmål.",
  pubquiz: "Klassisk, kvikk og passe slagferdig pubquiz-vert-tone på bokmål.",
  nerdete: "Entusiastisk, presis og detaljrik med artige fakta på bokmål.",
  leken: "Humørfylt, gøyal og uformell stuequiz-tone på bokmål.",
};

const FORMAT_INSTRUCTIONS: Record<QuestionType, string> = {
  multiple_choice:
    'questionType="multiple_choice": Fyll ut `options` (nøyaktig 4 korte alternativer) og `correctIndex` (0-3).',
  closest_number:
    'questionType="closest_number": Et tall- eller årstallsspørsmål der nærmest vinner! Fyll ut `numberTarget` (fasit), `numberMin`, `numberMax` (fornuftig skala som rommer både for høye og for lave gjett), `numberStep` (f.eks. 1, 5, 10, 100), og `numberUnit` (f.eks. "år", "meter", "km", "millioner", eller "" for årstall).',
  free_text:
    'questionType="free_text": Et kort, utvetydig pubquiz-spørsmål spillerne skriver svaret på selv (1–3 ord). Fyll ut `acceptedAnswers` (array med 1–4 godkjente skriveformer/synonymer, hovedsvaret først) og valgfritt kort `hint`.',
  bluff:
    'questionType="bluff": Et overraskende, artig fakta-spørsmål med et uventet ekte svar (Fibbage/Bløffmaker-stil) der spillerne lett kan dikte opp morsomme løgner! Fyll ut `realAnswer` (kort, 1–5 ord, konkret og overraskende) og `bluffPlaceholder` (eksempel på hva slags type ting man skal dikte opp, uten å røpe svaret).',
};

const QUESTION_ITEM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["questionType", "prompt", "funFact"],
  properties: {
    questionType: {
      type: "string",
      enum: ["multiple_choice", "closest_number", "free_text", "bluff"],
    },
    prompt: {
      type: "string",
      description: "Selvstendig, presist quizspørsmål på norsk bokmål.",
    },
    funFact: {
      type: "string",
      description:
        "Kort, underholdende fun fact eller forklaring (1-2 setninger) som vises etter fasit.",
    },
    options: {
      type: "array",
      items: { type: "string" },
      description:
        "Påkrevd for multiple_choice: nøyaktig 4 korte og tydelige svaralternativer.",
    },
    correctIndex: {
      type: "integer",
      minimum: 0,
      maximum: 3,
      description: "Påkrevd for multiple_choice: indeks (0-3) til riktig svar.",
    },
    numberTarget: {
      type: "number",
      description: "Påkrevd for closest_number: eksakt riktig tall/årstall.",
    },
    numberMin: {
      type: "number",
      description: "Påkrevd for closest_number: nedre grense på slideren.",
    },
    numberMax: {
      type: "number",
      description: "Påkrevd for closest_number: øvre grense på slideren.",
    },
    numberStep: {
      type: "number",
      description: "Stegstørrelse for slideren (f.eks. 1, 5, 10, 50, 100).",
    },
    numberUnit: {
      type: "string",
      description: 'Valgfri enhet som "meter", "km", "%", eller "" for årstall.',
    },
    acceptedAnswers: {
      type: "array",
      items: { type: "string" },
      description:
        "Påkrevd for free_text: 1-4 godkjente svar/synonymer med hovedsvaret først.",
    },
    hint: {
      type: "string",
      description: "Valgfritt lite hint for free_text (uten å avsløre svaret).",
    },
    realAnswer: {
      type: "string",
      description: "Påkrevd for bluff: det ekte, korte og overraskende svaret.",
    },
    bluffPlaceholder: {
      type: "string",
      description:
        'Kort ledetekst i tekstfeltet for bluff, f.eks. "Skriv en troverdig løgn …".',
    },
  },
};

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY mangler i .env.local. Legg inn en Gemini API-nøkkel for å bruke AI-generatoren.",
    );
  }
  return new GoogleGenAI({ apiKey });
}

function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  if (trimmed.startsWith("```")) {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (match?.[1]) return match[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function sanitizeQuestion(
  raw: unknown,
  defaultTimeLimitSec: number,
  fallbackType: QuestionType = "multiple_choice",
): DraftQuestion {
  if (!raw || typeof raw !== "object") {
    throw new Error("AI-svaret manglet gyldig spørsmålsobjekt.");
  }

  const c = raw as Record<string, unknown>;
  const prompt = typeof c.prompt === "string" ? c.prompt.trim() : "";
  if (!prompt) {
    throw new Error("AI-svaret inneholdt et spørsmål uten spørsmålstekst.");
  }

  const rawType = c.questionType;
  const questionType: QuestionType =
    rawType === "multiple_choice" ||
    rawType === "closest_number" ||
    rawType === "free_text" ||
    rawType === "bluff"
      ? rawType
      : fallbackType;

  const funFact = typeof c.funFact === "string" ? c.funFact.trim() : "";

  if (questionType === "multiple_choice") {
    const rawOptions = Array.isArray(c.options) ? c.options : [];
    const cleanedOptions = rawOptions
      .slice(0, 4)
      .map((item) => (typeof item === "string" ? item.trim() : ""));

    if (cleanedOptions.length !== 4 || cleanedOptions.some((o) => !o)) {
      throw new Error(
        "AI-svaret inneholdt et flervalgsspørsmål som manglet 4 svaralternativer.",
      );
    }

    const rawIndex =
      typeof c.correctIndex === "number" ? Math.trunc(c.correctIndex) : 0;
    const correctIndex = Math.min(Math.max(rawIndex, 0), 3);

    return {
      id: crypto.randomUUID(),
      questionType: "multiple_choice",
      prompt,
      options: cleanedOptions as QuestionOptions,
      correctIndex,
      config: {},
      funFact,
      timeLimitSec: defaultTimeLimitSec,
    };
  }

  if (questionType === "closest_number") {
    const target =
      typeof c.numberTarget === "number" && Number.isFinite(c.numberTarget)
        ? c.numberTarget
        : 2000;
    let min =
      typeof c.numberMin === "number" && Number.isFinite(c.numberMin)
        ? c.numberMin
        : Math.floor(target * 0.5);
    let max =
      typeof c.numberMax === "number" && Number.isFinite(c.numberMax)
        ? c.numberMax
        : Math.ceil(target * 1.5);

    if (min > target) min = target - Math.max(10, Math.abs(target) * 0.3);
    if (max < target) max = target + Math.max(10, Math.abs(target) * 0.3);
    if (max <= min) {
      min = target - 50;
      max = target + 50;
    }

    const step =
      typeof c.numberStep === "number" && Number.isFinite(c.numberStep) && c.numberStep > 0
        ? c.numberStep
        : max - min > 1000
          ? 10
          : 1;
    const unit =
      typeof c.numberUnit === "string" && c.numberUnit.trim()
        ? c.numberUnit.trim()
        : undefined;

    const config: ClosestNumberConfig = {
      target,
      min: Math.floor(min),
      max: Math.ceil(max),
      step,
      unit,
      exactTolerance: 0,
    };

    return {
      id: crypto.randomUUID(),
      questionType: "closest_number",
      prompt,
      options: ["", "", "", ""],
      correctIndex: 0,
      config,
      funFact,
      timeLimitSec: Math.max(defaultTimeLimitSec, 20),
    };
  }

  if (questionType === "free_text") {
    const accepted = Array.isArray(c.acceptedAnswers)
      ? c.acceptedAnswers
          .filter((item): item is string => typeof item === "string")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 6)
      : [];

    if (accepted.length === 0) {
      throw new Error("AI-svaret inneholdt et fritekstspørsmål uten fasit.");
    }

    const config: FreeTextConfig = {
      acceptedAnswers: accepted,
      hint: typeof c.hint === "string" && c.hint.trim() ? c.hint.trim() : null,
    };

    return {
      id: crypto.randomUUID(),
      questionType: "free_text",
      prompt,
      options: ["", "", "", ""],
      correctIndex: 0,
      config,
      funFact,
      timeLimitSec: Math.max(defaultTimeLimitSec, 25),
    };
  }

  // bluff
  const realAnswer =
    typeof c.realAnswer === "string" ? c.realAnswer.trim() : "";
  if (!realAnswer) {
    throw new Error("AI-svaret inneholdt et Bløffmaker-spørsmål uten ekte svar.");
  }

  const config: BluffConfig = {
    realAnswer,
    placeholder:
      typeof c.bluffPlaceholder === "string" && c.bluffPlaceholder.trim()
        ? c.bluffPlaceholder.trim()
        : "Skriv en troverdig løgn …",
  };

  return {
    id: crypto.randomUUID(),
    questionType: "bluff",
    prompt,
    options: ["", "", "", ""],
    correctIndex: 0,
    config,
    funFact,
    timeLimitSec: Math.max(defaultTimeLimitSec, 35),
  };
}

function buildMultimodalInput(
  userPrompt: string,
  sourceFile?: SourceFileInput | null,
) {
  if (!sourceFile) return userPrompt;

  const mime = sourceFile.mimeType.toLowerCase();
  if (mime === "application/pdf") {
    return [
      { type: "text" as const, text: userPrompt },
      {
        type: "document" as const,
        data: sourceFile.base64,
        mime_type: "application/pdf" as const,
      },
    ];
  }

  if (
    mime === "image/jpeg" ||
    mime === "image/png" ||
    mime === "image/webp" ||
    mime === "image/gif"
  ) {
    return [
      { type: "text" as const, text: userPrompt },
      {
        type: "image" as const,
        data: sourceFile.base64,
        mime_type: mime,
      },
    ];
  }

  // Plain text / markdown / CSV decoded safely
  const decoded = Buffer.from(sourceFile.base64, "base64")
    .toString("utf8")
    .slice(0, 25_000);
  return `${userPrompt}\n\nVedlagt fil (${sourceFile.fileName ?? "dokument"}):\n${decoded}`;
}

export async function generateQuizDraft(
  input: GenerateQuizInput,
): Promise<GeneratedQuizDraft> {
  const ai = getGenAIClient();
  const count = Math.min(Math.max(Math.trunc(input.questionCount), 3), 20);
  const selectedTypes: QuestionType[] =
    input.questionTypes && input.questionTypes.length > 0
      ? Array.from(new Set(input.questionTypes))
      : ["multiple_choice"];

  const keywordsText =
    input.keywords && input.keywords.length > 0
      ? `Stikkord å inkludere der det passer: ${input.keywords.join(", ")}.`
      : "Ingen ekstra stikkord oppgitt.";

  const formatGuide = selectedTypes
    .map((type) => `- ${FORMAT_INSTRUCTIONS[type]}`)
    .join("\n");

  const systemInstruction = [
    "Du er en dyktig norsk TV- og pubquiz-produsent for appen Quizrom.",
    "Skriv alltid på naturlig, korrekt norsk bokmål.",
    "Sørg for at alle fakta er 100 % korrekte, unngå gjentakelser, og hold formuleringer konsise for TV og mobil.",
    "Bruk KUN rundeformatene som er spesifisert i bestillingen, og fordel dem variert gjennom quizen for god show-rytme.",
    "For multiple_choice: varier riktig svar jevnt mellom indeks 0, 1, 2 og 3.",
    "For bluff: lag spørsmål der det ekte svaret er ekte fakta men såpass overraskende at spillerne kan dikte opp morsomme, troverdige bløffer.",
  ].join(" ");

  const promptParts = [
    `Lag en komplett quiz med nøyaktig ${count} spørsmål.`,
    input.theme ? `Tema / tittel-inspirasjon: ${input.theme}` : "",
    keywordsText,
    `Vanskelighetsgrad: ${DIFFICULTY_DESCRIPTION[input.difficulty]}`,
    `Tone: ${TONE_DESCRIPTION[input.tone]}`,
    `Tillatte rundeformater (fordel jevnt mellom disse):\n${formatGuide}`,
    input.sourceText?.trim()
      ? `BRUK DETTE KILDEMATERIALET som hovedgrunnlag for spørsmålene (lag gjerne personlige, morsomme og presise spørsmål basert på detaljene):\n"""\n${input.sourceText.trim().slice(0, 25_000)}\n"""`
      : "",
    input.sourceUrl?.trim()
      ? `Les innholdet på denne nettsiden og lag quizen basert på den: ${input.sourceUrl.trim()}`
      : "",
    input.sourceFile
      ? `Bruk den vedlagte filen (${input.sourceFile.fileName ?? "vedlegg"}) som hovedkilde for spørsmålene.`
      : "",
    input.useSearchGrounding
      ? "Bruk Google-søk til å finne ferske, dagsaktuelle og faktasjekkede hendelser/tall der det er relevant."
      : "",
    "Lag også en fengende, kort norsk tittel til quizen.",
    "Returner KUN gyldig JSON med feltene { title, questions }.",
  ].filter(Boolean);

  const userPrompt = promptParts.join("\n\n");

  const tools: Array<{ type: "google_search" } | { type: "url_context" }> = [];
  if (input.useSearchGrounding) {
    tools.push({ type: "google_search" });
  }
  if (input.sourceUrl?.trim()) {
    tools.push({ type: "url_context" });
  }

  const interaction = await ai.interactions.create({
    model: QUIZ_MODEL,
    system_instruction: systemInstruction,
    input: buildMultimodalInput(userPrompt, input.sourceFile),
    ...(tools.length > 0 ? { tools } : {}),
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["title", "questions"],
        properties: {
          title: {
            type: "string",
            description: "Kort og fengende norsk tittel på quizen.",
          },
          questions: {
            type: "array",
            minItems: count,
            maxItems: count,
            items: QUESTION_ITEM_SCHEMA,
          },
        },
      },
    },
  });

  const rawText = interaction.output_text;
  if (!rawText) {
    throw new Error("Gemini returnerte tomt svar. Prøv igjen.");
  }

  let parsed: { title?: unknown; questions?: unknown };
  try {
    parsed = JSON.parse(extractJsonText(rawText));
  } catch {
    throw new Error("Kunne ikke tolke JSON fra Gemini. Prøv igjen.");
  }

  const title =
    typeof parsed.title === "string" && parsed.title.trim().length > 0
      ? parsed.title.trim()
      : input.theme.trim() || "Ny Quizrom-quiz";

  if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
    throw new Error("AI-genereringen returnerte ingen spørsmål.");
  }

  const questions = parsed.questions.map((item, idx) =>
    sanitizeQuestion(
      item,
      input.defaultTimeLimitSec,
      selectedTypes[idx % selectedTypes.length],
    ),
  );

  return { title, questions };
}

export async function regenerateSingleQuestion(
  input: RegenerateQuestionInput,
): Promise<DraftQuestion> {
  const ai = getGenAIClient();
  const keywordsText =
    input.keywords && input.keywords.length > 0
      ? `Stikkord: ${input.keywords.join(", ")}.`
      : "Ingen ekstra stikkord oppgitt.";

  const avoidList =
    input.existingPrompts.length > 0
      ? `IKKE gjenta eller lag varianter av disse eksisterende spørsmålene:\n${input.existingPrompts
          .slice(0, 25)
          .map((p, i) => `${i + 1}. ${p}`)
          .join("\n")}`
      : "";

  const systemInstruction = [
    "Du er en dyktig norsk quizforfatter for stue- og pubquiz-appen Quizrom.",
    "Skriv på naturlig norsk bokmål.",
    "Lag nøyaktig 1 helt nytt, fakta-korrekt spørsmål i akkurat det etterspurte formatet, med kort fun fact.",
  ].join(" ");

  const userPrompt = [
    `Lag ett nytt quizspørsmål innen temaet: ${input.theme}`,
    `Påkrevd format: ${FORMAT_INSTRUCTIONS[input.questionType]}`,
    keywordsText,
    `Vanskelighetsgrad: ${DIFFICULTY_DESCRIPTION[input.difficulty]}`,
    `Tone: ${TONE_DESCRIPTION[input.tone]}`,
    avoidList,
  ]
    .filter(Boolean)
    .join("\n\n");

  const interaction = await ai.interactions.create({
    model: QUIZ_MODEL,
    system_instruction: systemInstruction,
    input: userPrompt,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: QUESTION_ITEM_SCHEMA,
    },
  });

  const rawText = interaction.output_text;
  if (!rawText) {
    throw new Error("Gemini returnerte tomt svar. Prøv igjen.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonText(rawText));
  } catch {
    throw new Error("Kunne ikke tolke JSON fra Gemini. Prøv igjen.");
  }

  return sanitizeQuestion(parsed, input.defaultTimeLimitSec, input.questionType);
}

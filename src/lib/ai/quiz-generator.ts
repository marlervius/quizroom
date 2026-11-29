import { GoogleGenAI } from "@google/genai";
import type {
  QuestionOptions,
  QuizDifficulty,
  QuizTone,
} from "@/types/quizrom";

const QUIZ_MODEL = "gemini-4-hydrogen";

export interface DraftQuestion {
  id: string;
  prompt: string;
  options: QuestionOptions;
  correctIndex: number;
  funFact: string;
  timeLimitSec: number;
}

export interface GeneratedQuizDraft {
  title: string;
  questions: DraftQuestion[];
}

export interface GenerateQuizInput {
  theme: string;
  keywords?: string[];
  difficulty: QuizDifficulty;
  tone: QuizTone;
  questionCount: number;
  defaultTimeLimitSec: number;
}

export interface RegenerateQuestionInput {
  theme: string;
  keywords?: string[];
  difficulty: QuizDifficulty;
  tone: QuizTone;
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

const QUESTION_ITEM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["prompt", "options", "correctIndex", "funFact"],
  properties: {
    prompt: {
      type: "string",
      description: "Selvstendig, presist quizspørsmål på norsk bokmål.",
    },
    options: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string" },
      description: "Nøyaktig 4 korte og tydelige svaralternativer.",
    },
    correctIndex: {
      type: "integer",
      minimum: 0,
      maximum: 3,
      description: "Indeksen (0-3) til det eneste riktige svaret i options.",
    },
    funFact: {
      type: "string",
      description:
        "Kort, underholdende fun fact eller forklaring (1-2 setninger) som vises etter fasit.",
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

function sanitizeQuestion(
  raw: unknown,
  defaultTimeLimitSec: number,
): DraftQuestion {
  if (!raw || typeof raw !== "object") {
    throw new Error("AI-svaret manglet gyldig spørsmålsobjekt.");
  }

  const candidate = raw as Record<string, unknown>;
  const prompt =
    typeof candidate.prompt === "string" ? candidate.prompt.trim() : "";
  const rawOptions = Array.isArray(candidate.options) ? candidate.options : [];
  const cleanedOptions = rawOptions
    .slice(0, 4)
    .map((item) => (typeof item === "string" ? item.trim() : ""));

  if (!prompt || cleanedOptions.length !== 4 || cleanedOptions.some((o) => !o)) {
    throw new Error(
      "AI-svaret inneholdt et ufullstendig spørsmål eller manglet 4 svaralternativer.",
    );
  }

  const rawIndex =
    typeof candidate.correctIndex === "number"
      ? Math.trunc(candidate.correctIndex)
      : -1;
  if (rawIndex < 0 || rawIndex > 3) {
    throw new Error("AI-svaret hadde ugyldig correctIndex.");
  }

  const funFact =
    typeof candidate.funFact === "string" ? candidate.funFact.trim() : "";

  return {
    id: crypto.randomUUID(),
    prompt,
    options: cleanedOptions as QuestionOptions,
    correctIndex: rawIndex,
    funFact,
    timeLimitSec: defaultTimeLimitSec,
  };
}

export async function generateQuizDraft(
  input: GenerateQuizInput,
): Promise<GeneratedQuizDraft> {
  const ai = getGenAIClient();
  const count = Math.min(Math.max(Math.trunc(input.questionCount), 3), 20);
  const keywordsText =
    input.keywords && input.keywords.length > 0
      ? `Stikkord å inkludere der det passer: ${input.keywords.join(", ")}.`
      : "Ingen ekstra stikkord oppgitt.";

  const systemInstruction = [
    "Du er en dyktig norsk quizforfatter for stue- og pubquiz-appen Quizrom.",
    "Skriv alltid på naturlig, korrekt norsk bokmål.",
    "Hvert spørsmål må ha nøyaktig 4 svaralternativer og kun 1 utvetydig riktig svar.",
    "Sørg for at alle fakta er 100 % korrekte, at distraktorene er troverdige, og at riktig svar varierer jevnt mellom indeks 0, 1, 2 og 3.",
    "Unngå gjentakelser mellom spørsmål, og hold svaralternativene konsise så de er lette å lese på mobil og TV.",
  ].join(" ");

  const userPrompt = [
    `Lag en komplett quiz med nøyaktig ${count} flervalgsspørsmål.`,
    `Tema: ${input.theme}`,
    keywordsText,
    `Vanskelighetsgrad: ${DIFFICULTY_DESCRIPTION[input.difficulty]}`,
    `Tone: ${TONE_DESCRIPTION[input.tone]}`,
    "Lag også en fengende, kort norsk tittel til quizen.",
  ].join("\n");

  const interaction = await ai.interactions.create({
    model: QUIZ_MODEL,
    system_instruction: systemInstruction,
    input: userPrompt,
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
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Kunne ikke tolke JSON fra Gemini. Prøv igjen.");
  }

  const title =
    typeof parsed.title === "string" && parsed.title.trim().length > 0
      ? parsed.title.trim()
      : input.theme.trim();

  if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
    throw new Error("AI-genereringen returnerte ingen spørsmål.");
  }

  const questions = parsed.questions.map((item) =>
    sanitizeQuestion(item, input.defaultTimeLimitSec),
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
    "Lag nøyaktig 1 helt nytt, fakta-korrekt flervalgsspørsmål med 4 konsise alternativer, 1 utvetydig riktig svar og en kort fun fact.",
  ].join(" ");

  const userPrompt = [
    `Lag ett nytt quizspørsmål innen temaet: ${input.theme}`,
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
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Kunne ikke tolke JSON fra Gemini. Prøv igjen.");
  }

  return sanitizeQuestion(parsed, input.defaultTimeLimitSec);
}

import { GoogleGenAI } from "@google/genai";
import type { HostPersona, PublicPlayer, QuestionType } from "@/types/quizrom";

const JUDGE_MODEL = "gemini-4-hydrogen";
const COMMENTARY_MODEL = "gemini-3.5-flash-lite";
const TTS_MODEL = "gemini-3.8-flash-lite-tts";

function getGenAIClient(apiVersion?: "v1beta"): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY mangler i miljøvariablene.");
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
  });
}

function normalizeAnswerString(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9æøå\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface FreeTextJudgmentInput {
  prompt: string;
  acceptedAnswers: string[];
  submissions: Array<{
    playerId: string;
    answerText: string;
  }>;
}

export interface FreeTextJudgmentResult {
  playerId: string;
  isCorrect: boolean;
  reason: string;
}

/**
 * Evaluates player free-text answers in one batch.
 * Exact normalized matches are approved immediately; remaining answers are judged
 * semantically by Gemini (tolerating typos, synonyms, and clear abbreviations).
 */
export async function judgeFreeTextAnswers(
  input: FreeTextJudgmentInput,
): Promise<FreeTextJudgmentResult[]> {
  if (input.submissions.length === 0) return [];

  const normalizedAccepted = input.acceptedAnswers
    .map(normalizeAnswerString)
    .filter(Boolean);

  const results = new Map<string, FreeTextJudgmentResult>();
  const needsAi: Array<{ playerId: string; answerText: string }> = [];

  for (const sub of input.submissions) {
    const norm = normalizeAnswerString(sub.answerText);
    if (!norm) {
      results.set(sub.playerId, {
        playerId: sub.playerId,
        isCorrect: false,
        reason: "Tomt svar",
      });
      continue;
    }

    if (normalizedAccepted.includes(norm)) {
      results.set(sub.playerId, {
        playerId: sub.playerId,
        isCorrect: true,
        reason: "Spot on!",
      });
      continue;
    }

    needsAi.push(sub);
  }

  if (needsAi.length > 0 && process.env.GEMINI_API_KEY) {
    try {
      const ai = getGenAIClient();
      const interaction = await ai.interactions.create({
        model: JUDGE_MODEL,
        store: false,
        system_instruction: [
          "Du er en rettferdig, smart norsk pubquiz-dommer.",
          "Godkjenn svar som åpenbart mener riktig ting, inkludert små stavefeil, entall/flertall, kjente kallenavn, eller etternavn alene når det er utvetydig.",
          "Underkjenn feil svar, for vage svar, eller rene gjetninger.",
          "Gi en superkort, hyggelig begrunnelse på norsk (maks 6 ord) per svar.",
        ].join(" "),
        input: JSON.stringify({
          sporsmal: input.prompt,
          godkjenteFasitsvar: input.acceptedAnswers,
          spillernesSvar: needsAi.map((s) => ({
            playerId: s.playerId,
            svar: s.answerText,
          })),
        }),
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["judgments"],
            properties: {
              judgments: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["playerId", "isCorrect", "reason"],
                  properties: {
                    playerId: { type: "string" },
                    isCorrect: { type: "boolean" },
                    reason: { type: "string" },
                  },
                },
              },
            },
          },
        },
      });

      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw) as {
          judgments?: Array<{
            playerId?: string;
            isCorrect?: boolean;
            reason?: string;
          }>;
        };
        for (const item of parsed.judgments ?? []) {
          if (typeof item.playerId === "string") {
            results.set(item.playerId, {
              playerId: item.playerId,
              isCorrect: Boolean(item.isCorrect),
              reason:
                typeof item.reason === "string" && item.reason.trim()
                  ? item.reason.trim().slice(0, 80)
                  : item.isCorrect
                    ? "Godkjent av AI-dommer"
                    : "Ikke godkjent",
            });
          }
        }
      }
    } catch (err) {
      console.error("AI free-text judge fallback triggered:", err);
    }
  }

  // Fallback for any submission not returned by AI
  return input.submissions.map((sub) => {
    const judged = results.get(sub.playerId);
    if (judged) return judged;

    const norm = normalizeAnswerString(sub.answerText);
    const partialMatch = normalizedAccepted.some(
      (acc) => acc.length >= 4 && (norm.includes(acc) || acc.includes(norm)),
    );
    return {
      playerId: sub.playerId,
      isCorrect: partialMatch,
      reason: partialMatch ? "Nær nok fasit" : "Matcher ikke fasit",
    };
  });
}

const PERSONA_PROMPT: Record<HostPersona, string> = {
  pubvert:
    "Du er en tørrvittig, varm og slagferdig norsk pubquiz-vert. Korte, kule stikk, men alltid god stemning.",
  gameshow:
    "Du er en energisk, dramatisk norsk lørdagskveld-TV-programleder. Bygg spenning som om det gjelder en million!",
  hyttevert:
    "Du er en koselig, lun og inkluderende norsk hyttequiz-vert med glimt i øyet.",
};

export interface CommentaryInput {
  persona: HostPersona;
  stage: "reveal" | "leaderboard" | "finished";
  quizTitle: string;
  questionIndex: number;
  totalQuestions: number;
  questionType?: QuestionType;
  prompt?: string;
  correctCount?: number;
  totalAnswers?: number;
  players: PublicPlayer[];
  topBlufferName?: string | null;
  topBlufferFooled?: number;
}

/**
 * Generates 1-2 short, lively Norwegian live-host commentary sentences reacting to actual game state.
 */
export async function generateHostCommentary(
  input: CommentaryInput,
): Promise<string | null> {
  if (!process.env.GEMINI_API_KEY) return null;

  const sorted = [...input.players].sort((a, b) => b.score - a.score);
  const leader = sorted[0];
  const runnerUp = sorted[1];
  const streakPlayer = [...input.players]
    .filter((p) => p.streak >= 3)
    .sort((a, b) => b.streak - a.streak)[0];

  const contextLines = [
    `Quiz: "${input.quizTitle}"`,
    `Fase: ${input.stage} (spørsmål ${input.questionIndex + 1} av ${input.totalQuestions})`,
    input.prompt ? `Spørsmål: "${input.prompt}" (${input.questionType ?? "multiple_choice"})` : "",
    typeof input.correctCount === "number" && typeof input.totalAnswers === "number"
      ? `Resultat på runden: ${input.correctCount} av ${input.totalAnswers} traff blink.`
      : "",
    input.topBlufferName && (input.topBlufferFooled ?? 0) > 0
      ? `Bløff-høydepunkt: ${input.topBlufferName} lurte ${input.topBlufferFooled} spillere med løgnen sin!`
      : "",
    leader
      ? `Leder nå: ${leader.nickname} (${leader.score} poeng)${
          runnerUp
            ? `, foran ${runnerUp.nickname} (${runnerUp.score} poeng, margin: ${leader.score - runnerUp.score} p)`
            : ""
        }.`
      : "",
    streakPlayer
      ? `Varm streak: ${streakPlayer.nickname} har ${streakPlayer.streak} riktige på rad!`
      : "",
  ].filter(Boolean);

  try {
    const ai = getGenAIClient();
    const interaction = await ai.interactions.create({
      model: COMMENTARY_MODEL,
      store: false,
      system_instruction: [
        PERSONA_PROMPT[input.persona],
        "Skriv NØYAKTIG 1–2 korte, muntlige setninger på norsk bokmål som fungerer godt både på TV-skjermen og opplest høyt.",
        "Ingen emojis, ingen anførselstegn, maks 210 tegn. Bruk gjerne faktiske spillernavn fra konteksten!",
      ].join(" "),
      input: contextLines.join("\n"),
    });

    const text = interaction.output_text?.trim().replace(/^["«]|["»]$/g, "");
    return text ? text.slice(0, 240) : null;
  } catch (err) {
    console.error("AI host commentary failed:", err);
    return null;
  }
}

const PERSONA_VOICE_CONFIG: Record<
  HostPersona,
  { voice: string; style: string }
> = {
  pubvert: {
    voice: "Charon",
    style:
      "Speak natural Norwegian Bokmål like a witty, warm, confident pub quiz host with crisp pacing.",
  },
  gameshow: {
    voice: "Puck",
    style:
      "Speak natural Norwegian Bokmål like an energetic, charismatic Saturday-night TV game show host.",
  },
  hyttevert: {
    voice: "Kore",
    style:
      "Speak natural Norwegian Bokmål in a warm, friendly, cozy living-room host tone.",
  },
};

export interface SynthesizedVoiceResult {
  audioBuffer: Buffer;
  mimeType: string;
}

/**
 * Synthesizes Norwegian host speech using Gemini 3.8 Flash-Lite TTS.
 */
export async function synthesizeHostVoice(
  text: string,
  persona: HostPersona,
): Promise<SynthesizedVoiceResult> {
  const cleaned = text.trim().slice(0, 600);
  if (!cleaned) {
    throw new Error("Mangler tekst å lese opp.");
  }

  const ai = getGenAIClient("v1beta");
  const cfg = PERSONA_VOICE_CONFIG[persona] ?? PERSONA_VOICE_CONFIG.pubvert;

  const interaction = await ai.interactions.create({
    model: TTS_MODEL,
    store: false,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: cleaned,
            annotations: [
              {
                type: "speech_metadata",
                style: cfg.style,
              },
            ],
          },
        ],
      },
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [{ voice: cfg.voice }],
    },
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error("Gemini TTS returnerte ingen lyd.");
  }

  return {
    audioBuffer: Buffer.from(audio.data, "base64"),
    mimeType: audio.mime_type || "audio/wav",
  };
}

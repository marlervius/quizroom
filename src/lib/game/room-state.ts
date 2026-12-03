import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeRoomCode } from "@/lib/room-code";
import { computeGameAwards } from "@/lib/game/scoring";
import { formatNumberWithUnit, OPTION_LETTERS } from "@/lib/game/ui";
import type {
  ActiveQuestion,
  BluffConfig,
  BluffRevealOption,
  ClosestNumberConfig,
  FreeTextConfig,
  FreeTextEntry,
  GameAward,
  HostPersona,
  HostProducerPreview,
  NumberGuessEntry,
  PlayerAnswerState,
  PublicBluffChoice,
  PublicPlayer,
  QuestionOptions,
  QuestionType,
  QuizSettings,
  RevealSummary,
  RoomSnapshot,
  RoomStatus,
  StoredBluffChoice,
} from "@/types/quizrom";

export function verifyHostSecret(
  expectedSecret: string,
  providedSecret: string | null | undefined,
): boolean {
  if (!providedSecret) return false;
  const a = Buffer.from(expectedSecret, "utf8");
  const b = Buffer.from(providedSecret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function toQuestionOptions(raw: unknown): QuestionOptions | null {
  if (Array.isArray(raw) && raw.length === 4) {
    return raw.map((item) => String(item ?? "")) as QuestionOptions;
  }
  return null;
}

export function toPublicPlayer(row: {
  id: string;
  nickname: string;
  avatar: string;
  score: number;
  streak: number;
}): PublicPlayer {
  return {
    id: row.id,
    nickname: row.nickname,
    avatar: row.avatar,
    score: row.score,
    streak: row.streak,
  };
}

export function parseQuestionType(raw: unknown): QuestionType {
  if (
    raw === "multiple_choice" ||
    raw === "closest_number" ||
    raw === "free_text" ||
    raw === "bluff"
  ) {
    return raw;
  }
  return "multiple_choice";
}

export function parseClosestConfig(raw: unknown): ClosestNumberConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const target = typeof obj.target === "number" && Number.isFinite(obj.target) ? obj.target : 2000;
  const min = typeof obj.min === "number" && Number.isFinite(obj.min) ? obj.min : Math.min(0, target - 100);
  const max = typeof obj.max === "number" && Number.isFinite(obj.max) && obj.max > min ? obj.max : Math.max(min + 100, target + 100);
  const step = typeof obj.step === "number" && obj.step > 0 ? obj.step : 1;
  const unit = typeof obj.unit === "string" && obj.unit.trim() ? obj.unit.trim() : undefined;
  const exactTolerance =
    typeof obj.exactTolerance === "number" && obj.exactTolerance >= 0
      ? obj.exactTolerance
      : 0;
  return { target, min, max, step, unit, exactTolerance };
}

export function parseFreeTextConfig(raw: unknown): FreeTextConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const acceptedAnswers = Array.isArray(obj.acceptedAnswers)
    ? obj.acceptedAnswers
        .filter((item): item is string => typeof item === "string")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const hint = typeof obj.hint === "string" && obj.hint.trim() ? obj.hint.trim() : null;
  return { acceptedAnswers, hint };
}

export function parseBluffConfig(raw: unknown): BluffConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const realAnswer =
    typeof obj.realAnswer === "string" && obj.realAnswer.trim()
      ? obj.realAnswer.trim()
      : "";
  const placeholder =
    typeof obj.placeholder === "string" && obj.placeholder.trim()
      ? obj.placeholder.trim()
      : null;
  return { realAnswer, placeholder };
}

export function parseStoredBluffChoices(raw: unknown): StoredBluffChoice[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      text: typeof item.text === "string" ? item.text : "",
      isReal: Boolean(item.isReal),
      authorIds: Array.isArray(item.authorIds)
        ? item.authorIds.filter((id): id is string => typeof id === "string")
        : [],
    }))
    .filter((c) => c.id && c.text);
}

export function formatAnswerKeyForHost(question: {
  question_type: string;
  options: unknown;
  correct_index: number | null;
  config: unknown;
}): string {
  const qType = parseQuestionType(question.question_type);
  if (qType === "multiple_choice") {
    const opts = toQuestionOptions(question.options);
    const idx = question.correct_index ?? 0;
    const letter = OPTION_LETTERS[idx] ?? "A";
    return opts ? `${letter}: ${opts[idx]}` : letter;
  }
  if (qType === "closest_number") {
    const cfg = parseClosestConfig(question.config);
    return formatNumberWithUnit(cfg.target, cfg.unit);
  }
  if (qType === "free_text") {
    const cfg = parseFreeTextConfig(question.config);
    return cfg.acceptedAnswers.join(" / ") || "Ingen fasit oppgitt";
  }
  const cfg = parseBluffConfig(question.config);
  return cfg.realAnswer || "Ingen fasit oppgitt";
}

export async function getRoomSnapshot(
  rawCode: string,
  options?: {
    playerToken?: string | null;
    hostSecret?: string | null;
  },
): Promise<RoomSnapshot | null> {
  const code = normalizeRoomCode(rawCode);
  if (code.length !== 4) return null;

  const admin = createAdminClient();

  const { data: room, error: roomError } = await admin
    .from("rooms")
    .select(
      "id, code, quiz_id, host_secret, status, current_question_index, question_started_at, time_extension_sec, host_commentary, bluff_choices",
    )
    .eq("code", code)
    .maybeSingle();

  if (roomError || !room) return null;

  const [quizResult, questionsResult, playersResult] = await Promise.all([
    admin
      .from("quizzes")
      .select("id, title, settings")
      .eq("id", room.quiz_id)
      .single(),
    admin
      .from("questions")
      .select(
        "id, position, question_type, prompt, options, correct_index, config, fun_fact, time_limit_sec",
      )
      .eq("quiz_id", room.quiz_id)
      .order("position", { ascending: true }),
    admin
      .from("players")
      .select("id, nickname, avatar, score, streak, session_token, joined_at")
      .eq("room_id", room.id)
      .order("score", { ascending: false })
      .order("joined_at", { ascending: true }),
  ]);

  if (quizResult.error || !quizResult.data) return null;

  const quiz = quizResult.data;
  const settings = (quiz.settings ?? {}) as QuizSettings;
  const questions = questionsResult.data ?? [];
  const rawPlayers = playersResult.data ?? [];
  const publicPlayers = rawPlayers.map(toPublicPlayer);
  const playerById = new Map(publicPlayers.map((p) => [p.id, p]));

  const status = room.status as RoomStatus;
  const isHostAuthorized =
    options?.hostSecret !== undefined
      ? verifyHostSecret(room.host_secret, options.hostSecret)
      : undefined;

  const matchedPlayerRow = options?.playerToken
    ? (rawPlayers.find((p) => p.session_token === options.playerToken) ?? null)
    : null;

  const isActiveStage =
    status === "question" || status === "bluff_vote" || status === "reveal";
  const currentQuestionRow = isActiveStage
    ? (questions[room.current_question_index] ?? null)
    : null;

  const storedBluffChoices = parseStoredBluffChoices(room.bluff_choices);

  let currentQuestion: ActiveQuestion | null = null;
  if (currentQuestionRow) {
    const qType = parseQuestionType(currentQuestionRow.question_type);
    currentQuestion = {
      id: currentQuestionRow.id,
      position: currentQuestionRow.position,
      questionType: qType,
      prompt: currentQuestionRow.prompt,
      options:
        qType === "multiple_choice"
          ? toQuestionOptions(currentQuestionRow.options)
          : null,
      timeLimitSec: currentQuestionRow.time_limit_sec,
    };

    if (qType === "closest_number") {
      const cfg = parseClosestConfig(currentQuestionRow.config);
      currentQuestion.numberRange = {
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        unit: cfg.unit,
      };
    } else if (qType === "free_text") {
      const cfg = parseFreeTextConfig(currentQuestionRow.config);
      currentQuestion.freeTextHint = cfg.hint ?? null;
    } else if (qType === "bluff") {
      const cfg = parseBluffConfig(currentQuestionRow.config);
      currentQuestion.bluffPlaceholder = cfg.placeholder ?? null;
      if (status === "bluff_vote" || status === "reveal") {
        // Security: NEVER include isReal or authorIds on active bluffChoices!
        const publicChoices: PublicBluffChoice[] = storedBluffChoices.map((c) => ({
          id: c.id,
          text: c.text,
          isMine: matchedPlayerRow
            ? c.authorIds.includes(matchedPlayerRow.id)
            : false,
        }));
        currentQuestion.bluffChoices = publicChoices;
      }
    }
  }

  let answeredCount = 0;
  let bluffCount = 0;
  let reveal: RevealSummary | null = null;
  let myAnswer: PlayerAnswerState | null = null;

  if (currentQuestionRow) {
    const qType = parseQuestionType(currentQuestionRow.question_type);

    const [answersRes, bluffsRes] = await Promise.all([
      admin
        .from("answers")
        .select(
          "player_id, choice_index, answer_text, answer_number, bluff_choice_id, points_awarded, is_correct, judge_reason, fooled_count",
        )
        .eq("room_id", room.id)
        .eq("question_id", currentQuestionRow.id),
      qType === "bluff"
        ? admin
            .from("bluffs")
            .select("player_id, bluff_text")
            .eq("room_id", room.id)
            .eq("question_id", currentQuestionRow.id)
        : Promise.resolve({ data: [] as Array<{ player_id: string; bluff_text: string }> }),
    ]);

    const answerRows = answersRes.data ?? [];
    const bluffRows = bluffsRes.data ?? [];
    answeredCount = answerRows.length;
    bluffCount = bluffRows.length;

    if (status === "reveal") {
      if (qType === "multiple_choice") {
        const distribution: [number, number, number, number] = [0, 0, 0, 0];
        for (const ans of answerRows) {
          if (
            typeof ans.choice_index === "number" &&
            ans.choice_index >= 0 &&
            ans.choice_index <= 3
          ) {
            distribution[ans.choice_index] += 1;
          }
        }
        reveal = {
          questionId: currentQuestionRow.id,
          questionType: qType,
          correctIndex: currentQuestionRow.correct_index ?? 0,
          funFact: currentQuestionRow.fun_fact,
          distribution,
          totalAnswers: answerRows.length,
        };
      } else if (qType === "closest_number") {
        const cfg = parseClosestConfig(currentQuestionRow.config);
        const numberGuesses: NumberGuessEntry[] = answerRows
          .filter((a) => typeof a.answer_number === "number")
          .map((a) => {
            const p = playerById.get(a.player_id);
            const val = a.answer_number as number;
            const diff = Math.abs(val - cfg.target);
            return {
              playerId: a.player_id,
              nickname: p?.nickname ?? "Spiller",
              avatar: p?.avatar ?? "🎯",
              value: val,
              diff,
              pointsAwarded: a.points_awarded,
              isExact: diff <= (cfg.exactTolerance ?? 0),
              isWinner: Boolean(a.is_correct),
            };
          })
          .sort((a, b) => a.diff - b.diff);

        reveal = {
          questionId: currentQuestionRow.id,
          questionType: qType,
          funFact: currentQuestionRow.fun_fact,
          totalAnswers: numberGuesses.length,
          targetNumber: cfg.target,
          unit: cfg.unit,
          min: cfg.min,
          max: cfg.max,
          numberGuesses,
        };
      } else if (qType === "free_text") {
        const cfg = parseFreeTextConfig(currentQuestionRow.config);
        const freeTextEntries: FreeTextEntry[] = answerRows
          .map((a) => {
            const p = playerById.get(a.player_id);
            return {
              playerId: a.player_id,
              nickname: p?.nickname ?? "Spiller",
              avatar: p?.avatar ?? "🎯",
              answerText: a.answer_text ?? "",
              isCorrect: Boolean(a.is_correct),
              pointsAwarded: a.points_awarded,
              judgeReason: a.judge_reason ?? null,
            };
          })
          .sort((a, b) => Number(b.isCorrect) - Number(a.isCorrect));

        reveal = {
          questionId: currentQuestionRow.id,
          questionType: qType,
          funFact: currentQuestionRow.fun_fact,
          totalAnswers: freeTextEntries.length,
          acceptedAnswers: cfg.acceptedAnswers,
          freeTextEntries,
        };
      } else if (qType === "bluff") {
        const cfg = parseBluffConfig(currentQuestionRow.config);
        const votersByChoice = new Map<
          string,
          Array<{ id: string; nickname: string; avatar: string }>
        >();
        for (const ans of answerRows) {
          if (!ans.bluff_choice_id) continue;
          const p = playerById.get(ans.player_id);
          if (!p) continue;
          const list = votersByChoice.get(ans.bluff_choice_id) ?? [];
          list.push({ id: p.id, nickname: p.nickname, avatar: p.avatar });
          votersByChoice.set(ans.bluff_choice_id, list);
        }

        const bluffResults: BluffRevealOption[] = storedBluffChoices.map((choice) => ({
          id: choice.id,
          text: choice.text,
          isReal: choice.isReal,
          authors: choice.authorIds
            .map((id) => playerById.get(id))
            .filter((p): p is PublicPlayer => Boolean(p))
            .map((p) => ({ id: p.id, nickname: p.nickname, avatar: p.avatar })),
          voters: votersByChoice.get(choice.id) ?? [],
        }));

        reveal = {
          questionId: currentQuestionRow.id,
          questionType: qType,
          funFact: currentQuestionRow.fun_fact,
          totalAnswers: answerRows.length,
          realAnswer: cfg.realAnswer,
          bluffResults,
        };
      }
    }

    if (matchedPlayerRow) {
      const mine = answerRows.find((a) => a.player_id === matchedPlayerRow.id);
      const myBluff = bluffRows.find((b) => b.player_id === matchedPlayerRow.id);

      if (mine || myBluff) {
        if (status === "reveal") {
          myAnswer = {
            questionId: currentQuestionRow.id,
            choiceIndex: mine?.choice_index ?? null,
            answerText: mine?.answer_text ?? null,
            answerNumber: mine?.answer_number ?? null,
            bluffChoiceId: mine?.bluff_choice_id ?? null,
            hasSubmittedBluff: Boolean(myBluff),
            bluffText: myBluff?.bluff_text ?? null,
            pointsAwarded: mine?.points_awarded ?? 0,
            isCorrect: mine?.is_correct ?? false,
            judgeReason: mine?.judge_reason ?? null,
            fooledCount: mine?.fooled_count ?? 0,
          };
        } else {
          // Security: NEVER expose pointsAwarded, isCorrect, or judgeReason during active phase!
          myAnswer = {
            questionId: currentQuestionRow.id,
            choiceIndex: mine?.choice_index ?? null,
            answerText: mine?.answer_text ?? null,
            answerNumber: mine?.answer_number ?? null,
            bluffChoiceId: mine?.bluff_choice_id ?? null,
            hasSubmittedBluff: Boolean(myBluff),
            bluffText: myBluff?.bluff_text ?? null,
          };
        }
      }
    }
  }

  let awards: GameAward[] = [];
  if (status === "finished") {
    const { data: allAnswers } = await admin
      .from("answers")
      .select("player_id, is_correct, points_awarded, response_ms, fooled_count")
      .eq("room_id", room.id);

    awards = computeGameAwards(publicPlayers, allAnswers ?? []);
  }

  let hostPreview: HostProducerPreview | null | undefined;
  if (isHostAuthorized) {
    const activeRow = questions[room.current_question_index] ?? null;
    const nextIdx =
      status === "lobby" ? 0 : room.current_question_index + 1;
    const nextRow = questions[nextIdx] ?? null;

    hostPreview = {
      currentAnswerKey: activeRow ? formatAnswerKeyForHost(activeRow) : null,
      currentFunFact: activeRow?.fun_fact ?? null,
      nextQuestion: nextRow
        ? {
            index: nextIdx,
            questionType: parseQuestionType(nextRow.question_type),
            prompt: nextRow.prompt,
            answerKey: formatAnswerKeyForHost(nextRow),
          }
        : null,
      bluffSubmittedCount: bluffCount,
    };
  }

  const hostPersona: HostPersona =
    settings.hostPersona === "gameshow" || settings.hostPersona === "hyttevert"
      ? settings.hostPersona
      : "pubvert";

  const snapshot: RoomSnapshot = {
    room: {
      id: room.id,
      code: room.code,
      status,
      currentQuestionIndex: room.current_question_index,
      questionStartedAt: room.question_started_at,
      timeExtensionSec: room.time_extension_sec ?? 0,
      hostCommentary: room.host_commentary ?? null,
      serverNow: new Date().toISOString(),
    },
    quiz: {
      id: quiz.id,
      title: quiz.title,
      totalQuestions: questions.length,
      timeBonus: settings.timeBonus !== false,
      hostPersona,
      aiCommentary: settings.aiCommentary !== false,
    },
    players: publicPlayers,
    answeredCount,
    bluffCount,
    currentQuestion,
    reveal,
    awards,
    me: matchedPlayerRow ? toPublicPlayer(matchedPlayerRow) : null,
    myAnswer,
  };

  if (isHostAuthorized !== undefined) {
    snapshot.isHostAuthorized = isHostAuthorized;
    if (isHostAuthorized && hostPreview) {
      snapshot.hostPreview = hostPreview;
    }
  }

  return snapshot;
}

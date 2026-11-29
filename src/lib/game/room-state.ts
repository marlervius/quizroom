import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeRoomCode } from "@/lib/room-code";
import type {
  ActiveQuestion,
  PlayerAnswerState,
  PublicPlayer,
  QuestionOptions,
  QuizSettings,
  RevealSummary,
  RoomSnapshot,
  RoomStatus,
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

export function toQuestionOptions(raw: unknown): QuestionOptions {
  if (Array.isArray(raw) && raw.length === 4) {
    return raw.map((item) => String(item ?? "")) as QuestionOptions;
  }
  return ["", "", "", ""];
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
      "id, code, quiz_id, host_secret, status, current_question_index, question_started_at",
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
        "id, position, prompt, options, correct_index, fun_fact, time_limit_sec",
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

  const status = room.status as RoomStatus;
  const currentQuestionRow =
    status === "question" || status === "reveal"
      ? (questions[room.current_question_index] ?? null)
      : null;

  const currentQuestion: ActiveQuestion | null = currentQuestionRow
    ? {
        id: currentQuestionRow.id,
        position: currentQuestionRow.position,
        prompt: currentQuestionRow.prompt,
        options: toQuestionOptions(currentQuestionRow.options),
        timeLimitSec: currentQuestionRow.time_limit_sec,
      }
    : null;

  const matchedPlayerRow = options?.playerToken
    ? (rawPlayers.find((p) => p.session_token === options.playerToken) ?? null)
    : null;

  let answeredCount = 0;
  let reveal: RevealSummary | null = null;
  let myAnswer: PlayerAnswerState | null = null;

  if (currentQuestionRow) {
    const { data: questionAnswers } = await admin
      .from("answers")
      .select("player_id, choice_index, points_awarded")
      .eq("room_id", room.id)
      .eq("question_id", currentQuestionRow.id);

    const answerRows = questionAnswers ?? [];
    answeredCount = answerRows.length;

    if (status === "reveal") {
      const distribution: [number, number, number, number] = [0, 0, 0, 0];
      for (const ans of answerRows) {
        if (ans.choice_index >= 0 && ans.choice_index <= 3) {
          distribution[ans.choice_index] += 1;
        }
      }
      reveal = {
        questionId: currentQuestionRow.id,
        correctIndex: currentQuestionRow.correct_index,
        funFact: currentQuestionRow.fun_fact,
        distribution,
        totalAnswers: answerRows.length,
      };
    }

    if (matchedPlayerRow) {
      const mine = answerRows.find((a) => a.player_id === matchedPlayerRow.id);
      if (mine) {
        if (status === "reveal") {
          myAnswer = {
            questionId: currentQuestionRow.id,
            choiceIndex: mine.choice_index,
            pointsAwarded: mine.points_awarded,
            isCorrect: mine.choice_index === currentQuestionRow.correct_index,
          };
        } else {
          // Security: NEVER expose pointsAwarded or isCorrect during active question phase!
          myAnswer = {
            questionId: currentQuestionRow.id,
            choiceIndex: mine.choice_index,
          };
        }
      }
    }
  }

  const snapshot: RoomSnapshot = {
    room: {
      id: room.id,
      code: room.code,
      status,
      currentQuestionIndex: room.current_question_index,
      questionStartedAt: room.question_started_at,
      serverNow: new Date().toISOString(),
    },
    quiz: {
      id: quiz.id,
      title: quiz.title,
      totalQuestions: questions.length,
      timeBonus: settings.timeBonus !== false,
    },
    players: publicPlayers,
    answeredCount,
    currentQuestion,
    reveal,
    me: matchedPlayerRow ? toPublicPlayer(matchedPlayerRow) : null,
    myAnswer,
  };

  if (options?.hostSecret !== undefined) {
    snapshot.isHostAuthorized = verifyHostSecret(
      room.host_secret,
      options.hostSecret,
    );
  }

  return snapshot;
}

export type RoomStatus =
  | "lobby"
  | "question"
  | "reveal"
  | "leaderboard"
  | "finished";

export type QuizDifficulty = "lett" | "middels" | "vanskelig";

export type QuizTone = "folkelig" | "pubquiz" | "nerdete" | "leken";

export interface QuizSettings {
  theme?: string;
  keywords?: string[];
  difficulty?: QuizDifficulty;
  tone?: QuizTone;
  timeBonus?: boolean;
  defaultTimeLimitSec?: number;
}

export type QuestionOptions = [string, string, string, string];

/**
 * Sanitized player info safe to send to clients (never includes session_token).
 */
export interface PublicPlayer {
  id: string;
  nickname: string;
  avatar: string;
  score: number;
  streak: number;
}

/**
 * Sanitized question shown during the active question phase (never includes correct_index or fun_fact).
 */
export interface ActiveQuestion {
  id: string;
  position: number;
  prompt: string;
  options: QuestionOptions;
  timeLimitSec: number;
}

/**
 * Reveal payload broadcast only when room status transitions to "reveal".
 */
export interface RevealSummary {
  questionId: string;
  correctIndex: number;
  funFact: string | null;
  distribution: [number, number, number, number];
  totalAnswers: number;
}

/**
 * Current player's answer status for the active question.
 * During "question" phase, pointsAwarded and isCorrect are intentionally omitted.
 */
export interface PlayerAnswerState {
  questionId: string;
  choiceIndex: number;
  pointsAwarded?: number;
  isCorrect?: boolean;
}

/**
 * Full sanitized snapshot returned by GET /api/rooms/[kode] and host advance responses.
 */
export interface RoomSnapshot {
  room: {
    id: string;
    code: string;
    status: RoomStatus;
    currentQuestionIndex: number;
    questionStartedAt: string | null;
    serverNow: string;
  };
  quiz: {
    id: string;
    title: string;
    totalQuestions: number;
    timeBonus: boolean;
  };
  players: PublicPlayer[];
  answeredCount: number;
  currentQuestion: ActiveQuestion | null;
  reveal: RevealSummary | null;
  me: PublicPlayer | null;
  myAnswer: PlayerAnswerState | null;
  isHostAuthorized?: boolean;
}

export interface RoomBroadcastPayload {
  room_updated: {
    status: RoomStatus;
    currentQuestionIndex: number;
    questionStartedAt: string | null;
    serverNow: string;
    question: ActiveQuestion | null;
    reveal: RevealSummary | null;
    answeredCount: number;
  };
  player_joined: {
    player: PublicPlayer;
    playerCount: number;
  };
  answer_received: {
    questionId: string;
    answeredCount: number;
    playerCount: number;
  };
  leaderboard_updated: {
    players: PublicPlayer[];
  };
}

export type RoomBroadcastEvent = keyof RoomBroadcastPayload;

export function roomChannelName(code: string): string {
  return `room:${code.trim().toUpperCase()}`;
}

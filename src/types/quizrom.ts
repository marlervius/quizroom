export type RoomStatus =
  | "lobby"
  | "question"
  | "bluff_vote"
  | "reveal"
  | "leaderboard"
  | "finished";

export type QuestionType =
  | "multiple_choice"
  | "closest_number"
  | "free_text"
  | "bluff";

export type QuizDifficulty = "lett" | "middels" | "vanskelig";

export type QuizTone = "folkelig" | "pubquiz" | "nerdete" | "leken";

export type HostPersona = "pubvert" | "gameshow" | "hyttevert";

export type SoundCue = "drumroll" | "applause" | "buzzer" | "airhorn";

export interface QuizSettings {
  theme?: string;
  keywords?: string[];
  difficulty?: QuizDifficulty;
  tone?: QuizTone;
  timeBonus?: boolean;
  defaultTimeLimitSec?: number;
  hostPersona?: HostPersona;
  aiCommentary?: boolean;
  questionTypes?: QuestionType[];
  useSearchGrounding?: boolean;
}

export type QuestionOptions = [string, string, string, string];

export interface ClosestNumberConfig {
  target: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  exactTolerance?: number;
}

export interface FreeTextConfig {
  acceptedAnswers: string[];
  hint?: string | null;
}

export interface BluffConfig {
  realAnswer: string;
  placeholder?: string | null;
}

export type QuestionConfig =
  | Record<string, never>
  | ClosestNumberConfig
  | FreeTextConfig
  | BluffConfig;

export interface DraftQuestion {
  id: string;
  questionType: QuestionType;
  prompt: string;
  options: QuestionOptions;
  correctIndex: number;
  config: QuestionConfig;
  funFact: string;
  timeLimitSec: number;
}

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

export interface StoredBluffChoice {
  id: string;
  text: string;
  isReal: boolean;
  authorIds: string[];
}

export interface PublicBluffChoice {
  id: string;
  text: string;
  isMine?: boolean;
}

/**
 * Sanitized question shown during active question / bluff_vote phase.
 * NEVER exposes correctIndex, target number, acceptedAnswers, or realAnswer.
 */
export interface ActiveQuestion {
  id: string;
  position: number;
  questionType: QuestionType;
  prompt: string;
  options: QuestionOptions | null;
  timeLimitSec: number;
  numberRange?: {
    min: number;
    max: number;
    step: number;
    unit?: string;
  };
  freeTextHint?: string | null;
  bluffPlaceholder?: string | null;
  bluffChoices?: PublicBluffChoice[];
}

export interface NumberGuessEntry {
  playerId: string;
  nickname: string;
  avatar: string;
  value: number;
  diff: number;
  pointsAwarded: number;
  isExact: boolean;
  isWinner: boolean;
}

export interface FreeTextEntry {
  playerId: string;
  nickname: string;
  avatar: string;
  answerText: string;
  isCorrect: boolean;
  pointsAwarded: number;
  judgeReason: string | null;
}

export interface BluffRevealOption {
  id: string;
  text: string;
  isReal: boolean;
  authors: Array<{ id: string; nickname: string; avatar: string }>;
  voters: Array<{ id: string; nickname: string; avatar: string }>;
}

/**
 * Reveal payload broadcast only when room status transitions to "reveal".
 */
export interface RevealSummary {
  questionId: string;
  questionType: QuestionType;
  funFact: string | null;
  totalAnswers: number;
  // multiple_choice
  correctIndex?: number;
  distribution?: [number, number, number, number];
  // closest_number
  targetNumber?: number;
  unit?: string;
  min?: number;
  max?: number;
  numberGuesses?: NumberGuessEntry[];
  // free_text
  acceptedAnswers?: string[];
  freeTextEntries?: FreeTextEntry[];
  // bluff
  realAnswer?: string;
  bluffResults?: BluffRevealOption[];
}

/**
 * Current player's answer status for the active question.
 * During "question" / "bluff_vote" phases, pointsAwarded and isCorrect are intentionally omitted.
 */
export interface PlayerAnswerState {
  questionId: string;
  choiceIndex?: number | null;
  answerText?: string | null;
  answerNumber?: number | null;
  bluffChoiceId?: string | null;
  hasSubmittedBluff?: boolean;
  bluffText?: string | null;
  pointsAwarded?: number;
  isCorrect?: boolean | null;
  judgeReason?: string | null;
  fooledCount?: number;
}

export interface GameAward {
  id: string;
  emoji: string;
  title: string;
  subtitle: string;
  metric: string;
  player: PublicPlayer;
}

/**
 * Producer-only preview returned ONLY when x-host-secret is verified.
 */
export interface HostProducerPreview {
  currentAnswerKey: string | null;
  currentFunFact: string | null;
  nextQuestion: {
    index: number;
    questionType: QuestionType;
    prompt: string;
    answerKey: string;
  } | null;
  bluffSubmittedCount: number;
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
    timeExtensionSec: number;
    hostCommentary: string | null;
    serverNow: string;
  };
  quiz: {
    id: string;
    title: string;
    totalQuestions: number;
    timeBonus: boolean;
    hostPersona: HostPersona;
    aiCommentary: boolean;
  };
  players: PublicPlayer[];
  answeredCount: number;
  bluffCount: number;
  currentQuestion: ActiveQuestion | null;
  reveal: RevealSummary | null;
  awards: GameAward[];
  me: PublicPlayer | null;
  myAnswer: PlayerAnswerState | null;
  isHostAuthorized?: boolean;
  hostPreview?: HostProducerPreview | null;
}

export interface RoomBroadcastPayload {
  room_updated: {
    status: RoomStatus;
    currentQuestionIndex: number;
    questionStartedAt: string | null;
    timeExtensionSec: number;
    hostCommentary: string | null;
    serverNow: string;
    question: ActiveQuestion | null;
    reveal: RevealSummary | null;
    answeredCount: number;
    bluffCount: number;
    awards?: GameAward[];
  };
  player_joined: {
    player: PublicPlayer;
    playerCount: number;
  };
  player_kicked: {
    playerId: string;
    players: PublicPlayer[];
  };
  answer_received: {
    questionId: string;
    answeredCount: number;
    bluffCount?: number;
    playerCount: number;
  };
  leaderboard_updated: {
    players: PublicPlayer[];
  };
  sound_cue: {
    cue: SoundCue;
    triggeredAt: string;
  };
  host_commentary: {
    text: string;
    speak?: boolean;
    triggeredAt: string;
  };
  time_extended: {
    timeExtensionSec: number;
    serverNow: string;
  };
}

export type RoomBroadcastEvent = keyof RoomBroadcastPayload;

export function roomChannelName(code: string): string {
  return `room:${code.trim().toUpperCase()}`;
}

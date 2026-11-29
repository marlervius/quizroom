export const BASE_CORRECT_POINTS = 1000;
export const MAX_TIME_BONUS_POINTS = 500;
export const STREAK_STEP_POINTS = 100;
export const MAX_STREAK_BONUS_POINTS = 300;
export const ANSWER_GRACE_MS = 1500;

export interface ScoreCalculationInput {
  isCorrect: boolean;
  timeBonusEnabled: boolean;
  timeLimitSec: number;
  questionStartedAt: string | null;
  answeredAtMs: number;
  previousStreak: number;
}

export interface ScoreCalculationResult {
  pointsAwarded: number;
  nextStreak: number;
}

/**
 * Server-authoritative score calculation.
 * Never executed or trusted on the client.
 */
export function calculateAnswerScore(
  input: ScoreCalculationInput,
): ScoreCalculationResult {
  if (!input.isCorrect) {
    return { pointsAwarded: 0, nextStreak: 0 };
  }

  const nextStreak = input.previousStreak + 1;

  let timeBonus = 0;
  if (input.timeBonusEnabled && input.questionStartedAt) {
    const startedMs = new Date(input.questionStartedAt).getTime();
    const totalMs = Math.max(input.timeLimitSec * 1000, 1000);
    if (Number.isFinite(startedMs)) {
      const elapsedMs = Math.max(0, input.answeredAtMs - startedMs);
      const remainingRatio = Math.max(0, Math.min(1, 1 - elapsedMs / totalMs));
      timeBonus = Math.round(MAX_TIME_BONUS_POINTS * remainingRatio);
    }
  }

  const streakBonus =
    nextStreak >= 2
      ? Math.min((nextStreak - 1) * STREAK_STEP_POINTS, MAX_STREAK_BONUS_POINTS)
      : 0;

  return {
    pointsAwarded: BASE_CORRECT_POINTS + timeBonus + streakBonus,
    nextStreak,
  };
}

export function isAnswerWithinTimeLimit(
  questionStartedAt: string | null,
  timeLimitSec: number,
  nowMs: number,
): boolean {
  if (!questionStartedAt) return false;
  const startedMs = new Date(questionStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return false;
  const deadlineMs = startedMs + timeLimitSec * 1000 + ANSWER_GRACE_MS;
  return nowMs <= deadlineMs;
}

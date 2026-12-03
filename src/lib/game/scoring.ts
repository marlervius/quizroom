import type {
  GameAward,
  PublicPlayer,
  StoredBluffChoice,
} from "@/types/quizrom";

export const BASE_CORRECT_POINTS = 1000;
export const MAX_TIME_BONUS_POINTS = 500;
export const STREAK_STEP_POINTS = 100;
export const MAX_STREAK_BONUS_POINTS = 300;
export const ANSWER_GRACE_MS = 1500;

export const CLOSEST_EXACT_POINTS = 1500;
export const CLOSEST_WINNER_POINTS = 1200;
export const CLOSEST_MAX_PARTIAL_POINTS = 900;

export const BLUFF_TRUTH_POINTS = 1000;
export const BLUFF_FOOL_BONUS_POINTS = 500;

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
 * Server-authoritative score calculation for multiple choice and free text.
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
  timeExtensionSec = 0,
): boolean {
  if (!questionStartedAt) return false;
  const startedMs = new Date(questionStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return false;
  const effectiveLimitSec = Math.max(5, timeLimitSec + Math.max(0, timeExtensionSec));
  const deadlineMs = startedMs + effectiveLimitSec * 1000 + ANSWER_GRACE_MS;
  return nowMs <= deadlineMs;
}

export interface ClosestNumberSubmission {
  playerId: string;
  value: number;
  previousStreak: number;
}

export interface ClosestNumberScored {
  playerId: string;
  diff: number;
  isExact: boolean;
  isWinner: boolean;
  pointsAwarded: number;
  nextStreak: number;
}

/**
 * Scores a "Nærmest vinner" round.
 * Exact hit (within exactTolerance) => 1500 + streak bonus.
 * Closest guess(es) => 1200 + streak bonus.
 * Other close guesses within 35% of the scale range => partial points (250–900).
 */
export function scoreClosestNumberRound(params: {
  target: number;
  min: number;
  max: number;
  exactTolerance?: number;
  submissions: ClosestNumberSubmission[];
}): ClosestNumberScored[] {
  const { target, min, max, exactTolerance = 0, submissions } = params;
  if (submissions.length === 0) return [];

  const span = Math.max(Math.abs(max - min), 1);
  const withDiff = submissions.map((s) => ({
    ...s,
    diff: Math.abs(s.value - target),
  }));

  const minDiff = Math.min(...withDiff.map((s) => s.diff));

  return withDiff.map((entry) => {
    const isExact = entry.diff <= Math.max(0, exactTolerance);
    const isWinner = Math.abs(entry.diff - minDiff) < 1e-9;

    if (isExact) {
      const nextStreak = entry.previousStreak + 1;
      const streakBonus =
        nextStreak >= 2
          ? Math.min((nextStreak - 1) * STREAK_STEP_POINTS, MAX_STREAK_BONUS_POINTS)
          : 0;
      return {
        playerId: entry.playerId,
        diff: entry.diff,
        isExact: true,
        isWinner: true,
        pointsAwarded: CLOSEST_EXACT_POINTS + streakBonus,
        nextStreak,
      };
    }

    if (isWinner) {
      const nextStreak = entry.previousStreak + 1;
      const streakBonus =
        nextStreak >= 2
          ? Math.min((nextStreak - 1) * STREAK_STEP_POINTS, MAX_STREAK_BONUS_POINTS)
          : 0;
      return {
        playerId: entry.playerId,
        diff: entry.diff,
        isExact: false,
        isWinner: true,
        pointsAwarded: CLOSEST_WINNER_POINTS + streakBonus,
        nextStreak,
      };
    }

    const relativeError = entry.diff / span;
    if (relativeError <= 0.35) {
      const closeness = 1 - relativeError / 0.35;
      const partialPoints = Math.round(
        250 + closeness * (CLOSEST_MAX_PARTIAL_POINTS - 250),
      );
      return {
        playerId: entry.playerId,
        diff: entry.diff,
        isExact: false,
        isWinner: false,
        pointsAwarded: partialPoints,
        nextStreak: 0,
      };
    }

    return {
      playerId: entry.playerId,
      diff: entry.diff,
      isExact: false,
      isWinner: false,
      pointsAwarded: 0,
      nextStreak: 0,
    };
  });
}

export interface BluffVoteSubmission {
  playerId: string;
  bluffChoiceId: string;
}

export interface BluffPlayerScore {
  playerId: string;
  foundTruth: boolean;
  fooledCount: number;
  pointsAwarded: number;
  nextStreak: number;
}

/**
 * Scores a Fibbage-style "Bløffmaker" round:
 * - Finding the real answer: +1000 (+ streak bonus)
 * - Each other player fooled by your fake answer: +500
 */
export function scoreBluffRound(params: {
  players: Array<{ id: string; streak: number }>;
  choices: StoredBluffChoice[];
  votes: BluffVoteSubmission[];
}): BluffPlayerScore[] {
  const { players, choices, votes } = params;
  const choiceById = new Map(choices.map((c) => [c.id, c]));
  const voteByPlayer = new Map(votes.map((v) => [v.playerId, v.bluffChoiceId]));

  // Count how many players each bluff author fooled (never count self-votes)
  const fooledByAuthor = new Map<string, number>();
  for (const vote of votes) {
    const picked = choiceById.get(vote.bluffChoiceId);
    if (!picked || picked.isReal) continue;
    for (const authorId of picked.authorIds) {
      if (authorId !== vote.playerId) {
        fooledByAuthor.set(authorId, (fooledByAuthor.get(authorId) ?? 0) + 1);
      }
    }
  }

  return players.map((player) => {
    const pickedId = voteByPlayer.get(player.id);
    const picked = pickedId ? choiceById.get(pickedId) : undefined;
    const foundTruth = Boolean(picked?.isReal);
    const fooledCount = fooledByAuthor.get(player.id) ?? 0;

    const nextStreak = foundTruth ? player.streak + 1 : 0;
    const streakBonus =
      foundTruth && nextStreak >= 2
        ? Math.min((nextStreak - 1) * STREAK_STEP_POINTS, MAX_STREAK_BONUS_POINTS)
        : 0;

    const truthPoints = foundTruth ? BLUFF_TRUTH_POINTS + streakBonus : 0;
    const bluffBonus = fooledCount * BLUFF_FOOL_BONUS_POINTS;

    return {
      playerId: player.id,
      foundTruth,
      fooledCount,
      pointsAwarded: truthPoints + bluffBonus,
      nextStreak,
    };
  });
}

export interface AwardAnswerRow {
  player_id: string;
  is_correct: boolean | null;
  points_awarded: number;
  response_ms: number | null;
  fooled_count: number;
}

/**
 * Computes fun post-game superlatives/awards for the podium screen.
 */
export function computeGameAwards(
  players: PublicPlayer[],
  answers: AwardAnswerRow[],
): GameAward[] {
  if (players.length === 0 || answers.length === 0) return [];

  const playerById = new Map(players.map((p) => [p.id, p]));
  const stats = new Map<
    string,
    {
      correctCount: number;
      totalAnswers: number;
      totalResponseMs: number;
      timedCorrectCount: number;
      totalFooled: number;
      bestSinglePoints: number;
    }
  >();

  for (const ans of answers) {
    const curr = stats.get(ans.player_id) ?? {
      correctCount: 0,
      totalAnswers: 0,
      totalResponseMs: 0,
      timedCorrectCount: 0,
      totalFooled: 0,
      bestSinglePoints: 0,
    };

    curr.totalAnswers += 1;
    curr.totalFooled += ans.fooled_count ?? 0;
    if (ans.points_awarded > curr.bestSinglePoints) {
      curr.bestSinglePoints = ans.points_awarded;
    }
    if (ans.is_correct) {
      curr.correctCount += 1;
      if (typeof ans.response_ms === "number" && ans.response_ms > 0) {
        curr.totalResponseMs += ans.response_ms;
        curr.timedCorrectCount += 1;
      }
    }
    stats.set(ans.player_id, curr);
  }

  const awards: GameAward[] = [];

  // 1. Raskeste avtrekker
  let fastest: { player: PublicPlayer; avgMs: number } | null = null;
  for (const [playerId, s] of stats.entries()) {
    const player = playerById.get(playerId);
    if (!player || s.timedCorrectCount === 0) continue;
    const avgMs = s.totalResponseMs / s.timedCorrectCount;
    if (!fastest || avgMs < fastest.avgMs) {
      fastest = { player, avgMs };
    }
  }
  if (fastest) {
    awards.push({
      id: "fastest",
      emoji: "⚡",
      title: "Raskeste avtrekker",
      subtitle: "Lynrask på riktige svar",
      metric: `${(fastest.avgMs / 1000).toFixed(1)}s snitt`,
      player: fastest.player,
    });
  }

  // 2. Skarpskytter (most correct answers / highest accuracy)
  let sharpest: { player: PublicPlayer; correct: number; total: number } | null =
    null;
  for (const [playerId, s] of stats.entries()) {
    const player = playerById.get(playerId);
    if (!player || s.correctCount === 0) continue;
    if (
      !sharpest ||
      s.correctCount > sharpest.correct ||
      (s.correctCount === sharpest.correct &&
        s.correctCount / s.totalAnswers > sharpest.correct / sharpest.total)
    ) {
      sharpest = { player, correct: s.correctCount, total: s.totalAnswers };
    }
  }
  if (sharpest) {
    awards.push({
      id: "sharpest",
      emoji: "🎯",
      title: "Skarpskytter",
      subtitle: "Flest riktige treff i kveld",
      metric: `${sharpest.correct}/${sharpest.total} riktig`,
      player: sharpest.player,
    });
  }

  // 3. Største bløffmaker (if any bluffs fooled someone)
  let topBluffer: { player: PublicPlayer; fooled: number } | null = null;
  for (const [playerId, s] of stats.entries()) {
    const player = playerById.get(playerId);
    if (!player || s.totalFooled === 0) continue;
    if (!topBluffer || s.totalFooled > topBluffer.fooled) {
      topBluffer = { player, fooled: s.totalFooled };
    }
  }
  if (topBluffer) {
    awards.push({
      id: "bluffer",
      emoji: "🎭",
      title: "Største bløffmaker",
      subtitle: "Lurte flest med falske svar",
      metric: `${topBluffer.fooled} lurt`,
      player: topBluffer.player,
    });
  }

  // 4. Streak-kongen / Høyeste enkeltscore
  const topStreakPlayer = [...players].sort((a, b) => b.streak - a.streak)[0];
  if (topStreakPlayer && topStreakPlayer.streak >= 2) {
    awards.push({
      id: "streak",
      emoji: "🔥",
      title: "Ustoppelig avslutning",
      subtitle: "Lengste seiersrekke ved slutt",
      metric: `${topStreakPlayer.streak} på rad`,
      player: topStreakPlayer,
    });
  }

  return awards.slice(0, 4);
}

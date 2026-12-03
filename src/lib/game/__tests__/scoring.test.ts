import test from "node:test";
import assert from "node:assert/strict";
import {
  BASE_CORRECT_POINTS,
  BLUFF_FOOL_BONUS_POINTS,
  BLUFF_TRUTH_POINTS,
  CLOSEST_EXACT_POINTS,
  CLOSEST_WINNER_POINTS,
  calculateAnswerScore,
  computeGameAwards,
  isAnswerWithinTimeLimit,
  scoreBluffRound,
  scoreClosestNumberRound,
} from "../scoring.ts";
import { generateRoomCode, normalizeRoomCode } from "../../room-code.ts";
import { validateQuestionsPayload } from "../../quizzes/validation.ts";

test("calculateAnswerScore awards base + time bonus + capped streak bonus", () => {
  const startedAt = "2026-12-03T10:00:00.000Z";
  const answeredAtMs = new Date("2026-12-03T10:00:05.000Z").getTime();

  const wrong = calculateAnswerScore({
    isCorrect: false,
    timeBonusEnabled: true,
    timeLimitSec: 20,
    questionStartedAt: startedAt,
    answeredAtMs,
    previousStreak: 4,
  });
  assert.equal(wrong.pointsAwarded, 0);
  assert.equal(wrong.nextStreak, 0);

  const right = calculateAnswerScore({
    isCorrect: true,
    timeBonusEnabled: true,
    timeLimitSec: 20,
    questionStartedAt: startedAt,
    answeredAtMs,
    previousStreak: 5,
  });
  assert.equal(right.pointsAwarded, BASE_CORRECT_POINTS + 375 + 300);
  assert.equal(right.nextStreak, 6);
});

test("isAnswerWithinTimeLimit respects grace period and time extensions", () => {
  const startedAt = "2026-12-03T10:00:00.000Z";
  const at21s = new Date("2026-12-03T10:00:21.000Z").getTime();
  const at25s = new Date("2026-12-03T10:00:25.000Z").getTime();

  assert.equal(isAnswerWithinTimeLimit(startedAt, 20, at21s, 0), true);
  assert.equal(isAnswerWithinTimeLimit(startedAt, 20, at25s, 0), false);
  assert.equal(isAnswerWithinTimeLimit(startedAt, 20, at25s, 10), true);
});

test("scoreClosestNumberRound scores exact hits, closest winners, and partial guesses", () => {
  const results = scoreClosestNumberRound({
    target: 1994,
    min: 1950,
    max: 2020,
    submissions: [
      { playerId: "p1", value: 1994, previousStreak: 0 },
      { playerId: "p2", value: 1996, previousStreak: 1 },
      { playerId: "p3", value: 1950, previousStreak: 2 },
    ],
  });

  const p1 = results.find((r) => r.playerId === "p1")!;
  const p2 = results.find((r) => r.playerId === "p2")!;
  const p3 = results.find((r) => r.playerId === "p3")!;

  assert.equal(p1.isExact, true);
  assert.equal(p1.pointsAwarded, CLOSEST_EXACT_POINTS);
  assert.equal(p2.isWinner, false);
  assert.ok(p2.pointsAwarded > 250 && p2.pointsAwarded < CLOSEST_WINNER_POINTS);
  assert.equal(p3.pointsAwarded, 0);
  assert.equal(p3.nextStreak, 0);
});

test("scoreBluffRound awards truth points and fooled bonuses without self-votes", () => {
  const scored = scoreBluffRound({
    players: [
      { id: "alice", streak: 1 },
      { id: "bob", streak: 0 },
      { id: "carol", streak: 0 },
    ],
    choices: [
      { id: "real", text: "Ekte svar", isReal: true, authorIds: [] },
      { id: "b1", text: "Alice sin løgn", isReal: false, authorIds: ["alice"] },
      { id: "b2", text: "Bob sin løgn", isReal: false, authorIds: ["bob"] },
    ],
    votes: [
      { playerId: "alice", bluffChoiceId: "real" },
      { playerId: "bob", bluffChoiceId: "b1" },
      { playerId: "carol", bluffChoiceId: "b1" },
    ],
  });

  const alice = scored.find((s) => s.playerId === "alice")!;
  const bob = scored.find((s) => s.playerId === "bob")!;

  assert.equal(alice.foundTruth, true);
  assert.equal(alice.fooledCount, 2);
  assert.equal(
    alice.pointsAwarded,
    BLUFF_TRUTH_POINTS + 100 + 2 * BLUFF_FOOL_BONUS_POINTS,
  );
  assert.equal(bob.foundTruth, false);
  assert.equal(bob.pointsAwarded, 0);
});

test("computeGameAwards derives fastest, sharpest, bluffer, and streak awards", () => {
  const players = [
    { id: "p1", nickname: "Ola", avatar: "🦊", score: 3500, streak: 3 },
    { id: "p2", nickname: "Kari", avatar: "🚀", score: 2900, streak: 1 },
  ];
  const answers = [
    { player_id: "p1", is_correct: true, points_awarded: 1200, response_ms: 4200, fooled_count: 0 },
    { player_id: "p1", is_correct: true, points_awarded: 1300, response_ms: 3800, fooled_count: 0 },
    { player_id: "p2", is_correct: true, points_awarded: 1400, response_ms: 1900, fooled_count: 3 },
  ];

  const awards = computeGameAwards(players, answers);
  const byId = new Map(awards.map((a) => [a.id, a]));

  assert.equal(byId.get("fastest")?.player.id, "p2");
  assert.equal(byId.get("sharpest")?.player.id, "p1");
  assert.equal(byId.get("bluffer")?.player.id, "p2");
  assert.equal(byId.get("streak")?.player.id, "p1");
});

test("room code helpers generate unambiguous codes and normalize input", () => {
  const code = generateRoomCode(4);
  assert.equal(code.length, 4);
  assert.doesNotMatch(code, /[01IO]/);
  assert.equal(normalizeRoomCode(" k7-m2 "), "K7M2");
});

test("validateQuestionsPayload validates all 4 question formats", () => {
  const valid = validateQuestionsPayload([
    {
      questionType: "multiple_choice",
      prompt: "Hovedstad i Norge?",
      options: ["Oslo", "Bergen", "Trondheim", "Tromsø"],
      correctIndex: 0,
      timeLimitSec: 20,
    },
    {
      questionType: "closest_number",
      prompt: "Hvor høyt er Galdhøpiggen?",
      config: { target: 2469, min: 1500, max: 3500, step: 1, unit: "meter" },
      timeLimitSec: 25,
    },
    {
      questionType: "free_text",
      prompt: "Hvem malte Skrik?",
      config: { acceptedAnswers: ["Edvard Munch", "Munch"] },
      timeLimitSec: 25,
    },
    {
      questionType: "bluff",
      prompt: "Hva betyr ordet 'snørrhovmodig'?",
      config: { realAnswer: "Innbilsk og overlegen" },
      timeLimitSec: 35,
    },
  ]);

  assert.ok(Array.isArray(valid));
  assert.equal(valid.length, 4);

  const invalid = validateQuestionsPayload([
    {
      questionType: "closest_number",
      prompt: "Ugyldig område",
      config: { target: 5000, min: 100, max: 200, step: 1 },
    },
  ]);
  assert.equal(typeof invalid, "string");
});

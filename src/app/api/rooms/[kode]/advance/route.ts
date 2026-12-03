import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import {
  getRoomSnapshot,
  parseBluffConfig,
  parseClosestConfig,
  parseFreeTextConfig,
  parseQuestionType,
  parseStoredBluffChoices,
  toPublicPlayer,
  verifyHostSecret,
} from "@/lib/game/room-state";
import {
  calculateAnswerScore,
  scoreBluffRound,
  scoreClosestNumberRound,
} from "@/lib/game/scoring";
import {
  generateHostCommentary,
  judgeFreeTextAnswers,
} from "@/lib/ai/host-producer";
import { normalizeRoomCode } from "@/lib/room-code";
import type { Json } from "@/types/database";
import type {
  HostPersona,
  QuizSettings,
  StoredBluffChoice,
} from "@/types/quizrom";

type HostAction =
  | "start"
  | "bluff_vote"
  | "reveal"
  | "leaderboard"
  | "next"
  | "finish";

const VALID_ACTIONS = new Set<HostAction>([
  "start",
  "bluff_vote",
  "reveal",
  "leaderboard",
  "next",
  "finish",
]);

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildBluffChoices(
  realAnswer: string,
  bluffs: Array<{ player_id: string; bluff_text: string }>,
): StoredBluffChoice[] {
  const byNormalized = new Map<string, StoredBluffChoice>();

  const realKey = realAnswer.trim().toLowerCase();
  byNormalized.set(realKey, {
    id: `real-${randomInt(1000, 9999)}`,
    text: realAnswer.trim(),
    isReal: true,
    authorIds: [],
  });

  for (const b of bluffs) {
    const text = b.bluff_text.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    const existing = byNormalized.get(key);
    if (existing) {
      if (!existing.isReal && !existing.authorIds.includes(b.player_id)) {
        existing.authorIds.push(b.player_id);
      }
    } else {
      byNormalized.set(key, {
        id: `bluff-${randomInt(10000, 99999)}`,
        text,
        isReal: false,
        authorIds: [b.player_id],
      });
    }
  }

  // If very few bluffs were submitted, add a fun house decoy so players still have choices
  if (byNormalized.size < 2) {
    byNormalized.set("house-decoy", {
      id: `decoy-${randomInt(1000, 9999)}`,
      text: "Ingen av delene – ren bløff!",
      isReal: false,
      authorIds: [],
    });
  }

  return shuffleArray(Array.from(byNormalized.values()));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ kode: string }> },
) {
  const { kode } = await context.params;
  const code = normalizeRoomCode(kode);
  if (code.length !== 4) {
    return NextResponse.json({ error: "Ugyldig romkode." }, { status: 400 });
  }

  const hostSecret = request.headers.get("x-host-secret")?.trim() ?? "";
  if (!hostSecret) {
    return NextResponse.json(
      { error: "Mangler vertsnøkkel for å styre rommet." },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Ugyldig JSON i forespørselen." },
      { status: 400 },
    );
  }

  const action = body.action as HostAction;
  if (!VALID_ACTIONS.has(action)) {
    return NextResponse.json({ error: "Ugyldig handling." }, { status: 400 });
  }

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Supabase-servernøkkel mangler.";
    return NextResponse.json({ error: message }, { status: 503 });
  }

  const { data: room } = await admin
    .from("rooms")
    .select(
      "id, code, quiz_id, host_secret, status, current_question_index, question_started_at, time_extension_sec, bluff_choices",
    )
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return NextResponse.json({ error: "Fant ikke rommet." }, { status: 404 });
  }

  if (!verifyHostSecret(room.host_secret, hostSecret)) {
    return NextResponse.json(
      { error: "Ugyldig vertsnøkkel for dette rommet." },
      { status: 403 },
    );
  }

  const [quizRes, questionsRes] = await Promise.all([
    admin
      .from("quizzes")
      .select("id, title, settings")
      .eq("id", room.quiz_id)
      .single(),
    admin
      .from("questions")
      .select(
        "id, position, question_type, prompt, options, correct_index, config, time_limit_sec",
      )
      .eq("quiz_id", room.quiz_id)
      .order("position", { ascending: true }),
  ]);

  const quiz = quizRes.data;
  const settings = (quiz?.settings ?? {}) as QuizSettings;
  const hostPersona: HostPersona =
    settings.hostPersona === "gameshow" || settings.hostPersona === "hyttevert"
      ? settings.hostPersona
      : "pubvert";
  const aiCommentaryEnabled = settings.aiCommentary !== false;

  const questionList = questionsRes.data ?? [];
  if (questionList.length === 0) {
    return NextResponse.json(
      { error: "Quizen har ingen spørsmål." },
      { status: 409 },
    );
  }

  let shouldBroadcastLeaderboard = false;

  if (action === "start") {
    if (room.status !== "lobby") {
      return NextResponse.json(
        { error: "Quizen er allerede startet." },
        { status: 409 },
      );
    }

    const { error } = await admin
      .from("rooms")
      .update({
        status: "question",
        current_question_index: 0,
        question_started_at: new Date().toISOString(),
        time_extension_sec: 0,
        bluff_choices: null,
        host_commentary: null,
      })
      .eq("id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke starte quizen." },
        { status: 500 },
      );
    }
  } else if (action === "bluff_vote") {
    const currentQuestion = questionList[room.current_question_index];
    if (
      room.status !== "question" ||
      !currentQuestion ||
      parseQuestionType(currentQuestion.question_type) !== "bluff"
    ) {
      return NextResponse.json(
        { error: "Avstemning kan bare startes fra en aktiv Bløffmaker-runde." },
        { status: 409 },
      );
    }

    const bluffCfg = parseBluffConfig(currentQuestion.config);
    const { data: bluffRows } = await admin
      .from("bluffs")
      .select("player_id, bluff_text")
      .eq("room_id", room.id)
      .eq("question_id", currentQuestion.id);

    const choices = buildBluffChoices(bluffCfg.realAnswer, bluffRows ?? []);

    const { error } = await admin
      .from("rooms")
      .update({
        status: "bluff_vote",
        bluff_choices: choices as unknown as Json,
        question_started_at: new Date().toISOString(),
        time_extension_sec: 0,
      })
      .eq("id", room.id)
      .eq("status", "question");

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke starte avstemning for Bløffmaker." },
        { status: 500 },
      );
    }
  } else if (action === "reveal") {
    const currentQuestion = questionList[room.current_question_index];
    if (!currentQuestion) {
      return NextResponse.json(
        { error: "Fant ikke aktivt spørsmål." },
        { status: 409 },
      );
    }

    const qType = parseQuestionType(currentQuestion.question_type);
    const expectedStatuses =
      qType === "bluff" ? ["bluff_vote", "question"] : ["question"];

    if (!expectedStatuses.includes(room.status)) {
      return NextResponse.json(
        { error: "Kan bare vise fasit fra et aktivt spørsmål." },
        { status: 409 },
      );
    }

    const [playersRes, answersRes] = await Promise.all([
      admin
        .from("players")
        .select("id, nickname, avatar, score, streak")
        .eq("room_id", room.id),
      admin
        .from("answers")
        .select(
          "player_id, choice_index, answer_text, answer_number, bluff_choice_id, points_awarded, is_correct, answered_at",
        )
        .eq("room_id", room.id)
        .eq("question_id", currentQuestion.id),
    ]);

    const players = playersRes.data ?? [];
    const answers = answersRes.data ?? [];
    const answerByPlayer = new Map(answers.map((a) => [a.player_id, a]));

    const answerUpdates: Array<{
      player_id: string;
      points_awarded: number;
      is_correct: boolean;
      judge_reason: string | null;
      fooled_count: number;
    }> = [];
    const playerDeltas: Array<{
      player_id: string;
      score_delta: number;
      next_streak: number;
    }> = [];

    let correctCount = 0;
    let topBlufferName: string | null = null;
    let topBlufferFooled = 0;

    if (qType === "multiple_choice") {
      for (const p of players) {
        const ans = answerByPlayer.get(p.id);
        const isCorrect =
          ans !== undefined &&
          ans.choice_index === currentQuestion.correct_index;
        if (isCorrect) correctCount += 1;

        const points = ans?.points_awarded ?? 0;
        const nextStreak = isCorrect ? p.streak + 1 : 0;

        if (ans) {
          answerUpdates.push({
            player_id: p.id,
            points_awarded: points,
            is_correct: isCorrect,
            judge_reason: null,
            fooled_count: 0,
          });
        }
        playerDeltas.push({
          player_id: p.id,
          score_delta: points,
          next_streak: nextStreak,
        });
      }
    } else if (qType === "closest_number") {
      const cfg = parseClosestConfig(currentQuestion.config);
      const submissions = answers
        .filter((a) => typeof a.answer_number === "number")
        .map((a) => {
          const p = players.find((pl) => pl.id === a.player_id);
          return {
            playerId: a.player_id,
            value: a.answer_number as number,
            previousStreak: p?.streak ?? 0,
          };
        });

      const scored = scoreClosestNumberRound({
        target: cfg.target,
        min: cfg.min,
        max: cfg.max,
        exactTolerance: cfg.exactTolerance,
        submissions,
      });
      const scoredByPlayer = new Map(scored.map((s) => [s.playerId, s]));

      for (const p of players) {
        const s = scoredByPlayer.get(p.id);
        if (s) {
          if (s.isWinner || s.isExact) correctCount += 1;
          answerUpdates.push({
            player_id: p.id,
            points_awarded: s.pointsAwarded,
            is_correct: s.isWinner || s.isExact,
            judge_reason: s.isExact
              ? "Midt i blinken!"
              : s.isWinner
                ? "Nærmest fasit!"
                : s.pointsAwarded > 0
                  ? "Nær fasit"
                  : null,
            fooled_count: 0,
          });
          playerDeltas.push({
            player_id: p.id,
            score_delta: s.pointsAwarded,
            next_streak: s.nextStreak,
          });
        } else {
          playerDeltas.push({
            player_id: p.id,
            score_delta: 0,
            next_streak: 0,
          });
        }
      }
    } else if (qType === "free_text") {
      const cfg = parseFreeTextConfig(currentQuestion.config);
      const judgedList = await judgeFreeTextAnswers({
        prompt: currentQuestion.prompt,
        acceptedAnswers: cfg.acceptedAnswers,
        submissions: answers.map((a) => ({
          playerId: a.player_id,
          answerText: a.answer_text ?? "",
        })),
      });
      const judgedByPlayer = new Map(judgedList.map((j) => [j.playerId, j]));

      for (const p of players) {
        const ans = answerByPlayer.get(p.id);
        const verdict = judgedByPlayer.get(p.id);
        const isCorrect = Boolean(verdict?.isCorrect);
        if (isCorrect) correctCount += 1;

        const answeredMs = ans?.answered_at
          ? new Date(ans.answered_at).getTime()
          : Date.now();
        const scored = calculateAnswerScore({
          isCorrect,
          timeBonusEnabled: settings.timeBonus !== false,
          timeLimitSec:
            currentQuestion.time_limit_sec + (room.time_extension_sec ?? 0),
          questionStartedAt: room.question_started_at,
          answeredAtMs: answeredMs,
          previousStreak: p.streak,
        });

        if (ans) {
          answerUpdates.push({
            player_id: p.id,
            points_awarded: scored.pointsAwarded,
            is_correct: isCorrect,
            judge_reason: verdict?.reason ?? null,
            fooled_count: 0,
          });
        }

        playerDeltas.push({
          player_id: p.id,
          score_delta: scored.pointsAwarded,
          next_streak: scored.nextStreak,
        });
      }
    } else if (qType === "bluff") {
      const choices = parseStoredBluffChoices(room.bluff_choices);
      const votes = answers
        .filter((a) => Boolean(a.bluff_choice_id))
        .map((a) => ({
          playerId: a.player_id,
          bluffChoiceId: a.bluff_choice_id as string,
        }));

      const scored = scoreBluffRound({
        players: players.map((p) => ({ id: p.id, streak: p.streak })),
        choices,
        votes,
      });

      for (const s of scored) {
        const p = players.find((pl) => pl.id === s.playerId);
        if (s.foundTruth) correctCount += 1;
        if (s.fooledCount > topBlufferFooled && p) {
          topBlufferFooled = s.fooledCount;
          topBlufferName = p.nickname;
        }

        if (answerByPlayer.has(s.playerId)) {
          answerUpdates.push({
            player_id: s.playerId,
            points_awarded: s.pointsAwarded,
            is_correct: s.foundTruth,
            judge_reason:
              s.fooledCount > 0
                ? `Lurte ${s.fooledCount} spiller${s.fooledCount === 1 ? "" : "e"}!`
                : null,
            fooled_count: s.fooledCount,
          });
        }

        playerDeltas.push({
          player_id: s.playerId,
          score_delta: s.pointsAwarded,
          next_streak: s.nextStreak,
        });
      }
    }

    // Generate optional live AI host commentary based on updated scores
    let commentary: string | null = null;
    if (aiCommentaryEnabled && quiz) {
      const projectedPlayers = players.map((p) => {
        const delta = playerDeltas.find((d) => d.player_id === p.id);
        return toPublicPlayer({
          ...p,
          score: p.score + (delta?.score_delta ?? 0),
          streak: delta?.next_streak ?? p.streak,
        });
      });

      commentary = await generateHostCommentary({
        persona: hostPersona,
        stage: "reveal",
        quizTitle: quiz.title,
        questionIndex: room.current_question_index,
        totalQuestions: questionList.length,
        questionType: qType,
        prompt: currentQuestion.prompt,
        correctCount,
        totalAnswers: answers.length,
        players: projectedPlayers,
        topBlufferName,
        topBlufferFooled,
      });
    }

    const { data: applied, error: rpcError } = await admin.rpc(
      "apply_reveal_scores",
      {
        p_room_id: room.id,
        p_question_id: currentQuestion.id,
        p_expected_statuses: expectedStatuses,
        p_answer_updates: answerUpdates as unknown as Json,
        p_player_deltas: playerDeltas as unknown as Json,
        p_host_commentary: commentary ?? undefined,
      },
    );

    if (rpcError) {
      console.error("apply_reveal_scores failed:", rpcError);
      return NextResponse.json(
        { error: "Kunne ikke beregne og avsløre fasit." },
        { status: 500 },
      );
    }

    if (applied) {
      shouldBroadcastLeaderboard = true;
    }
  } else if (action === "leaderboard") {
    if (room.status !== "reveal") {
      return NextResponse.json(
        { error: "Vis fasit før poengtavlen." },
        { status: 409 },
      );
    }

    const { error } = await admin
      .from("rooms")
      .update({ status: "leaderboard" })
      .eq("id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke gå til poengtavle." },
        { status: 500 },
      );
    }
    shouldBroadcastLeaderboard = true;
  } else if (action === "next") {
    if (room.status !== "reveal" && room.status !== "leaderboard") {
      return NextResponse.json(
        { error: "Avslør gjeldende spørsmål før du går videre." },
        { status: 409 },
      );
    }

    const nextIndex = room.current_question_index + 1;
    if (nextIndex < questionList.length) {
      const { error } = await admin
        .from("rooms")
        .update({
          status: "question",
          current_question_index: nextIndex,
          question_started_at: new Date().toISOString(),
          time_extension_sec: 0,
          bluff_choices: null,
          host_commentary: null,
        })
        .eq("id", room.id);

      if (error) {
        return NextResponse.json(
          { error: "Kunne ikke starte neste spørsmål." },
          { status: 500 },
        );
      }
    } else {
      let finalCommentary: string | null = null;
      if (aiCommentaryEnabled && quiz) {
        const { data: players } = await admin
          .from("players")
          .select("id, nickname, avatar, score, streak")
          .eq("room_id", room.id);
        finalCommentary = await generateHostCommentary({
          persona: hostPersona,
          stage: "finished",
          quizTitle: quiz.title,
          questionIndex: room.current_question_index,
          totalQuestions: questionList.length,
          players: (players ?? []).map(toPublicPlayer),
        });
      }

      const { error } = await admin
        .from("rooms")
        .update({
          status: "finished",
          host_commentary: finalCommentary,
        })
        .eq("id", room.id);

      if (error) {
        return NextResponse.json(
          { error: "Kunne ikke avslutte quizen." },
          { status: 500 },
        );
      }
      shouldBroadcastLeaderboard = true;
    }
  } else if (action === "finish") {
    const { error } = await admin
      .from("rooms")
      .update({ status: "finished" })
      .eq("id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke avslutte quizen." },
        { status: 500 },
      );
    }
    shouldBroadcastLeaderboard = true;
  }

  const snapshot = await getRoomSnapshot(code, { hostSecret });
  if (!snapshot) {
    return NextResponse.json(
      { error: "Kunne ikke lese oppdatert romtilstand." },
      { status: 500 },
    );
  }

  try {
    await broadcastRoomEvent(code, "room_updated", {
      status: snapshot.room.status,
      currentQuestionIndex: snapshot.room.currentQuestionIndex,
      questionStartedAt: snapshot.room.questionStartedAt,
      timeExtensionSec: snapshot.room.timeExtensionSec,
      hostCommentary: snapshot.room.hostCommentary,
      serverNow: snapshot.room.serverNow,
      question: snapshot.currentQuestion,
      reveal: snapshot.reveal,
      answeredCount: snapshot.answeredCount,
      bluffCount: snapshot.bluffCount,
      awards: snapshot.awards,
    });

    if (shouldBroadcastLeaderboard) {
      await broadcastRoomEvent(code, "leaderboard_updated", {
        players: snapshot.players,
      });
    }
  } catch (err) {
    console.error("Broadcast advance event failed:", err);
  }

  return NextResponse.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  });
}

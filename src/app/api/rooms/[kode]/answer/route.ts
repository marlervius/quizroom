import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import {
  calculateAnswerScore,
  isAnswerWithinTimeLimit,
} from "@/lib/game/scoring";
import {
  parseBluffConfig,
  parseClosestConfig,
  parseQuestionType,
  parseStoredBluffChoices,
} from "@/lib/game/room-state";
import { normalizeRoomCode } from "@/lib/room-code";
import type { QuizSettings } from "@/types/quizrom";

function normalizeBluffComparison(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9æøå]/g, "");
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

  const playerToken = request.headers.get("x-player-token")?.trim() ?? "";
  if (!playerToken) {
    return NextResponse.json(
      { error: "Mangler spillerøkt. Bli med i rommet på nytt." },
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

  const questionId =
    typeof body.questionId === "string" ? body.questionId.trim() : "";
  if (!questionId) {
    return NextResponse.json(
      { error: "Mangler spørsmåls-ID." },
      { status: 400 },
    );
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
      "id, code, quiz_id, status, current_question_index, question_started_at, time_extension_sec, bluff_choices",
    )
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return NextResponse.json({ error: "Fant ikke rommet." }, { status: 404 });
  }

  if (room.status !== "question" && room.status !== "bluff_vote") {
    return NextResponse.json(
      { error: "Svarvinduet er stengt for dette spørsmålet." },
      { status: 409 },
    );
  }

  const [playerResult, quizResult, questionResult] = await Promise.all([
    admin
      .from("players")
      .select("id, streak")
      .eq("room_id", room.id)
      .eq("session_token", playerToken)
      .maybeSingle(),
    admin.from("quizzes").select("settings").eq("id", room.quiz_id).single(),
    admin
      .from("questions")
      .select(
        "id, position, question_type, correct_index, config, time_limit_sec",
      )
      .eq("quiz_id", room.quiz_id)
      .eq("position", room.current_question_index)
      .maybeSingle(),
  ]);

  const player = playerResult.data;
  if (!player) {
    return NextResponse.json(
      { error: "Spillerøkten ble ikke funnet i dette rommet." },
      { status: 401 },
    );
  }

  const activeQuestion = questionResult.data;
  if (!activeQuestion || activeQuestion.id !== questionId) {
    return NextResponse.json(
      { error: "Dette spørsmålet er ikke lenger aktivt." },
      { status: 409 },
    );
  }

  const qType = parseQuestionType(activeQuestion.question_type);
  const nowMs = Date.now();
  const effectiveTimeLimit =
    room.status === "bluff_vote"
      ? 25
      : activeQuestion.time_limit_sec;

  if (
    !isAnswerWithinTimeLimit(
      room.question_started_at,
      effectiveTimeLimit,
      nowMs,
      room.time_extension_sec ?? 0,
    )
  ) {
    return NextResponse.json(
      { error: "Tiden er dessverre ute for dette spørsmålet." },
      { status: 409 },
    );
  }

  const startedMs = room.question_started_at
    ? new Date(room.question_started_at).getTime()
    : nowMs;
  const responseMs = Number.isFinite(startedMs)
    ? Math.max(0, nowMs - startedMs)
    : 0;

  // BLUFF PHASE 1: Submit a fake answer
  if (qType === "bluff" && room.status === "question") {
    const bluffText =
      typeof body.bluffText === "string"
        ? body.bluffText.trim().replace(/\s+/g, " ")
        : "";
    if (bluffText.length < 1 || bluffText.length > 80) {
      return NextResponse.json(
        { error: "Skriv en bløff på 1–80 tegn." },
        { status: 400 },
      );
    }

    const bluffCfg = parseBluffConfig(activeQuestion.config);
    if (
      normalizeBluffComparison(bluffText) ===
      normalizeBluffComparison(bluffCfg.realAnswer)
    ) {
      return NextResponse.json(
        {
          error:
            "Oi! Du skrev faktisk det ekte svaret — dikt opp en løgn i stedet!",
        },
        { status: 400 },
      );
    }

    const { error: bluffError } = await admin.from("bluffs").insert({
      room_id: room.id,
      question_id: activeQuestion.id,
      player_id: player.id,
      bluff_text: bluffText,
    });

    if (bluffError) {
      if (bluffError.code === "23505") {
        return NextResponse.json(
          { error: "Du har allerede sendt inn din bløff!" },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: "Kunne ikke lagre bløffen. Prøv igjen." },
        { status: 500 },
      );
    }

    const [bluffCountRes, playerCountRes] = await Promise.all([
      admin
        .from("bluffs")
        .select("id", { count: "exact", head: true })
        .eq("room_id", room.id)
        .eq("question_id", activeQuestion.id),
      admin
        .from("players")
        .select("id", { count: "exact", head: true })
        .eq("room_id", room.id),
    ]);

    const bluffCount = bluffCountRes.count ?? 1;
    const playerCount = playerCountRes.count ?? 1;

    try {
      await broadcastRoomEvent(room.code, "answer_received", {
        questionId: activeQuestion.id,
        answeredCount: bluffCount,
        bluffCount,
        playerCount,
      });
    } catch (err) {
      console.error("Broadcast bluff answer_received failed:", err);
    }

    return NextResponse.json(
      {
        accepted: true,
        phase: "bluff_submit",
        questionId: activeQuestion.id,
        bluffText,
      },
      { status: 201 },
    );
  }

  // Otherwise we record an answer atomically via record_answer_atomic RPC
  const settings = (quizResult.data?.settings ?? {}) as QuizSettings;
  let choiceIndex: number | undefined;
  let answerText: string | undefined;
  let answerNumber: number | undefined;
  let bluffChoiceId: string | undefined;
  let pointsAwarded = 0;
  let isCorrect: boolean | undefined;

  if (qType === "multiple_choice") {
    const rawIdx =
      typeof body.choiceIndex === "number" ? Math.trunc(body.choiceIndex) : -1;
    if (rawIdx < 0 || rawIdx > 3) {
      return NextResponse.json(
        { error: "Velg et gyldig svaralternativ (A–D)." },
        { status: 400 },
      );
    }
    choiceIndex = rawIdx;
    isCorrect = choiceIndex === activeQuestion.correct_index;
    const scored = calculateAnswerScore({
      isCorrect,
      timeBonusEnabled: settings.timeBonus !== false,
      timeLimitSec:
        activeQuestion.time_limit_sec + (room.time_extension_sec ?? 0),
      questionStartedAt: room.question_started_at,
      answeredAtMs: nowMs,
      previousStreak: player.streak,
    });
    pointsAwarded = scored.pointsAwarded;
  } else if (qType === "closest_number") {
    const rawNum =
      typeof body.answerNumber === "number" ? body.answerNumber : NaN;
    const cfg = parseClosestConfig(activeQuestion.config);
    if (!Number.isFinite(rawNum)) {
      return NextResponse.json(
        { error: "Oppgi et gyldig tall." },
        { status: 400 },
      );
    }
    // Clamp softly within extended bounds so custom typing stays reasonable
    answerNumber = Math.min(Math.max(rawNum, cfg.min), cfg.max);
  } else if (qType === "free_text") {
    const rawText =
      typeof body.answerText === "string"
        ? body.answerText.trim().replace(/\s+/g, " ")
        : "";
    if (rawText.length < 1 || rawText.length > 100) {
      return NextResponse.json(
        { error: "Skriv et svar på 1–100 tegn." },
        { status: 400 },
      );
    }
    answerText = rawText;
  } else if (qType === "bluff" && room.status === "bluff_vote") {
    const rawChoiceId =
      typeof body.bluffChoiceId === "string" ? body.bluffChoiceId.trim() : "";
    const choices = parseStoredBluffChoices(room.bluff_choices);
    const picked = choices.find((c) => c.id === rawChoiceId);
    if (!picked) {
      return NextResponse.json(
        { error: "Ugyldig bløff-alternativ." },
        { status: 400 },
      );
    }
    if (picked.authorIds.includes(player.id)) {
      return NextResponse.json(
        { error: "Du kan ikke stemme på din egen bløff!" },
        { status: 409 },
      );
    }
    bluffChoiceId = picked.id;
  } else {
    return NextResponse.json(
      { error: "Ugyldig tilstand for å sende inn svar." },
      { status: 409 },
    );
  }

  const { data: rpcStatus, error: rpcError } = await admin.rpc(
    "record_answer_atomic",
    {
      p_room_id: room.id,
      p_question_id: activeQuestion.id,
      p_player_id: player.id,
      p_expected_status: room.status,
      p_choice_index: choiceIndex,
      p_answer_text: answerText,
      p_answer_number: answerNumber,
      p_bluff_choice_id: bluffChoiceId,
      p_points_awarded: pointsAwarded,
      p_is_correct: isCorrect,
      p_response_ms: responseMs,
      p_answered_at: new Date(nowMs).toISOString(),
    },
  );

  if (rpcError) {
    console.error("record_answer_atomic failed:", rpcError);
    return NextResponse.json(
      { error: "Kunne ikke lagre svaret. Prøv igjen." },
      { status: 500 },
    );
  }

  if (rpcStatus === "DUPLICATE") {
    return NextResponse.json(
      { error: "Du har allerede svart på dette spørsmålet." },
      { status: 409 },
    );
  }

  if (rpcStatus === "CLOSED" || rpcStatus === "NOT_FOUND") {
    return NextResponse.json(
      { error: "Svarvinduet er stengt for dette spørsmålet." },
      { status: 409 },
    );
  }

  const [answeredCountRes, playerCountRes] = await Promise.all([
    admin
      .from("answers")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id)
      .eq("question_id", activeQuestion.id),
    admin
      .from("players")
      .select("id", { count: "exact", head: true })
      .eq("room_id", room.id),
  ]);

  const answeredCount = answeredCountRes.count ?? 1;
  const playerCount = playerCountRes.count ?? 1;

  try {
    await broadcastRoomEvent(room.code, "answer_received", {
      questionId: activeQuestion.id,
      answeredCount,
      playerCount,
    });
  } catch (err) {
    console.error("Broadcast answer_received failed:", err);
  }

  // Intentionally return ONLY confirmation + locked input (never isCorrect or pointsAwarded!)
  return NextResponse.json(
    {
      accepted: true,
      questionId: activeQuestion.id,
      choiceIndex: choiceIndex ?? null,
      answerText: answerText ?? null,
      answerNumber: answerNumber ?? null,
      bluffChoiceId: bluffChoiceId ?? null,
    },
    { status: 201 },
  );
}

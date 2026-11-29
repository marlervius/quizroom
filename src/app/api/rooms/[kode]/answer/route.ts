import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import {
  calculateAnswerScore,
  isAnswerWithinTimeLimit,
} from "@/lib/game/scoring";
import { normalizeRoomCode } from "@/lib/room-code";
import type { QuizSettings } from "@/types/quizrom";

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
  const choiceIndex =
    typeof body.choiceIndex === "number" ? Math.trunc(body.choiceIndex) : -1;

  if (!questionId || choiceIndex < 0 || choiceIndex > 3) {
    return NextResponse.json(
      { error: "Ugyldig spørsmål eller svaralternativ." },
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
      "id, code, quiz_id, status, current_question_index, question_started_at",
    )
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return NextResponse.json({ error: "Fant ikke rommet." }, { status: 404 });
  }

  if (room.status !== "question") {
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
      .select("id, position, correct_index, time_limit_sec")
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

  const nowMs = Date.now();
  if (
    !isAnswerWithinTimeLimit(
      room.question_started_at,
      activeQuestion.time_limit_sec,
      nowMs,
    )
  ) {
    return NextResponse.json(
      { error: "Tiden er dessverre ute for dette spørsmålet." },
      { status: 409 },
    );
  }

  const settings = (quizResult.data?.settings ?? {}) as QuizSettings;
  const isCorrect = choiceIndex === activeQuestion.correct_index;

  // Server-authoritative score calculation stored on answers; NOT applied to
  // players.score or returned to the client until the host triggers reveal.
  const { pointsAwarded } = calculateAnswerScore({
    isCorrect,
    timeBonusEnabled: settings.timeBonus !== false,
    timeLimitSec: activeQuestion.time_limit_sec,
    questionStartedAt: room.question_started_at,
    answeredAtMs: nowMs,
    previousStreak: player.streak,
  });

  const { error: insertError } = await admin.from("answers").insert({
    room_id: room.id,
    question_id: activeQuestion.id,
    player_id: player.id,
    choice_index: choiceIndex,
    points_awarded: pointsAwarded,
    answered_at: new Date(nowMs).toISOString(),
  });

  if (insertError) {
    if (insertError.code === "23505") {
      return NextResponse.json(
        { error: "Du har allerede svart på dette spørsmålet." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Kunne ikke lagre svaret. Prøv igjen." },
      { status: 500 },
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

  // Intentionally return ONLY confirmation + locked choice (never isCorrect or pointsAwarded!)
  return NextResponse.json(
    {
      accepted: true,
      questionId: activeQuestion.id,
      choiceIndex,
    },
    { status: 201 },
  );
}

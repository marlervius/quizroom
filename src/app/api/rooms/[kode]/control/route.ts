import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import {
  getRoomSnapshot,
  verifyHostSecret,
} from "@/lib/game/room-state";
import { BASE_CORRECT_POINTS } from "@/lib/game/scoring";
import { normalizeRoomCode } from "@/lib/room-code";
import type { SoundCue } from "@/types/quizrom";

const VALID_SOUND_CUES = new Set<SoundCue>([
  "drumroll",
  "applause",
  "buzzer",
  "airhorn",
]);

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
      { error: "Mangler vertsnøkkel for fjernkontroll." },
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

  const action = typeof body.action === "string" ? body.action : "";

  const admin = createAdminClient();
  const { data: room } = await admin
    .from("rooms")
    .select(
      "id, code, quiz_id, host_secret, status, current_question_index, time_extension_sec",
    )
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return NextResponse.json({ error: "Fant ikke rommet." }, { status: 404 });
  }

  if (!verifyHostSecret(room.host_secret, hostSecret)) {
    return NextResponse.json(
      { error: "Ugyldig vertsnøkkel." },
      { status: 403 },
    );
  }

  if (action === "sound_cue") {
    const cue = body.cue as SoundCue;
    if (!VALID_SOUND_CUES.has(cue)) {
      return NextResponse.json({ error: "Ugyldig lydeffekt." }, { status: 400 });
    }
    await broadcastRoomEvent(code, "sound_cue", {
      cue,
      triggeredAt: new Date().toISOString(),
    });
    return NextResponse.json({ ok: true, cue });
  }

  if (action === "extend_time") {
    if (room.status !== "question" && room.status !== "bluff_vote") {
      return NextResponse.json(
        { error: "Kan bare legge til tid under et aktivt spørsmål." },
        { status: 409 },
      );
    }
    const addSec =
      typeof body.seconds === "number"
        ? Math.min(Math.max(Math.trunc(body.seconds), 5), 30)
        : 10;
    const nextExtension = Math.min((room.time_extension_sec ?? 0) + addSec, 120);

    const { error } = await admin
      .from("rooms")
      .update({ time_extension_sec: nextExtension })
      .eq("id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke forlenge tiden." },
        { status: 500 },
      );
    }

    const serverNow = new Date().toISOString();
    await broadcastRoomEvent(code, "time_extended", {
      timeExtensionSec: nextExtension,
      serverNow,
    });

    const snapshot = await getRoomSnapshot(code, { hostSecret });
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (action === "kick_player") {
    const playerId = typeof body.playerId === "string" ? body.playerId.trim() : "";
    if (!playerId) {
      return NextResponse.json({ error: "Mangler spiller-ID." }, { status: 400 });
    }

    const { error } = await admin
      .from("players")
      .delete()
      .eq("id", playerId)
      .eq("room_id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke fjerne spilleren." },
        { status: 500 },
      );
    }

    const snapshot = await getRoomSnapshot(code, { hostSecret });
    if (snapshot) {
      await broadcastRoomEvent(code, "player_kicked", {
        playerId,
        players: snapshot.players,
      });
      await broadcastRoomEvent(code, "leaderboard_updated", {
        players: snapshot.players,
      });
    }

    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (action === "override_answer") {
    const questionId =
      typeof body.questionId === "string" ? body.questionId.trim() : "";
    const playerId =
      typeof body.playerId === "string" ? body.playerId.trim() : "";
    const approve = Boolean(body.approve);

    if (!questionId || !playerId) {
      return NextResponse.json(
        { error: "Mangler spørsmåls-ID eller spiller-ID." },
        { status: 400 },
      );
    }

    const newPoints = approve ? BASE_CORRECT_POINTS : 0;
    const reason = approve ? "Godkjent av vert" : "Underkjent av vert";

    const { data: rpcResult, error: rpcError } = await admin.rpc(
      "override_answer_judgment",
      {
        p_room_id: room.id,
        p_question_id: questionId,
        p_player_id: playerId,
        p_new_is_correct: approve,
        p_new_points: newPoints,
        p_reason: reason,
      },
    );

    if (rpcError) {
      return NextResponse.json(
        { error: "Kunne ikke overstyre dommen." },
        { status: 500 },
      );
    }

    const resultObj =
      rpcResult && typeof rpcResult === "object"
        ? (rpcResult as Record<string, unknown>)
        : {};
    if (!resultObj.ok) {
      return NextResponse.json(
        { error: "Kan bare overstyre svar under fasit eller poengtavle." },
        { status: 409 },
      );
    }

    const snapshot = await getRoomSnapshot(code, { hostSecret });
    if (snapshot) {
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
      await broadcastRoomEvent(code, "leaderboard_updated", {
        players: snapshot.players,
      });
    }

    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (action === "speak_commentary") {
    const text =
      typeof body.text === "string" ? body.text.trim().slice(0, 350) : "";
    if (!text) {
      return NextResponse.json(
        { error: "Skriv en melding å lese opp." },
        { status: 400 },
      );
    }

    await admin
      .from("rooms")
      .update({ host_commentary: text })
      .eq("id", room.id);

    await broadcastRoomEvent(code, "host_commentary", {
      text,
      speak: true,
      triggeredAt: new Date().toISOString(),
    });

    return NextResponse.json({ ok: true, text });
  }

  return NextResponse.json({ error: "Ukjent kontrollhandling." }, { status: 400 });
}

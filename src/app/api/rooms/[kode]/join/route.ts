import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import { toPublicPlayer } from "@/lib/game/room-state";
import { normalizeRoomCode } from "@/lib/room-code";

const DEFAULT_AVATAR = "🎯";

export async function POST(
  request: Request,
  context: { params: Promise<{ kode: string }> },
) {
  const { kode } = await context.params;
  const code = normalizeRoomCode(kode);
  if (code.length !== 4) {
    return NextResponse.json(
      { error: "Ugyldig romkode (må være 4 tegn)." },
      { status: 400 },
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

  const { data: room, error: roomError } = await admin
    .from("rooms")
    .select("id, code, status")
    .eq("code", code)
    .maybeSingle();

  if (roomError || !room) {
    return NextResponse.json(
      { error: "Fant ikke rommet. Sjekk at romkoden er riktig." },
      { status: 404 },
    );
  }

  const existingToken =
    typeof body.sessionToken === "string" ? body.sessionToken.trim() : "";

  // Seamless reconnect if client already holds a valid session_token for this room
  if (existingToken) {
    const { data: existingPlayer } = await admin
      .from("players")
      .select("id, nickname, avatar, score, streak, session_token")
      .eq("room_id", room.id)
      .eq("session_token", existingToken)
      .maybeSingle();

    if (existingPlayer) {
      return NextResponse.json({
        player: toPublicPlayer(existingPlayer),
        sessionToken: existingPlayer.session_token,
        reconnected: true,
      });
    }
  }

  if (room.status === "finished") {
    return NextResponse.json(
      { error: "Denne quizen er allerede avsluttet." },
      { status: 409 },
    );
  }

  const nickname =
    typeof body.nickname === "string"
      ? body.nickname.trim().replace(/\s+/g, " ")
      : "";
  if (nickname.length < 1 || nickname.length > 24) {
    return NextResponse.json(
      { error: "Velg et kallenavn på 1–24 tegn." },
      { status: 400 },
    );
  }

  const rawAvatar =
    typeof body.avatar === "string" ? body.avatar.trim() : DEFAULT_AVATAR;
  const avatar =
    rawAvatar.length > 0 && rawAvatar.length <= 12 ? rawAvatar : DEFAULT_AVATAR;

  const { data: createdPlayer, error: insertError } = await admin
    .from("players")
    .insert({
      room_id: room.id,
      nickname,
      avatar,
    })
    .select("id, nickname, avatar, score, streak, session_token")
    .single();

  if (insertError || !createdPlayer) {
    if (insertError?.code === "23505") {
      return NextResponse.json(
        { error: "Kallenavnet er allerede i bruk i dette rommet. Velg et annet!" },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Kunne ikke bli med i rommet. Prøv igjen." },
      { status: 500 },
    );
  }

  const { count } = await admin
    .from("players")
    .select("id", { count: "exact", head: true })
    .eq("room_id", room.id);

  const publicPlayer = toPublicPlayer(createdPlayer);

  try {
    await broadcastRoomEvent(room.code, "player_joined", {
      player: publicPlayer,
      playerCount: count ?? 1,
    });
  } catch (err) {
    console.error("Broadcast player_joined failed:", err);
  }

  return NextResponse.json(
    {
      player: publicPlayer,
      sessionToken: createdPlayer.session_token,
      reconnected: false,
    },
    { status: 201 },
  );
}

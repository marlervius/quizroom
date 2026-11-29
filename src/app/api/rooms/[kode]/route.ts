import { NextResponse } from "next/server";
import { getRoomSnapshot } from "@/lib/game/room-state";

export async function GET(
  request: Request,
  context: { params: Promise<{ kode: string }> },
) {
  const { kode } = await context.params;
  const playerToken = request.headers.get("x-player-token");
  const hostSecretHeader = request.headers.get("x-host-secret");

  try {
    const snapshot = await getRoomSnapshot(kode, {
      playerToken,
      hostSecret: hostSecretHeader !== null ? hostSecretHeader : undefined,
    });

    if (!snapshot) {
      return NextResponse.json(
        { error: "Fant ikke rommet. Sjekk at romkoden er riktig." },
        { status: 404 },
      );
    }

    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Kunne ikke hente romtilstand.";
    const status = message.includes("SUPABASE_SECRET_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

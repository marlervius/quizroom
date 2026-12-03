import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyHostSecret } from "@/lib/game/room-state";
import { synthesizeHostVoice } from "@/lib/ai/host-producer";
import { enforceRateLimit } from "@/lib/rate-limit";
import { normalizeRoomCode } from "@/lib/room-code";
import type { HostPersona, QuizSettings } from "@/types/quizrom";

export async function POST(
  request: Request,
  context: { params: Promise<{ kode: string }> },
) {
  const limited = enforceRateLimit(request, {
    bucket: "host-voice",
    limit: 30,
    windowMs: 5 * 60_000,
  });
  if (limited) return limited;

  const { kode } = await context.params;
  const code = normalizeRoomCode(kode);
  if (code.length !== 4) {
    return NextResponse.json({ error: "Ugyldig romkode." }, { status: 400 });
  }

  const hostSecret = request.headers.get("x-host-secret")?.trim() ?? "";
  if (!hostSecret) {
    return NextResponse.json(
      { error: "Mangler vertsnøkkel for AI-stemme." },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Ugyldig JSON." }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 600) {
    return NextResponse.json(
      { error: "Teksten må være mellom 1 og 600 tegn." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data: room } = await admin
    .from("rooms")
    .select("id, quiz_id, host_secret")
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return NextResponse.json({ error: "Fant ikke rommet." }, { status: 404 });
  }

  if (!verifyHostSecret(room.host_secret, hostSecret)) {
    return NextResponse.json({ error: "Ugyldig vertsnøkkel." }, { status: 403 });
  }

  const { data: quiz } = await admin
    .from("quizzes")
    .select("settings")
    .eq("id", room.quiz_id)
    .maybeSingle();

  const settings = (quiz?.settings ?? {}) as QuizSettings;
  const requestedPersona = body.persona;
  const persona: HostPersona =
    requestedPersona === "pubvert" ||
    requestedPersona === "gameshow" ||
    requestedPersona === "hyttevert"
      ? requestedPersona
      : settings.hostPersona === "gameshow" ||
          settings.hostPersona === "hyttevert"
        ? settings.hostPersona
        : "pubvert";

  try {
    const { audioBuffer, mimeType } = await synthesizeHostVoice(text, persona);
    return new NextResponse(new Uint8Array(audioBuffer), {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Kunne ikke generere AI-stemme.";
    const status = message.includes("GEMINI_API_KEY") ? 503 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

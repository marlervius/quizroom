import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  roomChannelName,
  type RoomBroadcastEvent,
  type RoomBroadcastPayload,
} from "@/types/quizrom";

/**
 * Server-only Supabase admin client using SUPABASE_SECRET_KEY.
 * Bypasses RLS for server-authoritative game operations (room creation,
 * joining, answer verification, scoring) so secrets and correct_index
 * are never exposed to player clients.
 */
export function createAdminClient() {
  if (typeof window !== "undefined") {
    throw new Error("createAdminClient() kan kun brukes på serveren.");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    throw new Error(
      "Mangler NEXT_PUBLIC_SUPABASE_URL eller SUPABASE_SECRET_KEY i miljøvariablene.",
    );
  }

  return createSupabaseClient<Database>(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Sends a sanitized Realtime Broadcast message to all clients subscribed to `room:<CODE>`
 * via Supabase Realtime's HTTP Broadcast endpoint (no WebSocket handshake needed server-side).
 */
export async function broadcastRoomEvent<E extends RoomBroadcastEvent>(
  roomCode: string,
  event: E,
  payload: RoomBroadcastPayload[E],
): Promise<void> {
  if (typeof window !== "undefined") {
    throw new Error("broadcastRoomEvent() kan kun brukes på serveren.");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    throw new Error(
      "Mangler NEXT_PUBLIC_SUPABASE_URL eller SUPABASE_SECRET_KEY i miljøvariablene.",
    );
  }

  const response = await fetch(`${url}/realtime/v1/api/broadcast`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messages: [
        {
          topic: roomChannelName(roomCode),
          event,
          payload,
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Realtime broadcast feilet (${response.status}): ${body || response.statusText}`,
    );
  }
}

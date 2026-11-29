import { NextResponse } from "next/server";
import { broadcastRoomEvent, createAdminClient } from "@/lib/supabase/admin";
import { getRoomSnapshot, verifyHostSecret } from "@/lib/game/room-state";
import { normalizeRoomCode } from "@/lib/room-code";

type HostAction = "start" | "reveal" | "leaderboard" | "next" | "finish";

const VALID_ACTIONS = new Set<HostAction>([
  "start",
  "reveal",
  "leaderboard",
  "next",
  "finish",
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
      "id, code, quiz_id, host_secret, status, current_question_index, question_started_at",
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

  const { data: questions } = await admin
    .from("questions")
    .select("id, position, correct_index")
    .eq("quiz_id", room.quiz_id)
    .order("position", { ascending: true });

  const questionList = questions ?? [];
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
      })
      .eq("id", room.id);

    if (error) {
      return NextResponse.json(
        { error: "Kunne ikke starte quizen." },
        { status: 500 },
      );
    }
  } else if (action === "reveal") {
    if (room.status !== "question") {
      return NextResponse.json(
        { error: "Kan bare vise fasit fra et aktivt spørsmål." },
        { status: 409 },
      );
    }

    // Atomic conditional transition prevents double-scoring if host clicks twice concurrently
    const { data: transitioned, error: transitionError } = await admin
      .from("rooms")
      .update({ status: "reveal" })
      .eq("id", room.id)
      .eq("status", "question")
      .select("id")
      .maybeSingle();

    if (transitionError) {
      return NextResponse.json(
        { error: "Kunne ikke avsløre fasit." },
        { status: 500 },
      );
    }

    if (transitioned) {
      const currentQuestion = questionList[room.current_question_index];
      if (currentQuestion) {
        const [playersRes, answersRes] = await Promise.all([
          admin
            .from("players")
            .select("id, score, streak")
            .eq("room_id", room.id),
          admin
            .from("answers")
            .select("player_id, choice_index, points_awarded")
            .eq("room_id", room.id)
            .eq("question_id", currentQuestion.id),
        ]);

        const answerByPlayer = new Map(
          (answersRes.data ?? []).map((a) => [a.player_id, a]),
        );

        await Promise.all(
          (playersRes.data ?? []).map((player) => {
            const ans = answerByPlayer.get(player.id);
            const isCorrect =
              ans !== undefined &&
              ans.choice_index === currentQuestion.correct_index;

            const nextScore = player.score + (ans?.points_awarded ?? 0);
            const nextStreak = isCorrect ? player.streak + 1 : 0;

            if (nextScore === player.score && nextStreak === player.streak) {
              return Promise.resolve();
            }

            return admin
              .from("players")
              .update({ score: nextScore, streak: nextStreak })
              .eq("id", player.id);
          }),
        );
      }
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
        })
        .eq("id", room.id);

      if (error) {
        return NextResponse.json(
          { error: "Kunne ikke starte neste spørsmål." },
          { status: 500 },
        );
      }
    } else {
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
      serverNow: snapshot.room.serverNow,
      question: snapshot.currentQuestion,
      reveal: snapshot.reveal,
      answeredCount: snapshot.answeredCount,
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

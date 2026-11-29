import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateRoomCode } from "@/lib/room-code";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId =
    typeof claimsData?.claims?.sub === "string" ? claimsData.claims.sub : null;

  if (!userId) {
    return NextResponse.json(
      { error: "Du må være logget inn for å starte en lagret quiz." },
      { status: 401 },
    );
  }

  // Verify ownership via RLS-enforced SSR client
  const { data: quiz, error: quizError } = await supabase
    .from("quizzes")
    .select("id")
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (quizError || !quiz) {
    return NextResponse.json(
      { error: "Fant ikke quizen i biblioteket ditt." },
      { status: 404 },
    );
  }

  const { count: questionCount } = await supabase
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("quiz_id", quiz.id);

  if (!questionCount || questionCount === 0) {
    return NextResponse.json(
      { error: "Denne quizen har ingen spørsmål." },
      { status: 409 },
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

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode(4);
    const { data: room, error: roomError } = await admin
      .from("rooms")
      .insert({
        code,
        quiz_id: quiz.id,
        status: "lobby",
        current_question_index: 0,
      })
      .select("id, code, host_secret")
      .single();

    if (!roomError && room) {
      return NextResponse.json(
        {
          roomId: room.id,
          roomCode: room.code,
          hostSecret: room.host_secret,
        },
        { status: 201 },
      );
    }

    if (roomError?.code !== "23505") {
      return NextResponse.json(
        { error: "Kunne ikke opprette nytt rom for quizen." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json(
    { error: "Kunne ikke generere en ledig romkode. Prøv igjen." },
    { status: 500 },
  );
}

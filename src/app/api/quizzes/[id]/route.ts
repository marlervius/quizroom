import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function DELETE(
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
      { error: "Du må være logget inn for å slette en quiz." },
      { status: 401 },
    );
  }

  const { data: deleted, error } = await supabase
    .from("quizzes")
    .delete()
    .eq("id", id)
    .eq("owner_id", userId)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: "Kunne ikke slette quizen." },
      { status: 500 },
    );
  }

  if (!deleted) {
    return NextResponse.json(
      { error: "Fant ikke quizen i biblioteket ditt." },
      { status: 404 },
    );
  }

  return NextResponse.json({ deleted: true, id: deleted.id });
}

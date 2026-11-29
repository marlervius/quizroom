import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    env: {
      supabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      supabasePublishableKey: Boolean(
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      ),
      supabaseSecretKey: Boolean(process.env.SUPABASE_SECRET_KEY),
      geminiApiKey: Boolean(process.env.GEMINI_API_KEY),
    },
  });
}

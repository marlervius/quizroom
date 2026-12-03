import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { QuizBuilder } from "@/components/QuizBuilder";

export const metadata: Metadata = {
  title: "Lag ny quiz",
};

async function QuizBuilderLoader({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const [supabase, resolved] = await Promise.all([
    createClient(),
    searchParams,
  ]);

  let userEmail: string | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    if (typeof data?.claims?.sub === "string") {
      userEmail =
        typeof data.claims.email === "string" ? data.claims.email : "Vert";
    }
  } catch {
    userEmail = null;
  }

  return (
    <QuizBuilder
      isLoggedIn={Boolean(userEmail)}
      userEmail={userEmail}
      editQuizId={resolved.edit ?? null}
    />
  );
}

export default function NewQuizPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-10">
      <header className="mb-8 flex items-center justify-between">
        <Link
          href="/"
          className="text-sm text-slate-400 transition hover:text-white"
        >
          ← Tilbake til forsiden
        </Link>
        <Link
          href="/mine-quizer"
          className="text-sm text-slate-400 transition hover:text-white"
        >
          Mine quizer
        </Link>
      </header>

      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Quizstudio
        </h1>
        <p className="mt-2 max-w-2xl text-slate-300">
          Lag en helaftens quiz fra tema, tekst, nettside, PDF eller bilde — bland
          flervalg, nærmest vinner, fritekst med AI-dommer og Bløffmaker!
        </p>
      </div>

      <Suspense
        fallback={
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-sm text-slate-400">
            Laster quizstudio …
          </div>
        }
      >
        <QuizBuilderLoader searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

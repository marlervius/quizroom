import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { HostAuthCard } from "@/components/HostAuthCard";
import {
  MyQuizzesList,
  type SavedQuizSummary,
} from "@/components/MyQuizzesList";
import type { QuizSettings } from "@/types/quizrom";

export const metadata: Metadata = {
  title: "Mine quizer",
};

async function QuizLibraryContent({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string }>;
}) {
  const [supabase, resolvedSearchParams] = await Promise.all([
    createClient(),
    searchParams,
  ]);
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const userEmail = typeof claims?.email === "string" ? claims.email : null;

  if (!userId) {
    return (
      <HostAuthCard
        initialAuthError={resolvedSearchParams.auth_error === "1"}
      />
    );
  }

  const { data: rows } = await supabase
    .from("quizzes")
    .select("id, title, settings, created_at, questions(count)")
    .order("created_at", { ascending: false });

  const quizzes: SavedQuizSummary[] = (rows ?? []).map((row) => {
    const questionAgg = Array.isArray(row.questions) ? row.questions[0] : null;
    const count =
      questionAgg &&
      typeof questionAgg === "object" &&
      "count" in questionAgg &&
      typeof questionAgg.count === "number"
        ? questionAgg.count
        : 0;

    return {
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      questionCount: count,
      settings: (row.settings ?? {}) as QuizSettings,
    };
  });

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/50 px-5 py-3.5">
        <p className="text-sm text-slate-300">
          Innlogget som{" "}
          <span className="font-semibold text-white">
            {userEmail ?? "Vert"}
          </span>
        </p>
        <form action="/auth/signout" method="post">
          <button
            type="submit"
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            Logg ut
          </button>
        </form>
      </div>

      <MyQuizzesList initialQuizzes={quizzes} />
    </>
  );
}

export default function MyQuizzesPage({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string }>;
}) {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col px-6 py-12">
      <div className="mb-8 flex items-center justify-between">
        <Link
          href="/"
          className="text-sm text-slate-400 transition hover:text-white"
        >
          ← Tilbake til forsiden
        </Link>
        <Link
          href="/ny"
          className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
        >
          Lag ny quiz
        </Link>
      </div>

      <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
        Mine quizer
      </h1>

      <Suspense
        fallback={
          <div className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
            Laster quizbibliotek …
          </div>
        }
      >
        <QuizLibraryContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

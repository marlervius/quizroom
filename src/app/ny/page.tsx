import type { Metadata } from "next";
import Link from "next/link";
import { QuizBuilder } from "@/components/QuizBuilder";

export const metadata: Metadata = {
  title: "Lag ny quiz",
};

export default function NewQuizPage() {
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
          Lag ny quiz
        </h1>
        <p className="mt-2 max-w-2xl text-slate-300">
          Generer et komplett utkast med Gemini, rediger eller regenerer
          enkeltspørsmål, og start et rom på storskjermen når du er klar.
        </p>
      </div>

      <QuizBuilder />
    </main>
  );
}

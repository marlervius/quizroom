import Link from "next/link";
import { JoinRoomForm } from "@/components/JoinRoomForm";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-between px-6 py-12">
      <header className="flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-amber-400">
          Quizrom
        </span>
        <nav className="flex items-center gap-4 text-sm text-slate-300">
          <Link href="/ny" className="transition hover:text-white">
            Lag quiz
          </Link>
          <Link href="/mine-quizer" className="transition hover:text-white">
            Mine quizer
          </Link>
        </nav>
      </header>

      <section className="my-auto py-16">
        <p className="mb-3 inline-flex rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
          Stue- og pubquiz i sanntid
        </p>
        <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-white sm:text-5xl">
          Storskjerm for verten. Mobilen som svarkontroller.
        </h1>
        <p className="mt-4 max-w-xl text-base text-slate-300 sm:text-lg">
          Lag en komplett quiz på sekunder med AI, vis spørsmålene på TV-en og
          la gjestene bli med via QR-kode eller 4-tegns romkode – helt uten
          konto.
        </p>

        <div className="mt-10 flex flex-col gap-6">
          <JoinRoomForm />

          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/ny"
              className="rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:border-slate-500 hover:bg-slate-800"
            >
              Lag ny quiz
            </Link>
            <Link
              href="/mine-quizer"
              className="text-sm font-medium text-slate-400 transition hover:text-slate-200"
            >
              Åpne mine lagrede quizer →
            </Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-800 pt-6 text-xs text-slate-500">
        Quizrom v1 · Next.js + Supabase + Gemini
      </footer>
    </main>
  );
}

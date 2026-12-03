import Link from "next/link";
import { JoinRoomForm } from "@/components/JoinRoomForm";

const SHOW_HIGHLIGHTS = [
  {
    emoji: "🎭",
    title: "4 spillformater",
    body: "Bland flervalg, Nærmest vinner, Fritekst med AI-dommer og Bløffmaker i samme kveld.",
  },
  {
    emoji: "🎙️",
    title: "AI-programleder & lyd",
    body: "Live-kommentarer, norsk Gemini TTS-stemme, lydeffekter, konfetti og kveldens kåringer.",
  },
  {
    emoji: "📱",
    title: "Vert-fjernkontroll",
    body: "Ren TV-visning på storskjermen mens verten styrer showet, fasit og lydbrett fra mobilen.",
  },
  {
    emoji: "📎",
    title: "Quiz fra hva som helst",
    body: "Lag quiz av tema, interne notater, nettsider, PDF-er, bilder eller ferske nyheter.",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-between px-6 py-10">
      <header className="flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-amber-400">
          Quizrom
        </span>
        <nav className="flex items-center gap-4 text-sm text-slate-300">
          <Link href="/ny" className="transition hover:text-white">
            Quizstudio
          </Link>
          <Link href="/mine-quizer" className="transition hover:text-white">
            Mine quizer
          </Link>
        </nav>
      </header>

      <section className="my-auto py-12">
        <p className="mb-3 inline-flex rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
          AI-produsert stue- og pubquiz i sanntid
        </p>
        <h1 className="max-w-3xl text-4xl font-black tracking-tight text-white sm:text-5xl">
          Direktesendt TV-show i stua. Mobilen som svarkontroller.
        </h1>
        <p className="mt-4 max-w-2xl text-base text-slate-300 sm:text-lg">
          Produser en helaftens quiz fra tema, tekst, nettsider eller PDF på
          sekunder – med Bløffmaker, Nærmest vinner, AI-dommer, live-kommentator
          og egen mobil-fjernkontroll for verten.
        </p>

        <div className="mt-9 flex flex-col gap-6">
          <JoinRoomForm />

          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/ny"
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-5 py-3 text-sm font-bold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              Åpne Quizstudio ✨
            </Link>
            <Link
              href="/mine-quizer"
              className="text-sm font-medium text-slate-400 transition hover:text-slate-200"
            >
              Åpne mine lagrede quizer →
            </Link>
          </div>
        </div>

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SHOW_HIGHLIGHTS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
            >
              <p className="text-2xl">{item.emoji}</p>
              <h2 className="mt-2 text-sm font-bold text-white">
                {item.title}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t border-slate-800 pt-6 text-xs text-slate-500">
        Quizrom v2 · Next.js + Supabase + Gemini 4 & 3.8 TTS
      </footer>
    </main>
  );
}

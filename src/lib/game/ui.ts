import type { HostPersona, QuestionType, SoundCue } from "@/types/quizrom";

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

export const OPTION_STYLES = [
  {
    letter: "A",
    badge: "bg-rose-500 text-white",
    card: "border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25",
    button:
      "border-rose-400/50 bg-rose-600/90 hover:bg-rose-500 active:scale-[0.98] text-white",
    bar: "bg-rose-500",
  },
  {
    letter: "B",
    badge: "bg-sky-500 text-white",
    card: "border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25",
    button:
      "border-sky-400/50 bg-sky-600/90 hover:bg-sky-500 active:scale-[0.98] text-white",
    bar: "bg-sky-500",
  },
  {
    letter: "C",
    badge: "bg-amber-400 text-slate-950",
    card: "border-amber-400/40 bg-amber-400/15 hover:bg-amber-400/25",
    button:
      "border-amber-300/60 bg-amber-400 hover:bg-amber-300 active:scale-[0.98] text-slate-950",
    bar: "bg-amber-400",
  },
  {
    letter: "D",
    badge: "bg-emerald-500 text-slate-950",
    card: "border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25",
    button:
      "border-emerald-400/50 bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-slate-950",
    bar: "bg-emerald-500",
  },
] as const;

export const PLAYER_AVATARS = [
  "🎯",
  "🦊",
  "🐻",
  "🦉",
  "🐙",
  "🚀",
  "🎸",
  "⚡",
  "🍕",
  "🏆",
  "🧠",
  "🔥",
  "🌟",
  "🎲",
  "🐧",
  "🦄",
] as const;

export const QUESTION_TYPE_META: Record<
  QuestionType,
  {
    label: string;
    shortLabel: string;
    emoji: string;
    description: string;
    badgeClass: string;
  }
> = {
  multiple_choice: {
    label: "Flervalg (A–D)",
    shortLabel: "Flervalg",
    emoji: "🔘",
    description: "Klassiske 4 svaralternativer med fargekoder og tidsbonus.",
    badgeClass: "border-sky-400/40 bg-sky-500/15 text-sky-300",
  },
  closest_number: {
    label: "Nærmest vinner",
    shortLabel: "Nærmest tall",
    emoji: "📏",
    description: "Gjett årstall, avstand eller antall med slider – nærmest tar stikk!",
    badgeClass: "border-amber-400/40 bg-amber-500/15 text-amber-300",
  },
  free_text: {
    label: "Fritekst + AI-dommer",
    shortLabel: "Fritekst",
    emoji: "✍️",
    description: "Skriv svaret selv – Gemini retter og godtar skrivefeil og synonymer.",
    badgeClass: "border-violet-400/40 bg-violet-500/15 text-violet-300",
  },
  bluff: {
    label: "Bløffmaker",
    shortLabel: "Bløffmaker",
    emoji: "🎭",
    description: "Skriv troverdige løgner på mobilen, og få bonus for alle du lurer!",
    badgeClass: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  },
};

export const HOST_PERSONA_META: Record<
  HostPersona,
  {
    label: string;
    emoji: string;
    description: string;
  }
> = {
  pubvert: {
    label: "Tørrvittig pubvert",
    emoji: "🍺",
    description: "Kvikk, passe slagferdig og klassisk pubquiz-stemning.",
  },
  gameshow: {
    label: "TV-programleder",
    emoji: "🎬",
    description: "Energisk, dramatisk og full av lørdagskveld-spenning.",
  },
  hyttevert: {
    label: "Koselig hyttevert",
    emoji: "🏔️",
    description: "Varm, lun og inkluderende stemning rundt peisen.",
  },
};

export const SOUND_CUE_META: Record<
  SoundCue,
  { label: string; emoji: string }
> = {
  drumroll: { label: "Trommevirvel", emoji: "🥁" },
  applause: { label: "Applaus", emoji: "👏" },
  buzzer: { label: "Buzzer", emoji: "🚨" },
  airhorn: { label: "Fanfare!", emoji: "🎺" },
};

export function formatPoints(points: number): string {
  return points.toLocaleString("nb-NO");
}

export function formatNumberWithUnit(value: number, unit?: string): string {
  const formatted = Number.isInteger(value)
    ? value.toLocaleString("nb-NO")
    : value.toLocaleString("nb-NO", { maximumFractionDigits: 2 });
  return unit ? `${formatted} ${unit}` : formatted;
}

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

export const OPTION_STYLES = [
  {
    letter: "A",
    badge: "bg-rose-500 text-white",
    card: "border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25",
    button: "border-rose-400/50 bg-rose-600/90 hover:bg-rose-500 active:scale-[0.98] text-white",
    bar: "bg-rose-500",
  },
  {
    letter: "B",
    badge: "bg-sky-500 text-white",
    card: "border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25",
    button: "border-sky-400/50 bg-sky-600/90 hover:bg-sky-500 active:scale-[0.98] text-white",
    bar: "bg-sky-500",
  },
  {
    letter: "C",
    badge: "bg-amber-400 text-slate-950",
    card: "border-amber-400/40 bg-amber-400/15 hover:bg-amber-400/25",
    button: "border-amber-300/60 bg-amber-400 hover:bg-amber-300 active:scale-[0.98] text-slate-950",
    bar: "bg-amber-400",
  },
  {
    letter: "D",
    badge: "bg-emerald-500 text-slate-950",
    card: "border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25",
    button: "border-emerald-400/50 bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-slate-950",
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

export function formatPoints(points: number): string {
  return points.toLocaleString("nb-NO");
}

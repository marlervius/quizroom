"use client";

const CONFETTI_PIECES = Array.from({ length: 36 }, (_, i) => ({
  id: i,
  left: `${(i * 29 + 7) % 98}%`,
  delay: `${(i % 9) * 0.22}s`,
  duration: `${2.8 + (i % 5) * 0.55}s`,
  color: [
    "bg-amber-400",
    "bg-emerald-400",
    "bg-sky-400",
    "bg-rose-400",
    "bg-violet-400",
    "bg-yellow-300",
  ][i % 6],
  size: i % 3 === 0 ? "h-3 w-2" : "h-2.5 w-2.5",
}));

export function ConfettiBurst() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden"
    >
      {CONFETTI_PIECES.map((p) => (
        <span
          key={p.id}
          className={`absolute -top-4 rounded-xs opacity-85 animate-confetti ${p.color} ${p.size}`}
          style={{
            left: p.left,
            animationDelay: p.delay,
            animationDuration: p.duration,
          }}
        />
      ))}
    </div>
  );
}

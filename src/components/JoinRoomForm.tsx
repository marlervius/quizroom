"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function JoinRoomForm() {
  const router = useRouter();
  const [code, setCode] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (normalized.length !== 4) return;
    router.push(`/rom/${normalized}`);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
      <input
        type="text"
        inputMode="text"
        autoCapitalize="characters"
        autoComplete="off"
        maxLength={4}
        value={code}
        onChange={(event) =>
          setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
        }
        placeholder="Romkode (f.eks. K7M2)"
        aria-label="4-tegns romkode"
        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-center font-mono text-lg font-semibold tracking-[0.25em] text-slate-50 placeholder:tracking-normal placeholder:font-sans placeholder:font-normal placeholder:text-slate-500 focus:border-amber-400 focus:outline-none sm:w-56"
      />
      <button
        type="submit"
        disabled={code.length !== 4}
        className="rounded-xl bg-amber-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Bli med i rom
      </button>
    </form>
  );
}

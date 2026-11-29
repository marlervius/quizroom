"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

interface HostAuthCardProps {
  initialAuthError?: boolean;
}

export function HostAuthCard({ initialAuthError = false }: HostAuthCardProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialAuthError
      ? "Bekreftelseslenken var ugyldig eller utløpt. Prøv å logge inn på nytt."
      : null,
  );
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || password.length < 6) {
      setErrorMessage("Oppgi en gyldig e-post og et passord på minst 6 tegn.");
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createClient();

      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setErrorMessage(
            error.message === "Invalid login credentials"
              ? "Feil e-post eller passord."
              : error.message,
          );
          return;
        }
        router.refresh();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/confirm?next=/mine-quizer`,
          },
        });
        if (error) {
          setErrorMessage(error.message);
          return;
        }
        if (data.session) {
          router.refresh();
        } else {
          setInfoMessage(
            "Konto opprettet! Sjekk e-posten din for å bekrefte adressen før du logger inn.",
          );
          setMode("login");
        }
      }
    } catch {
      setErrorMessage("Noe gikk galt under innlogging. Prøv igjen.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="mx-auto mt-6 max-w-md rounded-3xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8">
      <div className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
          Valgfri vertskonto
        </p>
        <h2 className="mt-1 text-2xl font-bold text-white">
          {mode === "login" ? "Logg inn som vert" : "Opprett vertskonto"}
        </h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Spillere trenger aldri konto. Logg inn kun hvis du vil lagre og
          gjenbruke quizer på tvers av kvelder.
        </p>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-950 p-1">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setErrorMessage(null);
            setInfoMessage(null);
          }}
          className={`rounded-lg py-2 text-sm font-semibold transition ${
            mode === "login"
              ? "bg-amber-400 text-slate-950"
              : "text-slate-400 hover:text-white"
          }`}
        >
          Logg inn
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("signup");
            setErrorMessage(null);
            setInfoMessage(null);
          }}
          className={`rounded-lg py-2 text-sm font-semibold transition ${
            mode === "signup"
              ? "bg-amber-400 text-slate-950"
              : "text-slate-400 hover:text-white"
          }`}
        >
          Registrer deg
        </button>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {infoMessage ? (
        <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-200">
          {infoMessage}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="host-email"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            E-post
          </label>
          <input
            id="host-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="vert@eksempel.no"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="host-password"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            Passord
          </label>
          <input
            id="host-password"
            type="password"
            required
            minLength={6}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minst 6 tegn"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded-xl bg-amber-400 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-40"
        >
          {isSubmitting
            ? "Jobber …"
            : mode === "login"
              ? "Logg inn"
              : "Opprett konto"}
        </button>
      </form>
    </section>
  );
}

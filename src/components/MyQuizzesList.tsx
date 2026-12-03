"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HOST_PERSONA_META, QUESTION_TYPE_META } from "@/lib/game/ui";
import type { QuizSettings } from "@/types/quizrom";

export interface SavedQuizSummary {
  id: string;
  title: string;
  createdAt: string;
  questionCount: number;
  settings: QuizSettings;
}

interface MyQuizzesListProps {
  initialQuizzes: SavedQuizSummary[];
}

export function MyQuizzesList({ initialQuizzes }: MyQuizzesListProps) {
  const router = useRouter();
  const [quizzes, setQuizzes] = useState<SavedQuizSummary[]>(initialQuizzes);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleStartRoom(quizId: string) {
    setErrorMessage(null);
    setStartingId(quizId);

    try {
      const res = await fetch(`/api/quizzes/${quizId}/start-room`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        roomCode?: string;
        hostSecret?: string;
        error?: string;
      };

      if (!res.ok || !data.roomCode || !data.hostSecret) {
        setErrorMessage(data.error ?? "Kunne ikke starte nytt rom.");
        return;
      }

      try {
        localStorage.setItem(`quizrom:host:${data.roomCode}`, data.hostSecret);
      } catch {
        // Ignore storage errors
      }

      router.push(`/rom/${data.roomCode}/vert`);
    } catch {
      setErrorMessage("Nettverksfeil ved opprettelse av rom.");
    } finally {
      setStartingId(null);
    }
  }

  async function handleDeleteQuiz(quizId: string) {
    setErrorMessage(null);
    setDeletingId(quizId);

    try {
      const res = await fetch(`/api/quizzes/${quizId}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };

      if (!res.ok) {
        setErrorMessage(data.error ?? "Kunne ikke slette quizen.");
        return;
      }

      setQuizzes((prev) => prev.filter((q) => q.id !== quizId));
      setConfirmDeleteId(null);
    } catch {
      setErrorMessage("Nettverksfeil ved sletting av quiz.");
    } finally {
      setDeletingId(null);
    }
  }

  if (quizzes.length === 0) {
    return (
      <div className="mt-6 rounded-3xl border border-slate-800 bg-slate-900/60 p-8 text-center">
        <p className="text-lg font-semibold text-white">
          Du har ingen lagrede quizer ennå
        </p>
        <p className="mt-2 text-sm text-slate-400">
          Når du oppretter en quiz mens du er innlogget, lagres den automatisk
          her slik at du kan redigere og kjøre den igjen senere.
        </p>
        <Link
          href="/ny"
          className="mt-6 inline-block rounded-xl bg-amber-400 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-300"
        >
          Lag din første quiz →
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-4">
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      <ul className="grid gap-4">
        {quizzes.map((quiz) => {
          const isStarting = startingId === quiz.id;
          const isDeleting = deletingId === quiz.id;
          const isConfirmingDelete = confirmDeleteId === quiz.id;
          const persona = quiz.settings.hostPersona
            ? HOST_PERSONA_META[quiz.settings.hostPersona]
            : null;
          const formats = quiz.settings.questionTypes ?? [];

          return (
            <li
              key={quiz.id}
              className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 sm:flex-row sm:items-center"
            >
              <div className="space-y-2">
                <h2 className="text-lg font-bold text-white">{quiz.title}</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
                    {quiz.questionCount} spørsmål
                  </span>
                  {quiz.settings.difficulty ? (
                    <span className="rounded-md border border-slate-700 px-2 py-0.5 capitalize">
                      {quiz.settings.difficulty}
                    </span>
                  ) : null}
                  {persona ? (
                    <span className="rounded-md border border-slate-700 px-2 py-0.5">
                      {persona.emoji} {persona.label}
                    </span>
                  ) : null}
                  {formats.map((f) => (
                    <span
                      key={f}
                      className="rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300"
                    >
                      {QUESTION_TYPE_META[f]?.emoji}{" "}
                      {QUESTION_TYPE_META[f]?.shortLabel}
                    </span>
                  ))}
                  <span>
                    · Opprettet{" "}
                    {new Date(quiz.createdAt).toLocaleDateString("nb-NO")}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isConfirmingDelete ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleDeleteQuiz(quiz.id)}
                      disabled={isDeleting}
                      className="rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-400 disabled:opacity-40"
                    >
                      {isDeleting ? "Sletter …" : "Ja, slett"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      disabled={isDeleting}
                      className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 transition hover:text-white"
                    >
                      Avbryt
                    </button>
                  </>
                ) : (
                  <>
                    <Link
                      href={`/ny?edit=${quiz.id}`}
                      className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-amber-400 hover:text-amber-300"
                    >
                      Rediger
                    </Link>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(quiz.id)}
                      disabled={isStarting}
                      className="rounded-xl border border-rose-500/30 px-3.5 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15 disabled:opacity-40"
                    >
                      Slett
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => handleStartRoom(quiz.id)}
                  disabled={isStarting || isDeleting}
                  className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-40"
                >
                  {isStarting ? "Starter rom …" : "Start nytt rom →"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

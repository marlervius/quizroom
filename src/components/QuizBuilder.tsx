"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { DraftQuestion } from "@/lib/ai/quiz-generator";
import type {
  QuestionOptions,
  QuizDifficulty,
  QuizTone,
} from "@/types/quizrom";

const OPTION_LABELS = ["A", "B", "C", "D"] as const;

const THEME_SUGGESTIONS = [
  "Norsk 90-tallspop",
  "Geografi og hovedsteder",
  "Film og TV-serier",
  "Sport og OL",
  "Mat og drikke",
  "Allmennkunnskap",
];

const QUESTION_COUNTS = [5, 8, 10, 12, 15];
const TIME_LIMITS = [15, 20, 30, 45];

const DIFFICULTY_OPTIONS: { value: QuizDifficulty; label: string }[] = [
  { value: "lett", label: "Lett" },
  { value: "middels", label: "Middels" },
  { value: "vanskelig", label: "Vanskelig" },
];

const TONE_OPTIONS: { value: QuizTone; label: string }[] = [
  { value: "pubquiz", label: "Pubquiz" },
  { value: "folkelig", label: "Folkelig" },
  { value: "leken", label: "Leken" },
  { value: "nerdete", label: "Nerdete" },
];

function createEmptyQuestion(defaultTimeLimitSec: number): DraftQuestion {
  return {
    id: crypto.randomUUID(),
    prompt: "",
    options: ["", "", "", ""],
    correctIndex: 0,
    funFact: "",
    timeLimitSec: defaultTimeLimitSec,
  };
}

function parseKeywordList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
}

export function QuizBuilder() {
  const router = useRouter();

  // Generator inputs
  const [theme, setTheme] = useState("");
  const [keywordsInput, setKeywordsInput] = useState("");
  const [questionCount, setQuestionCount] = useState(8);
  const [difficulty, setDifficulty] = useState<QuizDifficulty>("middels");
  const [tone, setTone] = useState<QuizTone>("pubquiz");
  const [timeBonus, setTimeBonus] = useState(true);
  const [defaultTimeLimitSec, setDefaultTimeLimitSec] = useState(20);

  // Draft quiz state
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);

  // Async & feedback state
  const [isGenerating, setIsGenerating] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedTheme = theme.trim();
    if (trimmedTheme.length < 2) {
      setErrorMessage("Skriv inn et tema (minst 2 tegn) før du genererer.");
      return;
    }

    setIsGenerating(true);
    try {
      const response = await fetch("/api/quizzes/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: trimmedTheme,
          keywords: parseKeywordList(keywordsInput),
          difficulty,
          tone,
          questionCount,
          defaultTimeLimitSec,
        }),
      });

      const data = (await response.json()) as {
        title?: string;
        questions?: DraftQuestion[];
        error?: string;
      };

      if (!response.ok || !data.questions) {
        setErrorMessage(data.error ?? "Kunne ikke generere quiz med AI.");
        return;
      }

      setTitle(data.title ?? trimmedTheme);
      setQuestions(data.questions);
    } catch {
      setErrorMessage("Nettverksfeil under AI-generering. Prøv igjen.");
    } finally {
      setIsGenerating(false);
    }
  }

  function handleStartBlank() {
    setErrorMessage(null);
    setTitle(theme.trim() || "Ny pubquiz");
    setQuestions([
      createEmptyQuestion(defaultTimeLimitSec),
      createEmptyQuestion(defaultTimeLimitSec),
      createEmptyQuestion(defaultTimeLimitSec),
    ]);
  }

  function updateQuestion(
    id: string,
    updater: (question: DraftQuestion) => DraftQuestion,
  ) {
    setQuestions((prev) =>
      prev.map((q) => (q.id === id ? updater(q) : q)),
    );
  }

  function updateOption(id: string, optionIndex: number, value: string) {
    updateQuestion(id, (q) => {
      const nextOptions = [...q.options] as QuestionOptions;
      nextOptions[optionIndex] = value;
      return { ...q, options: nextOptions };
    });
  }

  function moveQuestion(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  function removeQuestion(id: string) {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  }

  function addQuestion() {
    setQuestions((prev) => [...prev, createEmptyQuestion(defaultTimeLimitSec)]);
  }

  async function handleRegenerateQuestion(question: DraftQuestion) {
    setErrorMessage(null);
    const activeTheme = theme.trim() || title.trim();
    if (activeTheme.length < 2) {
      setErrorMessage(
        "Fyll inn et tema eller en quiztittel før du regenererer et spørsmål.",
      );
      return;
    }

    setRegeneratingId(question.id);
    try {
      const response = await fetch("/api/quizzes/regenerate-question", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: activeTheme,
          keywords: parseKeywordList(keywordsInput),
          difficulty,
          tone,
          defaultTimeLimitSec: question.timeLimitSec,
          existingPrompts: questions
            .map((q) => q.prompt.trim())
            .filter(Boolean),
        }),
      });

      const data = (await response.json()) as {
        question?: DraftQuestion;
        error?: string;
      };

      if (!response.ok || !data.question) {
        setErrorMessage(data.error ?? "Kunne ikke regenerere spørsmålet.");
        return;
      }

      const replacement = data.question;
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === question.id
            ? { ...replacement, timeLimitSec: q.timeLimitSec }
            : q,
        ),
      );
    } catch {
      setErrorMessage("Nettverksfeil under regenerering av spørsmål.");
    } finally {
      setRegeneratingId(null);
    }
  }

  function getValidationIssue(): string | null {
    if (!title.trim()) return "Gi quizen en tittel før du starter.";
    if (questions.length === 0) return "Legg til minst ett spørsmål.";

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.prompt.trim()) {
        return `Spørsmål ${i + 1} mangler spørsmålstekst.`;
      }
      if (q.options.some((opt) => !opt.trim())) {
        return `Fyll ut alle 4 svaralternativer på spørsmål ${i + 1}.`;
      }
    }
    return null;
  }

  async function handleLaunchRoom() {
    setErrorMessage(null);
    const issue = getValidationIssue();
    if (issue) {
      setErrorMessage(issue);
      return;
    }

    setIsLaunching(true);
    try {
      const response = await fetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          settings: {
            theme: theme.trim(),
            keywords: parseKeywordList(keywordsInput),
            difficulty,
            tone,
            timeBonus,
            defaultTimeLimitSec,
          },
          questions: questions.map((q) => ({
            prompt: q.prompt.trim(),
            options: q.options.map((o) => o.trim()),
            correctIndex: q.correctIndex,
            funFact: q.funFact.trim(),
            timeLimitSec: q.timeLimitSec,
          })),
          createRoom: true,
        }),
      });

      const data = (await response.json()) as {
        roomCode?: string;
        hostSecret?: string;
        error?: string;
      };

      if (!response.ok || !data.roomCode || !data.hostSecret) {
        setErrorMessage(data.error ?? "Kunne ikke starte quizrommet.");
        return;
      }

      try {
        localStorage.setItem(
          `quizrom:host:${data.roomCode}`,
          data.hostSecret,
        );
      } catch {
        // Ignore storage errors in restricted browsing contexts
      }

      router.push(`/rom/${data.roomCode}/vert`);
    } catch {
      setErrorMessage("Nettverksfeil ved lagring av quiz. Prøv igjen.");
    } finally {
      setIsLaunching(false);
    }
  }

  const completedCount = questions.filter(
    (q) => q.prompt.trim() && q.options.every((opt) => opt.trim()),
  ).length;

  return (
    <div className="space-y-8">
      {/* AI-generator */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-white">1. Lag utkast med AI</h2>
          <p className="mt-1 text-sm text-slate-400">
            Velg tema, vanskelighetsgrad og tone – så lager Gemini et komplett
            quizutkast du kan finpusse før dere starter.
          </p>
        </div>

        <form onSubmit={handleGenerate} className="space-y-6">
          <div>
            <label
              htmlFor="quiz-theme"
              className="mb-2 block text-sm font-medium text-slate-200"
            >
              Tema
            </label>
            <input
              id="quiz-theme"
              type="text"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              placeholder="F.eks. Norsk 90-tallspop, romfart, eller Harry Potter"
              maxLength={140}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <div className="mt-2.5 flex flex-wrap gap-2">
              {THEME_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setTheme(suggestion)}
                  className="rounded-full border border-slate-700/80 bg-slate-950/70 px-3 py-1 text-xs text-slate-300 transition hover:border-amber-400/60 hover:text-amber-300"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="quiz-keywords"
              className="mb-2 block text-sm font-medium text-slate-200"
            >
              Stikkord{" "}
              <span className="font-normal text-slate-500">(valgfritt)</span>
            </label>
            <input
              id="quiz-keywords"
              type="text"
              value={keywordsInput}
              onChange={(e) => setKeywordsInput(e.target.value)}
              placeholder="Kommaseparert, f.eks. Oslo, fotball, Eurovision"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <span className="mb-2 block text-sm font-medium text-slate-200">
                Antall spørsmål
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {QUESTION_COUNTS.map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setQuestionCount(count)}
                    className={`rounded-lg border py-2 text-sm font-semibold transition ${
                      questionCount === count
                        ? "border-amber-400 bg-amber-400/15 text-amber-300"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {count}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-sm font-medium text-slate-200">
                Vanskelighetsgrad
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {DIFFICULTY_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setDifficulty(item.value)}
                    className={`rounded-lg border py-2 text-sm font-medium transition ${
                      difficulty === item.value
                        ? "border-amber-400 bg-amber-400/15 text-amber-300"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-sm font-medium text-slate-200">
                Tone
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {TONE_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setTone(item.value)}
                    className={`rounded-lg border py-2 text-xs font-medium transition ${
                      tone === item.value
                        ? "border-amber-400 bg-amber-400/15 text-amber-300"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-sm font-medium text-slate-200">
                Standard tid (sek)
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {TIME_LIMITS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDefaultTimeLimitSec(sec)}
                    className={`rounded-lg border py-2 text-sm font-semibold transition ${
                      defaultTimeLimitSec === sec
                        ? "border-amber-400 bg-amber-400/15 text-amber-300"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-5">
            <label className="inline-flex cursor-pointer items-center gap-3 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={timeBonus}
                onChange={(e) => setTimeBonus(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400"
              />
              <span>
                Tidsbonus på{" "}
                <span className="text-slate-400">
                  (raskere riktig svar gir ekstra poeng)
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleStartBlank}
                disabled={isGenerating}
                className="rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-900 disabled:opacity-40"
              >
                Start fra blankt utkast
              </button>
              <button
                type="submit"
                disabled={isGenerating || theme.trim().length < 2}
                className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isGenerating ? "Genererer quiz …" : "Generer quiz med AI"}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* Feilmelding */}
      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Redigeringsvisning */}
      {questions.length > 0 ? (
        <section className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
            <div className="min-w-64 flex-1">
              <label
                htmlFor="quiz-title"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-amber-400"
              >
                2. Rediger quizen før start
              </label>
              <input
                id="quiz-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Quiztittel"
                maxLength={140}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-lg font-bold text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-400">
                {completedCount}/{questions.length} klare
              </span>
              <button
                type="button"
                onClick={handleLaunchRoom}
                disabled={isLaunching || isGenerating}
                className="rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isLaunching ? "Oppretter rom …" : "Lagre og start quizrom →"}
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {questions.map((question, index) => {
              const isRegenerating = regeneratingId === question.id;

              return (
                <article
                  key={question.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/15 font-mono text-xs font-bold text-amber-300">
                        {index + 1}
                      </span>
                      <span className="text-xs font-medium text-slate-400">
                        Spørsmål {index + 1} av {questions.length}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-slate-400">
                        <span>Tid:</span>
                        <select
                          aria-label={`Tidsgrense for spørsmål ${index + 1}`}
                          value={question.timeLimitSec}
                          onChange={(e) =>
                            updateQuestion(question.id, (q) => ({
                              ...q,
                              timeLimitSec: Number(e.target.value),
                            }))
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-amber-400 focus:outline-none"
                        >
                          {[10, 15, 20, 30, 45, 60].map((sec) => (
                            <option key={sec} value={sec}>
                              {sec}s
                            </option>
                          ))}
                        </select>
                      </label>

                      <button
                        type="button"
                        onClick={() => moveQuestion(index, -1)}
                        disabled={index === 0}
                        aria-label={`Flytt spørsmål ${index + 1} opp`}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveQuestion(index, 1)}
                        disabled={index === questions.length - 1}
                        aria-label={`Flytt spørsmål ${index + 1} ned`}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRegenerateQuestion(question)}
                        disabled={isRegenerating || regeneratingId !== null}
                        className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-400/20 disabled:opacity-40"
                      >
                        {isRegenerating ? "Regenererer …" : "Regenerer"}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeQuestion(question.id)}
                        disabled={questions.length <= 1}
                        className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-xs text-rose-300 transition hover:bg-rose-500/15 disabled:opacity-30"
                      >
                        Slett
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <textarea
                      rows={2}
                      value={question.prompt}
                      onChange={(e) =>
                        updateQuestion(question.id, (q) => ({
                          ...q,
                          prompt: e.target.value,
                        }))
                      }
                      placeholder="Skriv spørsmålet her …"
                      className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />

                    <div className="grid gap-3 sm:grid-cols-2">
                      {OPTION_LABELS.map((label, optionIndex) => {
                        const isCorrect = question.correctIndex === optionIndex;
                        return (
                          <div
                            key={label}
                            className={`flex items-center gap-2 rounded-xl border p-2 transition ${
                              isCorrect
                                ? "border-emerald-400/70 bg-emerald-950/30"
                                : "border-slate-800 bg-slate-950/80"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                updateQuestion(question.id, (q) => ({
                                  ...q,
                                  correctIndex: optionIndex,
                                }))
                              }
                              aria-label={`Marker alternativ ${label} som riktig`}
                              title="Marker som riktig svar"
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold transition ${
                                isCorrect
                                  ? "bg-emerald-400 text-slate-950"
                                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                              }`}
                            >
                              {label}
                            </button>
                            <input
                              type="text"
                              value={question.options[optionIndex]}
                              onChange={(e) =>
                                updateOption(
                                  question.id,
                                  optionIndex,
                                  e.target.value,
                                )
                              }
                              placeholder={`Alternativ ${label}`}
                              className="w-full bg-transparent px-1 py-1 text-sm text-white placeholder:text-slate-500 focus:outline-none"
                            />
                            {isCorrect ? (
                              <span className="shrink-0 pr-1.5 text-[11px] font-semibold text-emerald-300">
                                Fasit
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    <div>
                      <input
                        type="text"
                        value={question.funFact}
                        onChange={(e) =>
                          updateQuestion(question.id, (q) => ({
                            ...q,
                            funFact: e.target.value,
                          }))
                        }
                        placeholder="Valgfri «fun fact» eller kort forklaring som vises ved fasit …"
                        className="w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-6">
            <button
              type="button"
              onClick={addQuestion}
              className="rounded-xl border border-dashed border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-amber-400/70 hover:text-amber-300"
            >
              + Legg til spørsmål
            </button>

            <button
              type="button"
              onClick={handleLaunchRoom}
              disabled={isLaunching || isGenerating}
              className="rounded-xl bg-emerald-400 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isLaunching ? "Oppretter rom …" : "Lagre og start quizrom →"}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

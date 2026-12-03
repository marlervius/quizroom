"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HOST_PERSONA_META, QUESTION_TYPE_META } from "@/lib/game/ui";
import type {
  BluffConfig,
  ClosestNumberConfig,
  DraftQuestion,
  FreeTextConfig,
  HostPersona,
  QuestionConfig,
  QuestionOptions,
  QuestionType,
  QuizDifficulty,
  QuizSettings,
  QuizTone,
} from "@/types/quizrom";

const OPTION_LABELS = ["A", "B", "C", "D"] as const;

const ALL_QUESTION_TYPES: QuestionType[] = [
  "multiple_choice",
  "closest_number",
  "free_text",
  "bluff",
];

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

type SourceMode = "theme" | "text" | "url" | "file";

interface UploadedSourceFile {
  base64: string;
  mimeType: string;
  fileName: string;
  sizeKb: number;
}

interface QuizBuilderProps {
  isLoggedIn?: boolean;
  userEmail?: string | null;
  editQuizId?: string | null;
}

function defaultConfigForType(type: QuestionType): QuestionConfig {
  if (type === "closest_number") {
    return {
      target: 2000,
      min: 1950,
      max: 2026,
      step: 1,
      unit: "",
      exactTolerance: 0,
    } satisfies ClosestNumberConfig;
  }
  if (type === "free_text") {
    return {
      acceptedAnswers: [""],
      hint: "",
    } satisfies FreeTextConfig;
  }
  if (type === "bluff") {
    return {
      realAnswer: "",
      placeholder: "Skriv en troverdig løgn …",
    } satisfies BluffConfig;
  }
  return {};
}

function createEmptyQuestion(
  defaultTimeLimitSec: number,
  questionType: QuestionType = "multiple_choice",
): DraftQuestion {
  return {
    id: crypto.randomUUID(),
    questionType,
    prompt: "",
    options: ["", "", "", ""],
    correctIndex: 0,
    config: defaultConfigForType(questionType),
    funFact: "",
    timeLimitSec:
      questionType === "bluff"
        ? Math.max(defaultTimeLimitSec, 35)
        : defaultTimeLimitSec,
  };
}

function parseKeywordList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
}

export function QuizBuilder({
  isLoggedIn = false,
  userEmail = null,
  editQuizId = null,
}: QuizBuilderProps) {
  const router = useRouter();

  // Source mode ("Lag fra hva som helst")
  const [sourceMode, setSourceMode] = useState<SourceMode>("theme");
  const [theme, setTheme] = useState("");
  const [keywordsInput, setKeywordsInput] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceFile, setSourceFile] = useState<UploadedSourceFile | null>(null);
  const [useSearchGrounding, setUseSearchGrounding] = useState(false);

  // Format & show settings
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>([
    "multiple_choice",
    "closest_number",
    "free_text",
    "bluff",
  ]);
  const [questionCount, setQuestionCount] = useState(8);
  const [difficulty, setDifficulty] = useState<QuizDifficulty>("middels");
  const [tone, setTone] = useState<QuizTone>("pubquiz");
  const [timeBonus, setTimeBonus] = useState(true);
  const [defaultTimeLimitSec, setDefaultTimeLimitSec] = useState(20);
  const [hostPersona, setHostPersona] = useState<HostPersona>("pubvert");
  const [aiCommentary, setAiCommentary] = useState(true);

  // Draft quiz state
  const [editingId, setEditingId] = useState<string | null>(editQuizId);
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [newQuestionType, setNewQuestionType] =
    useState<QuestionType>("multiple_choice");

  // Async & feedback state
  const [isLoadingEdit, setIsLoadingEdit] = useState(Boolean(editQuizId));
  const [isGenerating, setIsGenerating] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Load existing quiz when ?edit=<id> is provided
  useEffect(() => {
    if (!editQuizId) return;
    let cancelled = false;

    const loadQuiz = async () => {
      setIsLoadingEdit(true);
      setErrorMessage(null);
      try {
        const res = await fetch(`/api/quizzes/${editQuizId}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as {
          id?: string;
          title?: string;
          settings?: QuizSettings;
          questions?: DraftQuestion[];
          error?: string;
        };

        if (cancelled) return;
        if (!res.ok || !data.questions) {
          setErrorMessage(data.error ?? "Kunne ikke laste quizen for redigering.");
          setEditingId(null);
          return;
        }

        setEditingId(data.id ?? editQuizId);
        setTitle(data.title ?? "");
        setQuestions(data.questions);

        const s = data.settings ?? {};
        if (s.theme) setTheme(s.theme);
        if (Array.isArray(s.keywords)) setKeywordsInput(s.keywords.join(", "));
        if (s.difficulty) setDifficulty(s.difficulty);
        if (s.tone) setTone(s.tone);
        if (typeof s.timeBonus === "boolean") setTimeBonus(s.timeBonus);
        if (typeof s.defaultTimeLimitSec === "number") {
          setDefaultTimeLimitSec(s.defaultTimeLimitSec);
        }
        if (s.hostPersona) setHostPersona(s.hostPersona);
        if (typeof s.aiCommentary === "boolean") setAiCommentary(s.aiCommentary);
        if (Array.isArray(s.questionTypes) && s.questionTypes.length > 0) {
          setSelectedTypes(s.questionTypes);
        }
      } catch {
        if (!cancelled) {
          setErrorMessage("Nettverksfeil ved lasting av lagret quiz.");
        }
      } finally {
        if (!cancelled) setIsLoadingEdit(false);
      }
    };

    void loadQuiz();
    return () => {
      cancelled = true;
    };
  }, [editQuizId]);

  function toggleQuestionType(type: QuestionType) {
    setSelectedTypes((prev) => {
      if (prev.includes(type)) {
        if (prev.length === 1) return prev; // Keep at least one selected
        return prev.filter((t) => t !== type);
      }
      return [...prev, type];
    });
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    const file = event.target.files?.[0];
    if (!file) {
      setSourceFile(null);
      return;
    }

    if (file.size > 6 * 1024 * 1024) {
      setErrorMessage("Filen er for stor (maks 6 MB).");
      event.target.value = "";
      return;
    }

    const mimeType = file.type || "text/plain";
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      setSourceFile({
        base64,
        mimeType,
        fileName: file.name,
        sizeKb: Math.max(1, Math.round(file.size / 1024)),
      });
    };
    reader.onerror = () => {
      setErrorMessage("Kunne ikke lese filen.");
    };
    reader.readAsDataURL(file);
  }

  const hasValidSourceInput =
    theme.trim().length >= 2 ||
    (sourceMode === "text" && sourceText.trim().length >= 20) ||
    (sourceMode === "url" && sourceUrl.trim().startsWith("http")) ||
    (sourceMode === "file" && Boolean(sourceFile));

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (!hasValidSourceInput) {
      setErrorMessage(
        "Fyll inn et tema, lim inn tekst, legg inn en nettside-URL eller last opp en fil.",
      );
      return;
    }

    if (
      questions.length > 0 &&
      !window.confirm(
        "Vil du erstatte de eksisterende spørsmålene med et nytt AI-utkast?",
      )
    ) {
      return;
    }

    setIsGenerating(true);
    try {
      const response = await fetch("/api/quizzes/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: theme.trim(),
          keywords: parseKeywordList(keywordsInput),
          difficulty,
          tone,
          questionCount,
          defaultTimeLimitSec,
          questionTypes: selectedTypes,
          sourceText: sourceMode === "text" ? sourceText.trim() : undefined,
          sourceUrl: sourceMode === "url" ? sourceUrl.trim() : undefined,
          sourceFile:
            sourceMode === "file" && sourceFile
              ? {
                  base64: sourceFile.base64,
                  mimeType: sourceFile.mimeType,
                  fileName: sourceFile.fileName,
                }
              : undefined,
          useSearchGrounding,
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

      setTitle(data.title ?? (theme.trim() || "Ny Quizrom-quiz"));
      setQuestions(data.questions);
    } catch {
      setErrorMessage("Nettverksfeil under AI-generering. Prøv igjen.");
    } finally {
      setIsGenerating(false);
    }
  }

  function handleStartBlank() {
    setErrorMessage(null);
    setInfoMessage(null);
    setTitle(theme.trim() || "Ny pubquiz");
    setQuestions([
      createEmptyQuestion(defaultTimeLimitSec, "multiple_choice"),
      createEmptyQuestion(defaultTimeLimitSec, "closest_number"),
      createEmptyQuestion(defaultTimeLimitSec, "bluff"),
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

  function changeQuestionType(id: string, nextType: QuestionType) {
    updateQuestion(id, (q) => ({
      ...q,
      questionType: nextType,
      config: defaultConfigForType(nextType),
      timeLimitSec:
        nextType === "bluff" ? Math.max(q.timeLimitSec, 35) : q.timeLimitSec,
    }));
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

  function addQuestion(type: QuestionType = newQuestionType) {
    setQuestions((prev) => [
      ...prev,
      createEmptyQuestion(defaultTimeLimitSec, type),
    ]);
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
          questionType: question.questionType,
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

  function isQuestionComplete(q: DraftQuestion): boolean {
    if (!q.prompt.trim()) return false;
    if (q.questionType === "multiple_choice") {
      return q.options.every((opt) => opt.trim().length > 0);
    }
    if (q.questionType === "closest_number") {
      const cfg = q.config as ClosestNumberConfig;
      return (
        Number.isFinite(cfg.target) &&
        Number.isFinite(cfg.min) &&
        Number.isFinite(cfg.max) &&
        cfg.max > cfg.min &&
        cfg.target >= cfg.min &&
        cfg.target <= cfg.max
      );
    }
    if (q.questionType === "free_text") {
      const cfg = q.config as FreeTextConfig;
      return (
        Array.isArray(cfg.acceptedAnswers) &&
        cfg.acceptedAnswers.some((a) => a.trim().length > 0)
      );
    }
    const cfg = q.config as BluffConfig;
    return Boolean(cfg.realAnswer?.trim());
  }

  function getValidationIssue(): string | null {
    if (!title.trim()) return "Gi quizen en tittel før du lagrer eller starter.";
    if (questions.length === 0) return "Legg til minst ett spørsmål.";

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.prompt.trim()) {
        return `Spørsmål ${i + 1} mangler spørsmålstekst.`;
      }
      if (q.questionType === "multiple_choice") {
        if (q.options.some((opt) => !opt.trim())) {
          return `Fyll ut alle 4 svaralternativer på spørsmål ${i + 1}.`;
        }
      } else if (q.questionType === "closest_number") {
        const cfg = q.config as ClosestNumberConfig;
        if (cfg.max <= cfg.min || cfg.target < cfg.min || cfg.target > cfg.max) {
          return `Sjekk min, maks og fasit-tall på spørsmål ${i + 1}.`;
        }
      } else if (q.questionType === "free_text") {
        const cfg = q.config as FreeTextConfig;
        if (!cfg.acceptedAnswers?.some((a) => a.trim())) {
          return `Legg inn minst ett fasitsvar på fritekst-spørsmål ${i + 1}.`;
        }
      } else if (q.questionType === "bluff") {
        const cfg = q.config as BluffConfig;
        if (!cfg.realAnswer?.trim()) {
          return `Legg inn det ekte svaret på Bløffmaker-spørsmål ${i + 1}.`;
        }
      }
    }
    return null;
  }

  function buildSavePayload(createRoom: boolean) {
    return {
      title: title.trim(),
      settings: {
        theme: theme.trim(),
        keywords: parseKeywordList(keywordsInput),
        difficulty,
        tone,
        timeBonus,
        defaultTimeLimitSec,
        hostPersona,
        aiCommentary,
        questionTypes: Array.from(new Set(questions.map((q) => q.questionType))),
        useSearchGrounding,
      },
      questions: questions.map((q) => ({
        questionType: q.questionType,
        prompt: q.prompt.trim(),
        options:
          q.questionType === "multiple_choice"
            ? q.options.map((o) => o.trim())
            : null,
        correctIndex: q.questionType === "multiple_choice" ? q.correctIndex : null,
        config:
          q.questionType === "free_text"
            ? {
                acceptedAnswers: ((q.config as FreeTextConfig).acceptedAnswers ?? [])
                  .map((a) => a.trim())
                  .filter(Boolean),
                hint: (q.config as FreeTextConfig).hint?.trim() || null,
              }
            : q.questionType === "bluff"
              ? {
                  realAnswer: (q.config as BluffConfig).realAnswer?.trim() ?? "",
                  placeholder:
                    (q.config as BluffConfig).placeholder?.trim() ||
                    "Skriv en troverdig løgn …",
                }
              : q.questionType === "closest_number"
                ? q.config
                : {},
        funFact: q.funFact.trim(),
        timeLimitSec: q.timeLimitSec,
      })),
      createRoom,
    };
  }

  async function handleSaveOrLaunch(createRoom: boolean) {
    setErrorMessage(null);
    setInfoMessage(null);
    const issue = getValidationIssue();
    if (issue) {
      setErrorMessage(issue);
      return;
    }

    if (createRoom) {
      setIsLaunching(true);
    } else {
      setIsSavingDraft(true);
    }

    try {
      const endpoint = editingId ? `/api/quizzes/${editingId}` : "/api/quizzes";
      const method = editingId ? "PUT" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSavePayload(createRoom)),
      });

      const data = (await response.json()) as {
        quizId?: string;
        roomCode?: string;
        hostSecret?: string;
        error?: string;
      };

      if (!response.ok) {
        setErrorMessage(data.error ?? "Kunne ikke lagre quizen.");
        return;
      }

      if (!createRoom) {
        if (data.quizId) setEditingId(data.quizId);
        setInfoMessage("Quizen er lagret i «Mine quizer»!");
        return;
      }

      if (!data.roomCode || !data.hostSecret) {
        setErrorMessage("Kunne ikke starte quizrommet.");
        return;
      }

      try {
        localStorage.setItem(
          `quizrom:host:${data.roomCode}`,
          data.hostSecret,
        );
      } catch {
        // Ignore storage errors
      }

      router.push(`/rom/${data.roomCode}/vert`);
    } catch {
      setErrorMessage("Nettverksfeil ved lagring av quiz. Prøv igjen.");
    } finally {
      setIsLaunching(false);
      setIsSavingDraft(false);
    }
  }

  if (isLoadingEdit) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-sm text-slate-300">
        Laster lagret quiz for redigering …
      </div>
    );
  }

  const completedCount = questions.filter(isQuestionComplete).length;

  return (
    <div className="space-y-8">
      {/* Host account status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/50 px-5 py-3 text-xs">
        {isLoggedIn ? (
          <p className="text-slate-300">
            <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-400" />
            Innlogget som{" "}
            <span className="font-semibold text-white">{userEmail}</span> ·
            Quizen lagres automatisk i{" "}
            <Link href="/mine-quizer" className="text-amber-300 underline">
              Mine quizer
            </Link>
            {editingId ? " (redigerer lagret quiz)" : ""}.
          </p>
        ) : (
          <p className="text-slate-400">
            Gjestemodus · Du kan starte rom med én gang, eller{" "}
            <Link href="/mine-quizer" className="text-amber-300 underline">
              logge inn som vert
            </Link>{" "}
            for å lagre og gjenbruke quizer.
          </p>
        )}
      </div>

      {/* 1. AI-produsent / Lag fra hva som helst */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 sm:p-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white">
              1. Lag utkast fra hva som helst
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Velg kilde, rundeformater og AI-programleder — Gemini bygger et
              komplett TV-show-utkast du kan finpusse før start.
            </p>
          </div>
        </div>

        {/* Source mode tabs */}
        <div className="mb-6 grid grid-cols-2 gap-2 rounded-xl bg-slate-950 p-1.5 sm:grid-cols-4">
          {(
            [
              { id: "theme", label: "💡 Tema" },
              { id: "text", label: "📝 Tekst & notater" },
              { id: "url", label: "🌐 Nettside-URL" },
              { id: "file", label: "📎 PDF / Bilde" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceMode(tab.id)}
              className={`rounded-lg py-2 text-xs font-semibold transition sm:text-sm ${
                sourceMode === tab.id
                  ? "bg-amber-400 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleGenerate} className="space-y-6">
          {/* Theme / Focus input */}
          <div>
            <label
              htmlFor="quiz-theme"
              className="mb-2 block text-sm font-medium text-slate-200"
            >
              {sourceMode === "theme"
                ? "Tema"
                : "Fokus / tittel-inspirasjon (valgfritt)"}
            </label>
            <input
              id="quiz-theme"
              type="text"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              placeholder={
                sourceMode === "theme"
                  ? "F.eks. Norsk 90-tallspop, romfart, eller Harry Potter"
                  : "F.eks. Bursdagsquiz om Marius, eller Ukens nyheter"
              }
              maxLength={140}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            {sourceMode === "theme" ? (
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
            ) : null}
          </div>

          {/* Source-specific inputs */}
          {sourceMode === "text" ? (
            <div>
              <label
                htmlFor="quiz-source-text"
                className="mb-2 block text-sm font-medium text-slate-200"
              >
                Lim inn tekst, fakta om vennegjengen, artikkel eller notater
              </label>
              <textarea
                id="quiz-source-text"
                rows={5}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                placeholder="F.eks. 5 morsomme fakta om jubilanten, en hyttetur-oppsummering, møtenotater eller en artikkel …"
                className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          ) : null}

          {sourceMode === "url" ? (
            <div>
              <label
                htmlFor="quiz-source-url"
                className="mb-2 block text-sm font-medium text-slate-200"
              >
                Nettside-URL (Wikipedia, NRK-artikkel, oppskrift, blogg m.m.)
              </label>
              <input
                id="quiz-source-url"
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://no.wikipedia.org/wiki/..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          ) : null}

          {sourceMode === "file" ? (
            <div>
              <label
                htmlFor="quiz-source-file"
                className="mb-2 block text-sm font-medium text-slate-200"
              >
                Last opp PDF, bilde (PNG/JPG/WebP) eller tekstfil (maks 6 MB)
              </label>
              <input
                id="quiz-source-file"
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp,image/gif,text/plain,text/markdown,.txt,.md,.pdf"
                onChange={handleFileChange}
                className="block w-full rounded-xl border border-dashed border-slate-700 bg-slate-950 px-4 py-3 text-sm text-slate-300 file:mr-4 file:rounded-lg file:border-0 file:bg-amber-400 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-slate-950 hover:border-amber-400/60"
              />
              {sourceFile ? (
                <p className="mt-2 text-xs text-emerald-300">
                  ✓ Klar: {sourceFile.fileName} ({sourceFile.sizeKb} KB)
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Round format mix */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-200">
                Rundeformater i quizen
              </span>
              <div className="flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedTypes([...ALL_QUESTION_TYPES])}
                  className="text-amber-300 hover:underline"
                >
                  TV-show-miks (alle 4)
                </button>
                <span className="text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedTypes(["multiple_choice"])}
                  className="text-slate-400 hover:text-white"
                >
                  Kun flervalg
                </button>
              </div>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {ALL_QUESTION_TYPES.map((type) => {
                const meta = QUESTION_TYPE_META[type];
                const active = selectedTypes.includes(type);
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleQuestionType(type)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-amber-400 bg-amber-400/10 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-600"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold">
                        {meta.emoji} {meta.shortLabel}
                      </span>
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          active ? "bg-amber-400" : "bg-slate-700"
                        }`}
                      />
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-slate-400">
                      {meta.description}
                    </p>
                  </button>
                );
              })}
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
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {/* Core numeric & difficulty controls */}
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

          {/* AI Host Persona */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <span className="mb-2.5 block text-sm font-medium text-slate-200">
              AI-programleder & show-stil
            </span>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {(["pubvert", "gameshow", "hyttevert"] as const).map((persona) => {
                const meta = HOST_PERSONA_META[persona];
                return (
                  <button
                    key={persona}
                    type="button"
                    onClick={() => setHostPersona(persona)}
                    className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                      hostPersona === persona
                        ? "border-amber-400 bg-amber-400/15 text-white"
                        : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-600"
                    }`}
                  >
                    <p className="text-xs font-bold">
                      {meta.emoji} {meta.label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {meta.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap gap-5 text-xs text-slate-200">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={timeBonus}
                  onChange={(e) => setTimeBonus(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400"
                />
                <span>Tidsbonus på</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={aiCommentary}
                  onChange={(e) => setAiCommentary(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400"
                />
                <span>AI-programleder kommenterer live</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={useSearchGrounding}
                  onChange={(e) => setUseSearchGrounding(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400"
                />
                <span>🔍 Dagsaktuelt (Google-søk for ferske nyheter)</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-800 pt-5">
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
              disabled={isGenerating || !hasValidSourceInput}
              className="rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isGenerating ? "Produserer quiz …" : "Generer quiz med AI ✨"}
            </button>
          </div>
        </form>
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {infoMessage ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-4 py-3 text-sm text-emerald-200">
          {infoMessage}
        </div>
      ) : null}

      {/* 2. Redigeringsvisning */}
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

            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm text-slate-400">
                {completedCount}/{questions.length} klare
              </span>
              {isLoggedIn ? (
                <button
                  type="button"
                  onClick={() => handleSaveOrLaunch(false)}
                  disabled={isSavingDraft || isLaunching || isGenerating}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-amber-400 hover:text-white disabled:opacity-40"
                >
                  {isSavingDraft
                    ? "Lagrer …"
                    : editingId
                      ? "Lagre endringer"
                      : "Lagre utkast"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => handleSaveOrLaunch(true)}
                disabled={isLaunching || isGenerating || isSavingDraft}
                className="rounded-xl bg-emerald-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isLaunching ? "Oppretter rom …" : "Lagre og start quizrom →"}
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {questions.map((question, index) => {
              const isRegenerating = regeneratingId === question.id;
              const typeMeta = QUESTION_TYPE_META[question.questionType];

              return (
                <article
                  key={question.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/15 font-mono text-xs font-bold text-amber-300">
                        {index + 1}
                      </span>
                      <select
                        aria-label={`Format for spørsmål ${index + 1}`}
                        value={question.questionType}
                        onChange={(e) =>
                          changeQuestionType(
                            question.id,
                            e.target.value as QuestionType,
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold focus:outline-none ${typeMeta.badgeClass}`}
                      >
                        {ALL_QUESTION_TYPES.map((t) => (
                          <option
                            key={t}
                            value={t}
                            className="bg-slate-950 text-white"
                          >
                            {QUESTION_TYPE_META[t].emoji}{" "}
                            {QUESTION_TYPE_META[t].label}
                          </option>
                        ))}
                      </select>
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
                          {[10, 15, 20, 25, 30, 35, 45, 60].map((sec) => (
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
                      placeholder={
                        question.questionType === "bluff"
                          ? "Skriv et overraskende fakta-spørsmål der spillerne skal dikte opp løgner …"
                          : "Skriv spørsmålet her …"
                      }
                      className="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />

                    {/* Format-specific editors */}
                    {question.questionType === "multiple_choice" ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {OPTION_LABELS.map((label, optionIndex) => {
                          const isCorrect =
                            question.correctIndex === optionIndex;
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
                    ) : null}

                    {question.questionType === "closest_number" ? (
                      <div className="grid gap-3 rounded-xl border border-amber-400/25 bg-amber-400/5 p-4 sm:grid-cols-5">
                        {(() => {
                          const cfg = question.config as ClosestNumberConfig;
                          return (
                            <>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block font-semibold text-emerald-300">
                                  Fasit (tall)
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  value={cfg.target ?? 0}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as ClosestNumberConfig),
                                        target: Number(e.target.value),
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-emerald-400/50 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">Min</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={cfg.min ?? 0}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as ClosestNumberConfig),
                                        min: Number(e.target.value),
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">Maks</span>
                                <input
                                  type="number"
                                  step="any"
                                  value={cfg.max ?? 100}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as ClosestNumberConfig),
                                        max: Number(e.target.value),
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">Steg</span>
                                <input
                                  type="number"
                                  step="any"
                                  min={0.1}
                                  value={cfg.step ?? 1}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as ClosestNumberConfig),
                                        step: Math.max(
                                          0.1,
                                          Number(e.target.value) || 1,
                                        ),
                                      },
                                    }))
                                  }
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">Enhet</span>
                                <input
                                  type="text"
                                  value={cfg.unit ?? ""}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as ClosestNumberConfig),
                                        unit: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="f.eks. km / meter"
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                                />
                              </label>
                            </>
                          );
                        })()}
                      </div>
                    ) : null}

                    {question.questionType === "free_text" ? (
                      <div className="grid gap-3 rounded-xl border border-violet-400/25 bg-violet-500/5 p-4 sm:grid-cols-2">
                        {(() => {
                          const cfg = question.config as FreeTextConfig;
                          return (
                            <>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block font-semibold text-emerald-300">
                                  Godkjente fasitsvar (kommaseparert)
                                </span>
                                <input
                                  type="text"
                                  value={(cfg.acceptedAnswers ?? []).join(", ")}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as FreeTextConfig),
                                        acceptedAnswers: e.target.value
                                          .split(",")
                                          .map((s) => s.trim()),
                                      },
                                    }))
                                  }
                                  placeholder="F.eks. Oslo, Kristiania"
                                  className="w-full rounded-lg border border-emerald-400/50 bg-slate-950 px-3 py-2 text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">
                                  Valgfritt hint til spillerne
                                </span>
                                <input
                                  type="text"
                                  value={cfg.hint ?? ""}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as FreeTextConfig),
                                        hint: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="F.eks. Skriv etternavnet"
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                                />
                              </label>
                            </>
                          );
                        })()}
                      </div>
                    ) : null}

                    {question.questionType === "bluff" ? (
                      <div className="grid gap-3 rounded-xl border border-rose-400/25 bg-rose-500/5 p-4 sm:grid-cols-2">
                        {(() => {
                          const cfg = question.config as BluffConfig;
                          return (
                            <>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block font-semibold text-emerald-300">
                                  Det ekte (overraskende) svaret
                                </span>
                                <input
                                  type="text"
                                  maxLength={80}
                                  value={cfg.realAnswer ?? ""}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as BluffConfig),
                                        realAnswer: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="F.eks. En oppblåsbar flamingo"
                                  className="w-full rounded-lg border border-emerald-400/50 bg-slate-950 px-3 py-2 text-sm text-white"
                                />
                              </label>
                              <label className="text-xs text-slate-300">
                                <span className="mb-1 block">
                                  Ledetekst på spillerens mobil
                                </span>
                                <input
                                  type="text"
                                  maxLength={100}
                                  value={cfg.placeholder ?? ""}
                                  onChange={(e) =>
                                    updateQuestion(question.id, (q) => ({
                                      ...q,
                                      config: {
                                        ...(q.config as BluffConfig),
                                        placeholder: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Skriv en troverdig løgn …"
                                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                                />
                              </label>
                            </>
                          );
                        })()}
                      </div>
                    ) : null}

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
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Velg format for nytt spørsmål"
                value={newQuestionType}
                onChange={(e) =>
                  setNewQuestionType(e.target.value as QuestionType)
                }
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-200"
              >
                {ALL_QUESTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {QUESTION_TYPE_META[t].emoji} {QUESTION_TYPE_META[t].label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => addQuestion(newQuestionType)}
                className="rounded-xl border border-dashed border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-amber-400/70 hover:text-amber-300"
              >
                + Legg til spørsmål
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isLoggedIn ? (
                <button
                  type="button"
                  onClick={() => handleSaveOrLaunch(false)}
                  disabled={isSavingDraft || isLaunching || isGenerating}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-amber-400 hover:text-white disabled:opacity-40"
                >
                  {isSavingDraft
                    ? "Lagrer …"
                    : editingId
                      ? "Lagre endringer"
                      : "Lagre utkast"}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => handleSaveOrLaunch(true)}
                disabled={isLaunching || isGenerating || isSavingDraft}
                className="rounded-xl bg-emerald-400 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isLaunching ? "Oppretter rom …" : "Lagre og start quizrom →"}
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

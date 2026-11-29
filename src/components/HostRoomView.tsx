"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/client";
import { useQuestionTimer } from "@/hooks/useQuestionTimer";
import { formatPoints, OPTION_LETTERS, OPTION_STYLES } from "@/lib/game/ui";
import {
  roomChannelName,
  type RoomBroadcastPayload,
  type RoomSnapshot,
} from "@/types/quizrom";

interface HostRoomViewProps {
  roomCode: string;
}

type HostAction = "start" | "reveal" | "leaderboard" | "next" | "finish";

export function HostRoomView({ roomCode }: HostRoomViewProps) {
  const normalizedCode = roomCode.toUpperCase();

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [hostSecret, setHostSecret] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [showUnlockBox, setShowUnlockBox] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [joinUrl, setJoinUrl] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<
    "connecting" | "live" | "offline"
  >("connecting");

  const hostSecretRef = useRef("");

  const fetchSnapshot = useCallback(
    async (secretOverride?: string) => {
      const secretToUse =
        secretOverride !== undefined ? secretOverride : hostSecretRef.current;

      const headers: Record<string, string> = {};
      if (secretToUse) {
        headers["x-host-secret"] = secretToUse;
      }

      try {
        const res = await fetch(`/api/rooms/${normalizedCode}`, {
          headers,
          cache: "no-store",
        });
        const data = (await res.json()) as RoomSnapshot & { error?: string };

        if (!res.ok) {
          setErrorMessage(data.error ?? "Kunne ikke laste rommet.");
          setIsLoading(false);
          return;
        }

        const serverMs = new Date(data.room.serverNow).getTime();
        if (Number.isFinite(serverMs)) {
          setServerOffsetMs(serverMs - Date.now());
        }

        setSnapshot(data);
        setErrorMessage(null);
      } catch {
        setErrorMessage("Nettverksfeil ved henting av rommet.");
      } finally {
        setIsLoading(false);
      }
    },
    [normalizedCode],
  );

  // Initial load + read stored hostSecret + build QR code
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      let storedSecret = "";
      try {
        storedSecret =
          localStorage.getItem(`quizrom:host:${normalizedCode}`) ?? "";
      } catch {
        // Ignore storage access errors
      }
      hostSecretRef.current = storedSecret;
      if (!cancelled) {
        setHostSecret(storedSecret);
      }
      await fetchSnapshot(storedSecret);
    };

    void init();

    const url = `${window.location.origin}/rom/${normalizedCode}`;
    QRCode.toDataURL(url, {
      width: 340,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setJoinUrl(url);
          setQrDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setJoinUrl(url);
          setQrDataUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [normalizedCode, fetchSnapshot]);

  // Subscribe to Realtime Broadcast channel
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel(roomChannelName(normalizedCode));

    channel
      .on(
        "broadcast",
        { event: "player_joined" },
        (msg: { payload: RoomBroadcastPayload["player_joined"] }) => {
          const { player } = msg.payload;
          setSnapshot((prev) => {
            if (!prev) return prev;
            const exists = prev.players.some((p) => p.id === player.id);
            const players = exists
              ? prev.players.map((p) => (p.id === player.id ? player : p))
              : [...prev.players, player];
            return { ...prev, players };
          });
        },
      )
      .on(
        "broadcast",
        { event: "answer_received" },
        (msg: { payload: RoomBroadcastPayload["answer_received"] }) => {
          const { answeredCount } = msg.payload;
          setSnapshot((prev) =>
            prev ? { ...prev, answeredCount } : prev,
          );
        },
      )
      .on(
        "broadcast",
        { event: "room_updated" },
        (msg: { payload: RoomBroadcastPayload["room_updated"] }) => {
          const payload = msg.payload;
          const serverMs = new Date(payload.serverNow).getTime();
          if (Number.isFinite(serverMs)) {
            setServerOffsetMs(serverMs - Date.now());
          }
          setSnapshot((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              room: {
                ...prev.room,
                status: payload.status,
                currentQuestionIndex: payload.currentQuestionIndex,
                questionStartedAt: payload.questionStartedAt,
                serverNow: payload.serverNow,
              },
              currentQuestion: payload.question,
              reveal: payload.reveal,
              answeredCount: payload.answeredCount,
            };
          });
        },
      )
      .on(
        "broadcast",
        { event: "leaderboard_updated" },
        (msg: { payload: RoomBroadcastPayload["leaderboard_updated"] }) => {
          setSnapshot((prev) =>
            prev ? { ...prev, players: msg.payload.players } : prev,
          );
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
          void fetchSnapshot();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionState("offline");
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [normalizedCode, fetchSnapshot]);

  const handleAdvance = useCallback(
    async (action: HostAction) => {
      if (!hostSecretRef.current || isAdvancing) return;
      setErrorMessage(null);
      setIsAdvancing(true);

      try {
        const res = await fetch(`/api/rooms/${normalizedCode}/advance`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-host-secret": hostSecretRef.current,
          },
          body: JSON.stringify({ action }),
        });

        const data = (await res.json()) as RoomSnapshot & { error?: string };
        if (!res.ok) {
          setErrorMessage(data.error ?? "Kunne ikke oppdatere spilltilstanden.");
          return;
        }

        const serverMs = new Date(data.room.serverNow).getTime();
        if (Number.isFinite(serverMs)) {
          setServerOffsetMs(serverMs - Date.now());
        }
        setSnapshot(data);
      } catch {
        setErrorMessage("Nettverksfeil ved oppdatering av rommet.");
      } finally {
        setIsAdvancing(false);
      }
    },
    [normalizedCode, isAdvancing],
  );

  const isAuthorized = Boolean(snapshot?.isHostAuthorized);
  const status = snapshot?.room.status ?? "lobby";
  const currentQuestion = snapshot?.currentQuestion ?? null;
  const totalQuestions = snapshot?.quiz.totalQuestions ?? 0;
  const currentIdx = snapshot?.room.currentQuestionIndex ?? 0;
  const isLastQuestion = currentIdx + 1 >= totalQuestions;

  const timer = useQuestionTimer(
    snapshot?.room.questionStartedAt ?? null,
    currentQuestion?.timeLimitSec ?? 20,
    serverOffsetMs,
    status === "question",
  );

  // Convenient Space / ArrowRight keyboard shortcut for the host
  useEffect(() => {
    if (!isAuthorized || !snapshot) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.code !== "Space" && event.code !== "ArrowRight") return;
      event.preventDefault();

      if (status === "lobby") {
        void handleAdvance("start");
      } else if (status === "question") {
        void handleAdvance("reveal");
      } else if (status === "reveal") {
        void handleAdvance(isLastQuestion ? "next" : "leaderboard");
      } else if (status === "leaderboard") {
        void handleAdvance("next");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAuthorized, snapshot, status, isLastQuestion, handleAdvance]);

  const sortedPlayers = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.players].sort((a, b) => b.score - a.score);
  }, [snapshot]);

  async function handleUnlockHost() {
    const trimmed = secretInput.trim();
    if (!trimmed) return;
    setHostSecret(trimmed);
    hostSecretRef.current = trimmed;
    try {
      localStorage.setItem(`quizrom:host:${normalizedCode}`, trimmed);
    } catch {
      // ignore
    }
    setShowUnlockBox(false);
    await fetchSnapshot(trimmed);
  }

  async function handleCopySecret() {
    if (!hostSecret) return;
    try {
      await navigator.clipboard.writeText(hostSecret);
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // ignore
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-lg text-slate-300">
        Kobler til Quizrom {normalizedCode} …
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-3xl font-bold text-white">Fant ikke rommet</h1>
        <p className="mt-3 text-slate-300">
          {errorMessage ?? `Romkode ${normalizedCode} finnes ikke.`}
        </p>
        <Link
          href="/ny"
          className="mt-6 rounded-xl bg-amber-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-amber-300"
        >
          Lag en ny quiz
        </Link>
      </div>
    );
  }

  const allAnswered =
    snapshot.players.length > 0 &&
    snapshot.answeredCount >= snapshot.players.length;

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col justify-between px-6 py-6 sm:px-10 sm:py-8">
      {/* Top bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div className="flex items-center gap-4">
          <Link
            href="/"
            className="text-xl font-bold tracking-tight text-amber-400"
          >
            Quizrom
          </Link>
          <span className="hidden text-sm text-slate-400 sm:inline">
            {snapshot.quiz.title}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
              connectionState === "live"
                ? "bg-emerald-500/15 text-emerald-300"
                : connectionState === "offline"
                  ? "bg-rose-500/15 text-rose-300"
                  : "bg-slate-800 text-slate-300"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connectionState === "live"
                  ? "bg-emerald-400"
                  : connectionState === "offline"
                    ? "bg-rose-400"
                    : "bg-slate-400"
              }`}
            />
            {connectionState === "live"
              ? "Sanntid aktiv"
              : connectionState === "offline"
                ? "Frakoblet"
                : "Kobler til …"}
          </span>

          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 font-mono text-xl font-black tracking-[0.22em] text-amber-300">
            {snapshot.room.code}
          </div>

          {isAuthorized ? (
            <button
              type="button"
              onClick={handleCopySecret}
              title="Kopier vertsnøkkel for å styre fra en annen enhet"
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              {copiedSecret ? "Kopiert!" : "Vertsnøkkel"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowUnlockBox((v) => !v)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-amber-400/60 hover:text-amber-300"
            >
              Lås opp vertsstyring
            </button>
          )}
        </div>
      </header>

      {/* Optional host unlock bar for secondary TV screen */}
      {showUnlockBox && !isAuthorized ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-slate-900 p-4">
          <p className="text-sm text-slate-300">
            Lim inn vertsnøkkelen fra enheten som opprettet quizen for å styre
            rommet herfra:
          </p>
          <div className="flex items-center gap-2">
            <input
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder="Vertsnøkkel"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white focus:border-amber-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleUnlockHost}
              className="rounded-lg bg-amber-400 px-4 py-1.5 text-sm font-semibold text-slate-950 hover:bg-amber-300"
            >
              Lås opp
            </button>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Main Stage */}
      <main className="my-auto py-8">
        {/* LOBBY */}
        {status === "lobby" ? (
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="flex flex-col items-center rounded-3xl border border-slate-800 bg-slate-900/70 p-8 text-center lg:col-span-5">
              <p className="text-sm font-semibold uppercase tracking-widest text-amber-400">
                Bli med på mobilen
              </p>
              <div className="mt-4 rounded-2xl bg-white p-4 shadow-xl">
                {qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrDataUrl}
                    alt={`QR-kode for rom ${snapshot.room.code}`}
                    className="h-56 w-56 sm:h-64 sm:w-64"
                  />
                ) : (
                  <div className="flex h-56 w-56 items-center justify-center text-sm text-slate-500">
                    Lager QR-kode …
                  </div>
                )}
              </div>
              <p className="mt-5 text-sm text-slate-400">
                Skann QR-koden eller gå til{" "}
                <span className="font-mono text-slate-200">
                  {joinUrl || `/rom/${snapshot.room.code}`}
                </span>
              </p>
              <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-8 py-3 font-mono text-5xl font-black tracking-[0.28em] text-amber-300">
                {snapshot.room.code}
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-6 lg:col-span-7">
              <div>
                <p className="text-sm font-medium text-slate-400">
                  {totalQuestions} spørsmål ·{" "}
                  {snapshot.quiz.timeBonus ? "Tidsbonus aktiv" : "Uten tidsbonus"}
                </p>
                <h1 className="mt-1 text-4xl font-black tracking-tight text-white sm:text-5xl">
                  {snapshot.quiz.title}
                </h1>
              </div>

              <div className="rounded-3xl border border-slate-800 bg-slate-900/50 p-6">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-bold text-white">
                    Spillere i lobbyen
                  </h2>
                  <span className="rounded-full bg-slate-800 px-3 py-1 font-mono text-sm font-bold text-amber-300">
                    {snapshot.players.length}
                  </span>
                </div>

                {snapshot.players.length === 0 ? (
                  <p className="py-10 text-center text-base text-slate-400">
                    Venter på at spillere skal bli med …
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-3">
                    {snapshot.players.map((player) => (
                      <div
                        key={player.id}
                        className="flex items-center gap-2.5 rounded-2xl border border-slate-700/80 bg-slate-950 px-4 py-2.5 text-lg font-semibold text-white shadow-sm"
                      >
                        <span className="text-2xl">{player.avatar}</span>
                        <span>{player.nickname}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {isAuthorized ? (
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => handleAdvance("start")}
                    disabled={isAdvancing}
                    className="rounded-2xl bg-emerald-400 px-8 py-4 text-xl font-black text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-300 disabled:opacity-40"
                  >
                    {isAdvancing ? "Starter …" : "Start quizen →"}
                  </button>
                  <span className="text-xs text-slate-500">
                    Tips: Trykk mellomrom eller → for neste steg
                  </span>
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  Storskjermvisning (skrivebeskyttet). Verten starter quizen fra
                  sin enhet.
                </p>
              )}
            </div>
          </div>
        ) : null}

        {/* QUESTION & REVEAL */}
        {(status === "question" || status === "reveal") && currentQuestion ? (
          <div className="space-y-8">
            {/* Progress & timer row */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <span className="rounded-full border border-slate-700 bg-slate-900 px-4 py-1.5 text-sm font-semibold text-slate-200">
                Spørsmål {currentIdx + 1} av {totalQuestions}
              </span>

              <div className="flex items-center gap-4">
                <span className="rounded-full border border-slate-700 bg-slate-900 px-4 py-1.5 text-sm font-semibold text-slate-200">
                  Svar: {snapshot.answeredCount} / {snapshot.players.length}
                </span>

                {status === "question" ? (
                  <div
                    className={`flex h-16 w-16 items-center justify-center rounded-2xl font-mono text-3xl font-black ${
                      timer.remainingSec <= 5
                        ? "bg-rose-500 text-white"
                        : "bg-amber-400 text-slate-950"
                    }`}
                  >
                    {timer.remainingSec}
                  </div>
                ) : (
                  <span className="rounded-full bg-emerald-400/20 px-4 py-1.5 text-sm font-bold text-emerald-300">
                    Fasit
                  </span>
                )}
              </div>
            </div>

            {/* Timer bar */}
            {status === "question" ? (
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-[width] duration-100 ${
                    timer.remainingSec <= 5 ? "bg-rose-500" : "bg-amber-400"
                  }`}
                  style={{ width: `${Math.round(timer.progress * 100)}%` }}
                />
              </div>
            ) : null}

            {/* Question prompt */}
            <div className="rounded-3xl border border-slate-800 bg-slate-900/80 p-8 text-center sm:p-12">
              <h1 className="text-3xl font-black leading-tight text-white sm:text-5xl">
                {currentQuestion.prompt}
              </h1>
            </div>

            {/* 4 Options */}
            <div className="grid gap-4 sm:grid-cols-2">
              {currentQuestion.options.map((optionText, idx) => {
                const style = OPTION_STYLES[idx];
                const isReveal = status === "reveal" && snapshot.reveal;
                const isCorrect =
                  isReveal && snapshot.reveal?.correctIndex === idx;
                const voteCount = isReveal
                  ? (snapshot.reveal?.distribution[idx] ?? 0)
                  : 0;
                const totalVotes = isReveal
                  ? Math.max(snapshot.reveal?.totalAnswers ?? 0, 1)
                  : 1;
                const votePct = isReveal
                  ? Math.round((voteCount / totalVotes) * 100)
                  : 0;

                return (
                  <div
                    key={OPTION_LETTERS[idx]}
                    className={`relative overflow-hidden rounded-2xl border-2 p-6 transition ${
                      isReveal
                        ? isCorrect
                          ? "border-emerald-400 bg-emerald-500/20 shadow-lg shadow-emerald-500/15"
                          : "border-slate-800 bg-slate-900/40 opacity-55"
                        : style.card
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <span
                          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl font-mono text-xl font-black ${
                            isReveal && isCorrect
                              ? "bg-emerald-400 text-slate-950"
                              : style.badge
                          }`}
                        >
                          {OPTION_LETTERS[idx]}
                        </span>
                        <span className="text-xl font-bold text-white sm:text-2xl">
                          {optionText}
                        </span>
                      </div>

                      {isReveal ? (
                        <div className="shrink-0 text-right">
                          <span className="font-mono text-xl font-black text-white">
                            {voteCount}
                          </span>
                          <span className="ml-1.5 text-sm text-slate-300">
                            ({votePct}%)
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {isReveal ? (
                      <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-950/80">
                        <div
                          className={`h-full rounded-full ${
                            isCorrect ? "bg-emerald-400" : style.bar
                          }`}
                          style={{ width: `${votePct}%` }}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Fun fact on reveal */}
            {status === "reveal" && snapshot.reveal?.funFact ? (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-6">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
                  Visste du at …
                </p>
                <p className="mt-1.5 text-lg text-amber-50 sm:text-xl">
                  {snapshot.reveal.funFact}
                </p>
              </div>
            ) : null}

            {/* Host controls */}
            {isAuthorized ? (
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                {status === "question" ? (
                  <button
                    type="button"
                    onClick={() => handleAdvance("reveal")}
                    disabled={isAdvancing}
                    className={`rounded-2xl px-7 py-4 text-lg font-black transition disabled:opacity-40 ${
                      allAnswered || timer.isExpired
                        ? "bg-amber-400 text-slate-950 hover:bg-amber-300 shadow-lg shadow-amber-400/25"
                        : "border border-slate-700 bg-slate-900 text-white hover:border-amber-400"
                    }`}
                  >
                    {isAdvancing
                      ? "Avslører …"
                      : allAnswered
                        ? "Alle har svart – vis fasit →"
                        : timer.isExpired
                          ? "Tiden er ute – vis fasit →"
                          : "Vis fasit nå →"}
                  </button>
                ) : (
                  <>
                    {!isLastQuestion ? (
                      <button
                        type="button"
                        onClick={() => handleAdvance("leaderboard")}
                        disabled={isAdvancing}
                        className="rounded-2xl border border-slate-700 bg-slate-900 px-6 py-4 text-lg font-bold text-white transition hover:border-amber-400 disabled:opacity-40"
                      >
                        Vis poengtavle
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => handleAdvance("next")}
                      disabled={isAdvancing}
                      className="rounded-2xl bg-emerald-400 px-8 py-4 text-lg font-black text-slate-950 transition hover:bg-emerald-300 disabled:opacity-40"
                    >
                      {isLastQuestion
                        ? "Se sluttpodium 🏆"
                        : "Neste spørsmål →"}
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* LEADERBOARD */}
        {status === "leaderboard" ? (
          <div className="mx-auto max-w-3xl space-y-6">
            <div className="text-center">
              <p className="text-sm font-semibold uppercase tracking-widest text-amber-400">
                Stilling etter spørsmål {currentIdx + 1} av {totalQuestions}
              </p>
              <h1 className="mt-1 text-4xl font-black text-white sm:text-5xl">
                Poengtavle
              </h1>
            </div>

            <div className="space-y-3">
              {sortedPlayers.map((player, index) => (
                <div
                  key={player.id}
                  className={`flex items-center justify-between rounded-2xl border px-6 py-4 ${
                    index === 0
                      ? "border-amber-400/60 bg-amber-400/15"
                      : "border-slate-800 bg-slate-900/70"
                  }`}
                >
                  <div className="flex items-center gap-4">
                    <span className="w-8 font-mono text-xl font-black text-slate-400">
                      #{index + 1}
                    </span>
                    <span className="text-3xl">{player.avatar}</span>
                    <div>
                      <p className="text-xl font-bold text-white">
                        {player.nickname}
                      </p>
                      {player.streak >= 2 ? (
                        <p className="text-xs font-semibold text-amber-300">
                          🔥 {player.streak} på rad
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <span className="font-mono text-2xl font-black text-amber-300">
                    {formatPoints(player.score)} p
                  </span>
                </div>
              ))}
            </div>

            {isAuthorized ? (
              <div className="flex justify-center pt-4">
                <button
                  type="button"
                  onClick={() => handleAdvance("next")}
                  disabled={isAdvancing}
                  className="rounded-2xl bg-emerald-400 px-8 py-4 text-xl font-black text-slate-950 transition hover:bg-emerald-300 disabled:opacity-40"
                >
                  {isLastQuestion ? "Avslutt og vis podium 🏆" : "Neste spørsmål →"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* FINISHED / PODIUM */}
        {status === "finished" ? (
          <div className="mx-auto max-w-4xl space-y-10 text-center">
            <div>
              <p className="text-sm font-semibold uppercase tracking-widest text-amber-400">
                Quizen er ferdig!
              </p>
              <h1 className="mt-1 text-4xl font-black text-white sm:text-6xl">
                Podium 🏆
              </h1>
            </div>

            {sortedPlayers.length > 0 ? (
              <div className="grid items-end gap-4 sm:grid-cols-3">
                {/* 2nd place */}
                <div className="order-2 rounded-3xl border border-slate-700 bg-slate-900/80 p-6 sm:order-1 sm:min-h-56">
                  {sortedPlayers[1] ? (
                    <>
                      <p className="text-3xl">🥈</p>
                      <p className="mt-2 text-5xl">{sortedPlayers[1].avatar}</p>
                      <p className="mt-3 text-xl font-bold text-white">
                        {sortedPlayers[1].nickname}
                      </p>
                      <p className="mt-1 font-mono text-lg font-bold text-slate-300">
                        {formatPoints(sortedPlayers[1].score)} p
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">2. plass</p>
                  )}
                </div>

                {/* 1st place */}
                <div className="order-1 rounded-3xl border-2 border-amber-400 bg-amber-400/15 p-8 shadow-2xl shadow-amber-400/15 sm:order-2 sm:min-h-72">
                  <p className="text-4xl">🥇</p>
                  <p className="mt-2 text-6xl">{sortedPlayers[0].avatar}</p>
                  <p className="mt-3 text-2xl font-black text-white">
                    {sortedPlayers[0].nickname}
                  </p>
                  <p className="mt-1 font-mono text-2xl font-black text-amber-300">
                    {formatPoints(sortedPlayers[0].score)} p
                  </p>
                </div>

                {/* 3rd place */}
                <div className="order-3 rounded-3xl border border-slate-800 bg-slate-900/60 p-6 sm:min-h-48">
                  {sortedPlayers[2] ? (
                    <>
                      <p className="text-3xl">🥉</p>
                      <p className="mt-2 text-5xl">{sortedPlayers[2].avatar}</p>
                      <p className="mt-3 text-xl font-bold text-white">
                        {sortedPlayers[2].nickname}
                      </p>
                      <p className="mt-1 font-mono text-lg font-bold text-slate-300">
                        {formatPoints(sortedPlayers[2].score)} p
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">3. plass</p>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-slate-400">Ingen spillere deltok i rommet.</p>
            )}

            {sortedPlayers.length > 3 ? (
              <div className="mx-auto max-w-2xl space-y-2 text-left">
                {sortedPlayers.slice(3).map((player, idx) => (
                  <div
                    key={player.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm font-bold text-slate-500">
                        #{idx + 4}
                      </span>
                      <span className="text-xl">{player.avatar}</span>
                      <span className="font-semibold text-white">
                        {player.nickname}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-slate-300">
                      {formatPoints(player.score)} p
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex justify-center gap-4 pt-2">
              <Link
                href="/ny"
                className="rounded-2xl bg-amber-400 px-8 py-4 text-lg font-black text-slate-950 transition hover:bg-amber-300"
              >
                Lag en ny quiz
              </Link>
              <Link
                href="/"
                className="rounded-2xl border border-slate-700 bg-slate-900 px-6 py-4 text-lg font-semibold text-white transition hover:border-slate-500"
              >
                Forsiden
              </Link>
            </div>
          </div>
        ) : null}
      </main>

      <footer className="flex items-center justify-between border-t border-slate-800/80 pt-4 text-xs text-slate-500">
        <span>Spillerlenke: /rom/{snapshot.room.code}</span>
        <span>{snapshot.players.length} spillere tilkoblet</span>
      </footer>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useQuestionTimer } from "@/hooks/useQuestionTimer";
import {
  formatPoints,
  QUESTION_TYPE_META,
  SOUND_CUE_META,
} from "@/lib/game/ui";
import {
  roomChannelName,
  type RoomBroadcastPayload,
  type RoomSnapshot,
  type SoundCue,
} from "@/types/quizrom";

interface HostRemoteViewProps {
  roomCode: string;
}

type HostAction =
  | "start"
  | "bluff_vote"
  | "reveal"
  | "leaderboard"
  | "next"
  | "finish";

export function HostRemoteView({ roomCode }: HostRemoteViewProps) {
  const normalizedCode = roomCode.toUpperCase();
  const storageKey = `quizrom:host:${normalizedCode}`;

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [secretInput, setSecretInput] = useState("");
  const [customSpeech, setCustomSpeech] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const hostSecretRef = useRef("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const fetchSnapshot = useCallback(
    async (secretOverride?: string) => {
      const secret =
        secretOverride !== undefined ? secretOverride : hostSecretRef.current;

      const headers: Record<string, string> = {};
      if (secret) headers["x-host-secret"] = secret;

      try {
        const res = await fetch(`/api/rooms/${normalizedCode}`, {
          headers,
          cache: "no-store",
        });
        const data = (await res.json()) as RoomSnapshot & { error?: string };
        if (!res.ok) {
          setErrorMessage(data.error ?? "Kunne ikke koble til rommet.");
          return;
        }
        const serverMs = new Date(data.room.serverNow).getTime();
        if (Number.isFinite(serverMs)) {
          setServerOffsetMs(serverMs - Date.now());
        }
        setSnapshot(data);
        setErrorMessage(null);
      } catch {
        setErrorMessage("Nettverksfeil ved synkronisering.");
      } finally {
        setIsLoading(false);
      }
    },
    [normalizedCode],
  );

  // Extract #secret=... from magic QR URL hash or localStorage, then scrub URL hash
  useEffect(() => {
    const init = async () => {
      let secret = "";
      try {
        const hash = window.location.hash;
        if (hash.includes("secret=")) {
          const params = new URLSearchParams(hash.replace(/^#/, ""));
          const fromHash = params.get("secret")?.trim() ?? "";
          if (fromHash) {
            secret = fromHash;
            localStorage.setItem(storageKey, fromHash);
            window.history.replaceState(
              null,
              "",
              `${window.location.pathname}${window.location.search}`,
            );
          }
        }
        if (!secret) {
          secret = localStorage.getItem(storageKey) ?? "";
        }
      } catch {
        // Ignore storage access errors
      }

      hostSecretRef.current = secret;
      await fetchSnapshot(secret);
    };
    void init();
  }, [storageKey, fetchSnapshot]);

  // Realtime updates + mobile visibility resync
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase.channel(roomChannelName(normalizedCode));

    channel
      .on("broadcast", { event: "player_joined" }, () => {
        void fetchSnapshot();
      })
      .on("broadcast", { event: "player_kicked" }, () => {
        void fetchSnapshot();
      })
      .on(
        "broadcast",
        { event: "answer_received" },
        (msg: { payload: RoomBroadcastPayload["answer_received"] }) => {
          const { questionId, answeredCount, bluffCount } = msg.payload;
          setSnapshot((prev) => {
            if (!prev || prev.currentQuestion?.id !== questionId) return prev;
            return {
              ...prev,
              answeredCount: Math.max(prev.answeredCount, answeredCount),
              bluffCount:
                typeof bluffCount === "number"
                  ? Math.max(prev.bluffCount, bluffCount)
                  : prev.bluffCount,
            };
          });
        },
      )
      .on("broadcast", { event: "room_updated" }, () => {
        void fetchSnapshot();
      })
      .on("broadcast", { event: "time_extended" }, () => {
        void fetchSnapshot();
      })
      .subscribe();

    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchSnapshot();
    };
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [normalizedCode, fetchSnapshot]);

  async function handleAdvance(action: HostAction) {
    if (!hostSecretRef.current || isBusy) return;
    setErrorMessage(null);
    setIsBusy(true);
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
        setErrorMessage(data.error ?? "Kunne ikke oppdatere rommet.");
        return;
      }
      const serverMs = new Date(data.room.serverNow).getTime();
      if (Number.isFinite(serverMs)) {
        setServerOffsetMs(serverMs - Date.now());
      }
      setSnapshot(data);
    } catch {
      setErrorMessage("Nettverksfeil.");
    } finally {
      setIsBusy(false);
    }
  }

  async function sendControl(
    payload: Record<string, unknown>,
    successMsg?: string,
  ) {
    if (!hostSecretRef.current) return;
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/rooms/${normalizedCode}/control`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-host-secret": hostSecretRef.current,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as RoomSnapshot & { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error ?? "Handlingen feilet.");
        return;
      }
      if (data.room) setSnapshot(data);
      if (successMsg) showToast(successMsg);
    } catch {
      setErrorMessage("Nettverksfeil.");
    }
  }

  async function handleUnlock() {
    const trimmed = secretInput.trim();
    if (!trimmed) return;
    hostSecretRef.current = trimmed;
    try {
      localStorage.setItem(storageKey, trimmed);
    } catch {
      // ignore
    }
    await fetchSnapshot(trimmed);
  }

  const status = snapshot?.room.status ?? "lobby";
  const currentQuestion = snapshot?.currentQuestion ?? null;
  const totalQuestions = snapshot?.quiz.totalQuestions ?? 0;
  const currentIdx = snapshot?.room.currentQuestionIndex ?? 0;
  const isLastQuestion = currentIdx + 1 >= totalQuestions;
  const timeExtensionSec = snapshot?.room.timeExtensionSec ?? 0;
  const effectiveTimeLimit =
    status === "bluff_vote"
      ? 25 + timeExtensionSec
      : (currentQuestion?.timeLimitSec ?? 20) + timeExtensionSec;

  const timer = useQuestionTimer(
    snapshot?.room.questionStartedAt ?? null,
    effectiveTimeLimit,
    serverOffsetMs,
    status === "question" || status === "bluff_vote",
  );

  const sortedPlayers = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.players].sort((a, b) => b.score - a.score);
  }, [snapshot]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-300">
        Kobler til fjernkontroll for {normalizedCode} …
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-bold text-white">Fant ikke rommet</h1>
        <p className="mt-2 text-sm text-slate-400">{errorMessage}</p>
        <Link
          href="/"
          className="mt-6 rounded-xl bg-amber-400 px-6 py-3 font-bold text-slate-950"
        >
          Forsiden
        </Link>
      </div>
    );
  }

  if (!snapshot.isHostAuthorized) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/80 p-6">
          <p className="text-xs font-bold uppercase tracking-widest text-amber-400">
            Vert-fjernkontroll · {snapshot.room.code}
          </p>
          <h1 className="mt-1 text-2xl font-black text-white">
            Lås opp fjernkontroll
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Skann QR-koden under «📱 Fjernkontroll» på TV-skjermen, eller lim
            inn vertsnøkkelen her:
          </p>
          <div className="mt-4 space-y-3">
            <input
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder="Vertsnøkkel"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white"
            />
            <button
              type="button"
              onClick={handleUnlock}
              className="w-full rounded-xl bg-amber-400 py-3 font-bold text-slate-950"
            >
              Lås opp
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isBluffSubmit =
    status === "question" && currentQuestion?.questionType === "bluff";
  const activeCount = isBluffSubmit
    ? snapshot.bluffCount
    : snapshot.answeredCount;

  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col gap-5 px-4 py-5 pb-12">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-amber-400">
            📱 Vert-fjernkontroll
          </p>
          <h1 className="text-lg font-black text-white">
            {snapshot.quiz.title}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/rom/${snapshot.room.code}/vert`}
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300"
          >
            TV ↗
          </Link>
          <span className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 font-mono text-sm font-black tracking-widest text-amber-300">
            {snapshot.room.code}
          </span>
        </div>
      </header>

      {toast ? (
        <div className="rounded-xl border border-emerald-400/40 bg-emerald-950/60 px-4 py-2 text-xs font-semibold text-emerald-200">
          {toast}
        </div>
      ) : null}

      {errorMessage ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-xs text-rose-200">
          {errorMessage}
        </div>
      ) : null}

      {/* Primary Stage Controls */}
      <section className="rounded-3xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
        <div className="flex items-center justify-between text-xs">
          <span className="rounded-full bg-slate-800 px-3 py-1 font-semibold text-slate-200">
            Status: {status.toUpperCase()} · {currentIdx + 1}/{totalQuestions}
          </span>
          {status === "question" || status === "bluff_vote" ? (
            <span className="font-mono text-base font-black text-amber-300">
              ⏱ {timer.remainingSec}s · {activeCount}/{snapshot.players.length}
            </span>
          ) : null}
        </div>

        {/* Main CTA per state */}
        {status === "lobby" ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleAdvance("start")}
            className="w-full rounded-2xl bg-emerald-400 py-4 text-lg font-black text-slate-950 transition hover:bg-emerald-300 disabled:opacity-40"
          >
            {isBusy ? "Starter …" : "▶ Start showet"}
          </button>
        ) : status === "question" ? (
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                void sendControl(
                  { action: "extend_time", seconds: 10 },
                  "+10 sekunder lagt til!",
                )
              }
              className="rounded-2xl border border-slate-700 bg-slate-950 py-4 text-sm font-bold text-amber-300"
            >
              +10 sek
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                handleAdvance(
                  currentQuestion?.questionType === "bluff"
                    ? "bluff_vote"
                    : "reveal",
                )
              }
              className="col-span-2 rounded-2xl bg-amber-400 py-4 text-base font-black text-slate-950 disabled:opacity-40"
            >
              {isBusy
                ? "Jobber …"
                : currentQuestion?.questionType === "bluff"
                  ? "Start avstemning →"
                  : "Vis fasit →"}
            </button>
          </div>
        ) : status === "bluff_vote" ? (
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                void sendControl(
                  { action: "extend_time", seconds: 10 },
                  "+10 sekunder lagt til!",
                )
              }
              className="rounded-2xl border border-slate-700 bg-slate-950 py-4 text-sm font-bold text-amber-300"
            >
              +10 sek
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleAdvance("reveal")}
              className="col-span-2 rounded-2xl bg-amber-400 py-4 text-base font-black text-slate-950 disabled:opacity-40"
            >
              {isBusy ? "Avslører …" : "Avslør bløffene! 🎭"}
            </button>
          </div>
        ) : status === "reveal" ? (
          <div className="grid grid-cols-2 gap-2">
            {!isLastQuestion ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleAdvance("leaderboard")}
                className="rounded-2xl border border-slate-700 bg-slate-950 py-4 text-sm font-bold text-white"
              >
                Poengtavle
              </button>
            ) : null}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleAdvance("next")}
              className={`${isLastQuestion ? "col-span-2" : ""} rounded-2xl bg-emerald-400 py-4 text-base font-black text-slate-950 disabled:opacity-40`}
            >
              {isLastQuestion ? "Sluttpodium 🏆" : "Neste spørsmål →"}
            </button>
          </div>
        ) : status === "leaderboard" ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleAdvance("next")}
            className="w-full rounded-2xl bg-emerald-400 py-4 text-lg font-black text-slate-950 disabled:opacity-40"
          >
            {isLastQuestion ? "Vis sluttpodium 🏆" : "Neste spørsmål →"}
          </button>
        ) : (
          <p className="text-center text-sm font-semibold text-emerald-300">
            🏆 Showet er avsluttet!
          </p>
        )}
      </section>

      {/* Host Secret Cue Card (Current answer key + Next question preview) */}
      {snapshot.hostPreview ? (
        <section className="rounded-2xl border border-amber-400/25 bg-amber-400/5 p-4 space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
            🔒 Manuskort (kun synlig for deg)
          </p>
          {currentQuestion ? (
            <div>
              <p className="text-xs text-slate-400">
                {QUESTION_TYPE_META[currentQuestion.questionType].emoji} Nå:{" "}
                {currentQuestion.prompt}
              </p>
              <p className="mt-1 text-base font-black text-emerald-300">
                Fasit: {snapshot.hostPreview.currentAnswerKey}
              </p>
              {snapshot.hostPreview.currentFunFact ? (
                <p className="mt-1 text-xs text-slate-300">
                  Fun fact: {snapshot.hostPreview.currentFunFact}
                </p>
              ) : null}
            </div>
          ) : null}

          {snapshot.hostPreview.nextQuestion ? (
            <div className="border-t border-slate-800 pt-2.5 text-xs text-slate-400">
              <p className="font-semibold text-slate-300">
                Neste (#{snapshot.hostPreview.nextQuestion.index + 1} ·{" "}
                {
                  QUESTION_TYPE_META[
                    snapshot.hostPreview.nextQuestion.questionType
                  ].shortLabel
                }
                ):
              </p>
              <p className="mt-0.5">{snapshot.hostPreview.nextQuestion.prompt}</p>
              <p className="mt-0.5 text-emerald-300/80">
                Fasit: {snapshot.hostPreview.nextQuestion.answerKey}
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Free-text AI Judge Override Panel */}
      {status === "reveal" &&
      snapshot.reveal?.questionType === "free_text" &&
      (snapshot.reveal.freeTextEntries?.length ?? 0) > 0 ? (
        <section className="rounded-2xl border border-violet-400/30 bg-violet-500/10 p-4 space-y-3">
          <p className="text-xs font-bold uppercase tracking-widest text-violet-300">
            ⚖️ Overstyr AI-dommer (fritekst)
          </p>
          <div className="space-y-2">
            {snapshot.reveal.freeTextEntries?.map((entry) => (
              <div
                key={entry.playerId}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">
                    {entry.avatar} {entry.nickname}: «{entry.answerText}»
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {entry.isCorrect ? "✅ Godkjent" : "❌ Underkjent"} ·{" "}
                    {entry.judgeReason ?? ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void sendControl(
                      {
                        action: "override_answer",
                        questionId: snapshot.reveal?.questionId,
                        playerId: entry.playerId,
                        approve: !entry.isCorrect,
                      },
                      entry.isCorrect ? "Underkjent!" : "Godkjent!",
                    )
                  }
                  className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-bold text-amber-300"
                >
                  {entry.isCorrect ? "Underkjenn" : "Godkjenn ✓"}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Soundboard & Live AI Speech Trigger */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
          🎛️ Regi & lydbrett (spilles av på TV)
        </p>
        <div className="grid grid-cols-2 gap-2">
          {(["drumroll", "applause", "buzzer", "airhorn"] as const).map(
            (cue: SoundCue) => (
              <button
                key={cue}
                type="button"
                onClick={() =>
                  void sendControl(
                    { action: "sound_cue", cue },
                    `${SOUND_CUE_META[cue].emoji} Sendt til TV!`,
                  )
                }
                className="rounded-xl border border-slate-700 bg-slate-950 py-3 text-sm font-bold text-white active:scale-95"
              >
                {SOUND_CUE_META[cue].emoji} {SOUND_CUE_META[cue].label}
              </button>
            ),
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customSpeech.trim()) return;
            void sendControl(
              { action: "speak_commentary", text: customSpeech.trim() },
              "🎙️ Sendt til AI-stemmen på TV!",
            );
            setCustomSpeech("");
          }}
          className="flex gap-2 pt-1"
        >
          <input
            type="text"
            value={customSpeech}
            onChange={(e) => setCustomSpeech(e.target.value)}
            placeholder="Få AI-verten til å si noe på TV …"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={!customSpeech.trim()}
            className="shrink-0 rounded-xl bg-sky-400 px-3.5 py-2 text-xs font-bold text-slate-950 disabled:opacity-40"
          >
            🎙️ Si
          </button>
        </form>
      </section>

      {/* Player moderation */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
            👥 Spillere ({sortedPlayers.length})
          </p>
          {status !== "finished" ? (
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Avslutte quizen nå og gå til podium?")) {
                  void handleAdvance("finish");
                }
              }}
              className="text-xs text-rose-400 hover:underline"
            >
              Avslutt tidlig
            </button>
          ) : null}
        </div>

        {sortedPlayers.length === 0 ? (
          <p className="text-xs text-slate-500">Ingen spillere ennå.</p>
        ) : (
          <div className="space-y-2">
            {sortedPlayers.map((p, idx) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-500">#{idx + 1}</span>
                  <span>{p.avatar}</span>
                  <span className="font-bold text-white">{p.nickname}</span>
                  <span className="font-mono text-amber-300">
                    {formatPoints(p.score)}p
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Fjerne ${p.nickname} fra rommet?`)) {
                      void sendControl(
                        { action: "kick_player", playerId: p.id },
                        `${p.nickname} ble fjernet.`,
                      );
                    }
                  }}
                  className="rounded-lg border border-rose-500/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15"
                >
                  Fjern
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

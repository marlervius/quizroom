"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/client";
import { useQuestionTimer } from "@/hooks/useQuestionTimer";
import {
  formatNumberWithUnit,
  formatPoints,
  HOST_PERSONA_META,
  OPTION_LETTERS,
  OPTION_STYLES,
  QUESTION_TYPE_META,
  SOUND_CUE_META,
} from "@/lib/game/ui";
import {
  playCountdownTick,
  playJoinPop,
  playPodiumFanfare,
  playRevealFanfare,
  playSoundCue,
} from "@/lib/audio/sound-engine";
import { speakAsHost, stopHostSpeech } from "@/lib/audio/host-speech";
import { ConfettiBurst } from "@/components/ConfettiBurst";
import {
  roomChannelName,
  type RoomBroadcastPayload,
  type RoomSnapshot,
  type SoundCue,
} from "@/types/quizrom";

interface HostRoomViewProps {
  roomCode: string;
}

type HostAction =
  | "start"
  | "bluff_vote"
  | "reveal"
  | "leaderboard"
  | "next"
  | "finish";

export function HostRoomView({ roomCode }: HostRoomViewProps) {
  const normalizedCode = roomCode.toUpperCase();

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [hostSecret, setHostSecret] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [showUnlockBox, setShowUnlockBox] = useState(false);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Show production toggles
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [remoteQrDataUrl, setRemoteQrDataUrl] = useState<string | null>(null);
  const [joinUrl, setJoinUrl] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [overridingPlayerId, setOverridingPlayerId] = useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<
    "connecting" | "live" | "offline"
  >("connecting");

  const hostSecretRef = useRef("");
  const soundEnabledRef = useRef(true);
  const voiceEnabledRef = useRef(false);
  const hasSubscribedOnceRef = useRef(false);
  const lastSpokenKeyRef = useRef("");
  const lastTickSecRef = useRef<number | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    if (!voiceEnabled) stopHostSpeech();
  }, [voiceEnabled]);

  useEffect(() => {
    return () => stopHostSpeech();
  }, []);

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

  // Initial load + read stored hostSecret + build player QR code
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      let storedSecret = "";
      try {
        storedSecret =
          localStorage.getItem(`quizrom:host:${normalizedCode}`) ?? "";
      } catch {
        // Ignore storage errors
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

  // Build QR code for mobile Host Remote whenever hostSecret is available
  useEffect(() => {
    if (!hostSecret) return;
    let cancelled = false;
    const url = `${window.location.origin}/rom/${normalizedCode}/fjernkontroll#secret=${encodeURIComponent(hostSecret)}`;
    QRCode.toDataURL(url, {
      width: 280,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (!cancelled) {
          setRemoteUrl(url);
          setRemoteQrDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteUrl(url);
          setRemoteQrDataUrl(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hostSecret, normalizedCode]);

  const triggerSpeak = useCallback(
    async (text: string) => {
      if (!text.trim() || !snapshot) return;
      setIsSpeaking(true);
      try {
        await speakAsHost({
          roomCode: normalizedCode,
          hostSecret: hostSecretRef.current || undefined,
          text,
          persona: snapshot.quiz.hostPersona,
        });
      } finally {
        setIsSpeaking(false);
      }
    },
    [normalizedCode, snapshot],
  );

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
          if (soundEnabledRef.current) playJoinPop();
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
        { event: "player_kicked" },
        (msg: { payload: RoomBroadcastPayload["player_kicked"] }) => {
          setSnapshot((prev) =>
            prev ? { ...prev, players: msg.payload.players } : prev,
          );
        },
      )
      .on(
        "broadcast",
        { event: "answer_received" },
        (msg: { payload: RoomBroadcastPayload["answer_received"] }) => {
          const { questionId, answeredCount, bluffCount } = msg.payload;
          // Bugfix: verify questionId matches active question and keep monotonic counts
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
      .on(
        "broadcast",
        { event: "room_updated" },
        (msg: { payload: RoomBroadcastPayload["room_updated"] }) => {
          const payload = msg.payload;
          const serverMs = new Date(payload.serverNow).getTime();
          if (Number.isFinite(serverMs)) {
            setServerOffsetMs(serverMs - Date.now());
          }
          if (soundEnabledRef.current) {
            if (payload.status === "reveal") playRevealFanfare();
            if (payload.status === "finished") playPodiumFanfare();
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
                timeExtensionSec: payload.timeExtensionSec ?? 0,
                hostCommentary: payload.hostCommentary ?? prev.room.hostCommentary,
                serverNow: payload.serverNow,
              },
              currentQuestion: payload.question,
              reveal: payload.reveal,
              answeredCount: payload.answeredCount,
              bluffCount: payload.bluffCount ?? 0,
              awards: payload.awards ?? prev.awards,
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
      .on(
        "broadcast",
        { event: "sound_cue" },
        (msg: { payload: RoomBroadcastPayload["sound_cue"] }) => {
          if (soundEnabledRef.current) {
            playSoundCue(msg.payload.cue);
          }
        },
      )
      .on(
        "broadcast",
        { event: "time_extended" },
        (msg: { payload: RoomBroadcastPayload["time_extended"] }) => {
          const serverMs = new Date(msg.payload.serverNow).getTime();
          if (Number.isFinite(serverMs)) {
            setServerOffsetMs(serverMs - Date.now());
          }
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  room: {
                    ...prev.room,
                    timeExtensionSec: msg.payload.timeExtensionSec,
                    serverNow: msg.payload.serverNow,
                  },
                }
              : prev,
          );
        },
      )
      .on(
        "broadcast",
        { event: "host_commentary" },
        (msg: { payload: RoomBroadcastPayload["host_commentary"] }) => {
          const { text, speak } = msg.payload;
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  room: { ...prev.room, hostCommentary: text },
                }
              : prev,
          );
          if (speak && (voiceEnabledRef.current || soundEnabledRef.current)) {
            void speakAsHost({
              roomCode: normalizedCode,
              hostSecret: hostSecretRef.current || undefined,
              text,
              persona: "pubvert",
            });
          }
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
          // Avoid duplicate snapshot fetch on very first mount, resync on reconnects
          if (hasSubscribedOnceRef.current) {
            void fetchSnapshot();
          }
          hasSubscribedOnceRef.current = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionState("offline");
        }
      });

    const onReconnectSignal = () => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot();
      }
    };
    window.addEventListener("online", onReconnectSignal);
    document.addEventListener("visibilitychange", onReconnectSignal);

    return () => {
      window.removeEventListener("online", onReconnectSignal);
      document.removeEventListener("visibilitychange", onReconnectSignal);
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

  async function handleSoundCue(cue: SoundCue) {
    if (soundEnabled) playSoundCue(cue);
    if (!hostSecretRef.current) return;
    try {
      await fetch(`/api/rooms/${normalizedCode}/control`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-host-secret": hostSecretRef.current,
        },
        body: JSON.stringify({ action: "sound_cue", cue }),
      });
    } catch {
      // Non-critical
    }
  }

  async function handleOverrideFreeText(
    questionId: string,
    playerId: string,
    approve: boolean,
  ) {
    if (!hostSecretRef.current || overridingPlayerId) return;
    setOverridingPlayerId(playerId);
    try {
      const res = await fetch(`/api/rooms/${normalizedCode}/control`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-host-secret": hostSecretRef.current,
        },
        body: JSON.stringify({
          action: "override_answer",
          questionId,
          playerId,
          approve,
        }),
      });
      const data = (await res.json()) as RoomSnapshot & { error?: string };
      if (res.ok && data.room) {
        setSnapshot(data);
      }
    } finally {
      setOverridingPlayerId(null);
    }
  }

  const isAuthorized = Boolean(snapshot?.isHostAuthorized);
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

  // Subtle countdown tick during last 5 seconds
  useEffect(() => {
    if (
      !soundEnabled ||
      (status !== "question" && status !== "bluff_vote") ||
      timer.remainingSec <= 0 ||
      timer.remainingSec > 5
    ) {
      lastTickSecRef.current = null;
      return;
    }
    if (lastTickSecRef.current !== timer.remainingSec) {
      lastTickSecRef.current = timer.remainingSec;
      playCountdownTick(timer.remainingSec <= 3);
    }
  }, [soundEnabled, status, timer.remainingSec]);

  // Auto-read question or AI host commentary when AI-stemme is toggled ON
  useEffect(() => {
    if (!voiceEnabled || !snapshot) return;
    let key = "";
    let textToSpeak = "";

    if (status === "question" && currentQuestion) {
      key = `q:${currentQuestion.id}`;
      textToSpeak =
        currentQuestion.questionType === "bluff"
          ? `Bløffmaker! ${currentQuestion.prompt}`
          : currentQuestion.prompt;
    } else if (status === "reveal" && snapshot.room.hostCommentary) {
      key = `r:${currentQuestion?.id}:${snapshot.room.hostCommentary}`;
      textToSpeak = snapshot.room.hostCommentary;
    } else if (status === "finished" && snapshot.room.hostCommentary) {
      key = `f:${snapshot.room.hostCommentary}`;
      textToSpeak = snapshot.room.hostCommentary;
    }

    if (key && textToSpeak && lastSpokenKeyRef.current !== key) {
      lastSpokenKeyRef.current = key;
      void triggerSpeak(textToSpeak);
    }
  }, [voiceEnabled, snapshot, status, currentQuestion, triggerSpeak]);

  // Space / ArrowRight keyboard shortcut for host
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
        if (currentQuestion?.questionType === "bluff") {
          void handleAdvance("bluff_vote");
        } else {
          void handleAdvance("reveal");
        }
      } else if (status === "bluff_vote") {
        void handleAdvance("reveal");
      } else if (status === "reveal") {
        void handleAdvance(isLastQuestion ? "next" : "leaderboard");
      } else if (status === "leaderboard") {
        void handleAdvance("next");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isAuthorized,
    snapshot,
    status,
    currentQuestion,
    isLastQuestion,
    handleAdvance,
  ]);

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

  async function handleCopyRemoteLink() {
    if (!remoteUrl) return;
    try {
      await navigator.clipboard.writeText(remoteUrl);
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

  const isBluffSubmit =
    status === "question" && currentQuestion?.questionType === "bluff";
  const activeCount = isBluffSubmit
    ? snapshot.bluffCount
    : snapshot.answeredCount;
  const allAnswered =
    snapshot.players.length > 0 && activeCount >= snapshot.players.length;
  const personaMeta = HOST_PERSONA_META[snapshot.quiz.hostPersona];
  const questionTypeMeta = currentQuestion
    ? QUESTION_TYPE_META[currentQuestion.questionType]
    : null;

  return (
    <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col justify-between px-6 py-6 sm:px-10 sm:py-8">
      {status === "finished" ? <ConfettiBurst /> : null}

      {/* Top bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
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

        <div className="flex flex-wrap items-center gap-2">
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
              ? "Live"
              : connectionState === "offline"
                ? "Frakoblet"
                : "Kobler …"}
          </span>

          {/* Audio & Voice toggles */}
          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            title="Slå lydeffekter på/av"
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              soundEnabled
                ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
                : "border-slate-700 text-slate-400 hover:text-white"
            }`}
          >
            {soundEnabled ? "🔊 Lyd" : "🔇 Stille"}
          </button>

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            title="La AI-programlederen lese opp spørsmål og kommentarer med stemme"
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              voiceEnabled
                ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                : "border-slate-700 text-slate-400 hover:text-white"
            }`}
          >
            {voiceEnabled ? "🎙️ AI-stemme på" : "🎙️ Stemme av"}
          </button>

          <button
            type="button"
            onClick={() => setCinemaMode((v) => !v)}
            title="Skjul kontrollknapper for ren TV-visning når du styrer fra mobilen"
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              cinemaMode
                ? "border-sky-400/50 bg-sky-500/15 text-sky-300"
                : "border-slate-700 text-slate-400 hover:text-white"
            }`}
          >
            {cinemaMode ? "📺 Kino på" : "📺 Kino"}
          </button>

          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3.5 py-1 font-mono text-lg font-black tracking-[0.22em] text-amber-300">
            {snapshot.room.code}
          </div>

          {isAuthorized ? (
            <button
              type="button"
              onClick={() => setShowRemoteModal(true)}
              className="rounded-lg border border-amber-400/50 bg-amber-400/15 px-3 py-1.5 text-xs font-bold text-amber-200 transition hover:bg-amber-400/25"
            >
              📱 Fjernkontroll
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowUnlockBox((v) => !v)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-amber-400/60 hover:text-amber-300"
            >
              Lås opp vert
            </button>
          )}
        </div>
      </header>

      {/* Mobile Host Remote QR Modal */}
      {showRemoteModal && isAuthorized ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={() => setShowRemoteModal(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-xs font-bold uppercase tracking-widest text-amber-400">
              Vert-fjernkontroll på mobil
            </p>
            <h2 className="mt-1 text-2xl font-black text-white">
              Styr showet fra lomma
            </h2>
            <p className="mt-2 text-xs text-slate-300">
              Skann med vertens mobil (ikke vis til spillerne!). Gir deg fasit
              på forhånd, lydbrett, +10s, AI-dommer-overstyring og neste steg.
            </p>

            {remoteQrDataUrl ? (
              <div className="mx-auto mt-5 inline-block rounded-2xl bg-white p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={remoteQrDataUrl}
                  alt="QR-kode for vert-fjernkontroll"
                  className="h-52 w-52"
                />
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={handleCopyRemoteLink}
                className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
              >
                {copiedSecret ? "✓ Lenke kopiert!" : "Kopier fjernkontroll-lenke"}
              </button>
              <a
                href={remoteUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500"
              >
                Åpne i ny fane ↗
              </a>
              <button
                type="button"
                onClick={() => {
                  setCinemaMode(true);
                  setShowRemoteModal(false);
                }}
                className="rounded-xl border border-sky-400/40 bg-sky-500/10 px-4 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
              >
                Skru på Kino-modus på TV
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowRemoteModal(false)}
              className="mt-4 text-xs text-slate-400 hover:text-white"
            >
              Lukk
            </button>
          </div>
        </div>
      ) : null}

      {/* Optional host unlock bar for secondary TV screen */}
      {showUnlockBox && !isAuthorized ? (
        <div className="relative z-20 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-slate-900 p-4">
          <p className="text-sm text-slate-300">
            Lim inn vertsnøkkelen for å styre rommet fra denne skjermen:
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
          className="relative z-20 mt-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Main Stage */}
      <main className="relative z-20 my-auto py-8">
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
                  {totalQuestions} spørsmål · {personaMeta.emoji}{" "}
                  {personaMeta.label} ·{" "}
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

              {isAuthorized && !cinemaMode ? (
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => handleAdvance("start")}
                    disabled={isAdvancing}
                    className="rounded-2xl bg-emerald-400 px-8 py-4 text-xl font-black text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-300 disabled:opacity-40"
                  >
                    {isAdvancing ? "Starter …" : "Start showet →"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRemoteModal(true)}
                    className="rounded-2xl border border-slate-700 bg-slate-900 px-5 py-4 text-sm font-bold text-amber-300 transition hover:border-amber-400"
                  >
                    📱 Koble til vert-mobil
                  </button>
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  {cinemaMode
                    ? "Kino-modus aktiv — styr showet fra vertens mobil."
                    : "Storskjermvisning (skrivebeskyttet). Verten starter quizen fra sin enhet."}
                </p>
              )}
            </div>
          </div>
        ) : null}

        {/* QUESTION / BLUFF_VOTE / REVEAL */}
        {(status === "question" ||
          status === "bluff_vote" ||
          status === "reveal") &&
        currentQuestion ? (
          <div className="space-y-7">
            {/* Progress & timer row */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded-full border border-slate-700 bg-slate-900 px-4 py-1.5 text-sm font-semibold text-slate-200">
                  Spørsmål {currentIdx + 1} av {totalQuestions}
                </span>
                {questionTypeMeta ? (
                  <span
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-bold ${questionTypeMeta.badgeClass}`}
                  >
                    {questionTypeMeta.emoji} {questionTypeMeta.label}
                  </span>
                ) : null}
                {status === "bluff_vote" ? (
                  <span className="rounded-full border border-rose-400/50 bg-rose-500/20 px-3.5 py-1.5 text-xs font-bold text-rose-200">
                    🗳️ Stem på sannheten!
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-4">
                <span className="rounded-full border border-slate-700 bg-slate-900 px-4 py-1.5 text-sm font-semibold text-slate-200">
                  {isBluffSubmit ? "Bløffer" : "Svar"}: {activeCount} /{" "}
                  {snapshot.players.length}
                </span>

                {status === "question" || status === "bluff_vote" ? (
                  <div
                    className={`flex h-16 w-16 items-center justify-center rounded-2xl font-mono text-3xl font-black transition ${
                      timer.remainingSec <= 5
                        ? "animate-pulse bg-rose-500 text-white"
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
            {status === "question" || status === "bluff_vote" ? (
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
            <div className="relative rounded-3xl border border-slate-800 bg-slate-900/80 p-8 text-center sm:p-11">
              <h1 className="text-3xl font-black leading-tight text-white sm:text-5xl">
                {currentQuestion.prompt}
              </h1>
              {currentQuestion.questionType === "free_text" &&
              currentQuestion.freeTextHint &&
              status === "question" ? (
                <p className="mt-4 text-base text-violet-300">
                  Hint: {currentQuestion.freeTextHint}
                </p>
              ) : null}
              {status === "question" ? (
                <button
                  type="button"
                  onClick={() => void triggerSpeak(currentQuestion.prompt)}
                  disabled={isSpeaking}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-3.5 py-1 text-xs font-medium text-slate-300 transition hover:border-amber-400 hover:text-amber-300 disabled:opacity-40"
                >
                  🎙️ {isSpeaking ? "Leser opp …" : "Les opp spørsmål"}
                </button>
              ) : null}
            </div>

            {/* FORMAT 1: MULTIPLE CHOICE */}
            {currentQuestion.questionType === "multiple_choice" &&
            currentQuestion.options ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {currentQuestion.options.map((optionText, idx) => {
                  const style = OPTION_STYLES[idx];
                  const isReveal = status === "reveal" && snapshot.reveal;
                  const isCorrect =
                    isReveal && snapshot.reveal?.correctIndex === idx;
                  const voteCount = isReveal
                    ? (snapshot.reveal?.distribution?.[idx] ?? 0)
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
            ) : null}

            {/* FORMAT 2: CLOSEST NUMBER */}
            {currentQuestion.questionType === "closest_number" ? (
              status === "question" ? (
                <div className="rounded-3xl border border-amber-400/30 bg-amber-400/10 p-8 text-center">
                  <p className="text-sm font-bold uppercase tracking-widest text-amber-300">
                    📏 Nærmest vinner — gjett på mobilen!
                  </p>
                  <div className="mt-5 flex items-center justify-center gap-6 font-mono text-2xl font-black text-white sm:text-4xl">
                    <span>
                      {formatNumberWithUnit(
                        currentQuestion.numberRange?.min ?? 0,
                        currentQuestion.numberRange?.unit,
                      )}
                    </span>
                    <span className="text-amber-400">← ? →</span>
                    <span>
                      {formatNumberWithUnit(
                        currentQuestion.numberRange?.max ?? 100,
                        currentQuestion.numberRange?.unit,
                      )}
                    </span>
                  </div>
                </div>
              ) : snapshot.reveal ? (
                <div className="space-y-5">
                  <div className="rounded-3xl border-2 border-emerald-400 bg-emerald-500/15 p-6 text-center">
                    <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">
                      Riktig svar
                    </p>
                    <p className="mt-1 font-mono text-4xl font-black text-white sm:text-6xl">
                      {formatNumberWithUnit(
                        snapshot.reveal.targetNumber ?? 0,
                        snapshot.reveal.unit,
                      )}
                    </p>
                  </div>

                  {(snapshot.reveal.numberGuesses ?? []).length > 0 ? (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {(snapshot.reveal.numberGuesses ?? []).map((entry) => (
                        <div
                          key={entry.playerId}
                          className={`flex items-center justify-between rounded-2xl border px-5 py-4 ${
                            entry.isWinner
                              ? "border-emerald-400 bg-emerald-500/20"
                              : "border-slate-800 bg-slate-900/70"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-2xl">{entry.avatar}</span>
                            <div>
                              <p className="font-bold text-white">
                                {entry.nickname}
                                {entry.isExact
                                  ? " 🎯"
                                  : entry.isWinner
                                    ? " 👑"
                                    : ""}
                              </p>
                              <p className="text-xs text-slate-400">
                                Avvik:{" "}
                                {formatNumberWithUnit(
                                  entry.diff,
                                  snapshot.reveal?.unit,
                                )}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-xl font-black text-white">
                              {formatNumberWithUnit(
                                entry.value,
                                snapshot.reveal?.unit,
                              )}
                            </p>
                            <p className="font-mono text-xs font-bold text-amber-300">
                              +{formatPoints(entry.pointsAwarded)} p
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-center text-slate-400">
                      Ingen tallsvar ble levert denne runden.
                    </p>
                  )}
                </div>
              ) : null
            ) : null}

            {/* FORMAT 3: FREE TEXT + AI JUDGE */}
            {currentQuestion.questionType === "free_text" ? (
              status === "question" ? (
                <div className="rounded-3xl border border-violet-400/30 bg-violet-500/10 p-8 text-center">
                  <p className="text-sm font-bold uppercase tracking-widest text-violet-300">
                    ✍️ Fritekst med AI-dommer
                  </p>
                  <p className="mt-2 text-lg text-slate-200">
                    Skriv svaret på mobilen — Gemini godtar små stavefeil og
                    synonymer!
                  </p>
                </div>
              ) : snapshot.reveal ? (
                <div className="space-y-5">
                  <div className="rounded-3xl border-2 border-emerald-400 bg-emerald-500/15 p-6 text-center">
                    <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">
                      Fasit
                    </p>
                    <p className="mt-1 text-3xl font-black text-white sm:text-5xl">
                      {snapshot.reveal.acceptedAnswers?.[0] ?? ""}
                    </p>
                    {(snapshot.reveal.acceptedAnswers?.length ?? 0) > 1 ? (
                      <p className="mt-1.5 text-sm text-emerald-200/80">
                        Også godkjent:{" "}
                        {snapshot.reveal.acceptedAnswers?.slice(1).join(", ")}
                      </p>
                    ) : null}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {(snapshot.reveal.freeTextEntries ?? []).map((entry) => (
                      <div
                        key={entry.playerId}
                        className={`flex items-center justify-between gap-3 rounded-2xl border px-5 py-4 ${
                          entry.isCorrect
                            ? "border-emerald-400/60 bg-emerald-500/15"
                            : "border-rose-500/40 bg-rose-950/25"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xl">{entry.avatar}</span>
                            <span className="font-bold text-white">
                              {entry.nickname}
                            </span>
                            <span className="text-xs font-semibold text-amber-300">
                              +{formatPoints(entry.pointsAwarded)} p
                            </span>
                          </div>
                          <p className="mt-1 text-lg font-bold text-slate-100">
                            «{entry.answerText}»
                          </p>
                          {entry.judgeReason ? (
                            <p className="text-xs text-slate-400">
                              AI-dommer: {entry.judgeReason}
                            </p>
                          ) : null}
                        </div>

                        {isAuthorized && !cinemaMode ? (
                          <button
                            type="button"
                            disabled={overridingPlayerId === entry.playerId}
                            onClick={() =>
                              handleOverrideFreeText(
                                currentQuestion.id,
                                entry.playerId,
                                !entry.isCorrect,
                              )
                            }
                            className="shrink-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-200 transition hover:border-amber-400"
                          >
                            {entry.isCorrect ? "Underkjenn" : "Godkjenn ✓"}
                          </button>
                        ) : (
                          <span className="text-2xl">
                            {entry.isCorrect ? "✅" : "❌"}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null
            ) : null}

            {/* FORMAT 4: BLUFF (FIBBAGE-STYLE) */}
            {currentQuestion.questionType === "bluff" ? (
              status === "question" ? (
                <div className="rounded-3xl border border-rose-400/35 bg-rose-500/10 p-8 text-center">
                  <p className="text-sm font-bold uppercase tracking-widest text-rose-300">
                    🎭 Fase 1 av 2 · Skriv din beste løgn!
                  </p>
                  <p className="mt-2 text-xl font-semibold text-white">
                    Dikt opp et troverdig falskt svar på mobilen. Hver spiller du
                    lurer gir deg +500 poeng!
                  </p>
                </div>
              ) : status === "bluff_vote" ? (
                <div className="space-y-4">
                  <p className="text-center text-sm font-bold uppercase tracking-widest text-rose-300">
                    🗳️ Fase 2 av 2 · Hvilket svar er EKTE? Stem på mobilen!
                  </p>
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    {(currentQuestion.bluffChoices ?? []).map((choice, idx) => (
                      <div
                        key={choice.id}
                        className="flex items-center gap-4 rounded-2xl border-2 border-slate-700 bg-slate-900/80 p-5"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 font-mono text-lg font-black text-rose-300">
                          {idx + 1}
                        </span>
                        <span className="text-xl font-bold text-white sm:text-2xl">
                          {choice.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : snapshot.reveal ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {(snapshot.reveal.bluffResults ?? []).map((choice) => (
                    <div
                      key={choice.id}
                      className={`rounded-2xl border-2 p-5 ${
                        choice.isReal
                          ? "border-emerald-400 bg-emerald-500/20 shadow-lg shadow-emerald-500/15"
                          : choice.voters.length > 0
                            ? "border-rose-400/60 bg-rose-500/15"
                            : "border-slate-800 bg-slate-900/50 opacity-75"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xl font-black text-white sm:text-2xl">
                          {choice.text}
                        </p>
                        <span
                          className={`shrink-0 rounded-full px-3 py-1 text-xs font-black uppercase ${
                            choice.isReal
                              ? "bg-emerald-400 text-slate-950"
                              : "bg-rose-500/30 text-rose-200"
                          }`}
                        >
                          {choice.isReal ? "✓ EKTE FASIT" : "🎭 BLØFF"}
                        </span>
                      </div>

                      {!choice.isReal && choice.authors.length > 0 ? (
                        <p className="mt-2 text-xs font-semibold text-rose-200">
                          Skrevet av:{" "}
                          {choice.authors
                            .map((a) => `${a.avatar} ${a.nickname}`)
                            .join(", ")}
                        </p>
                      ) : null}

                      {choice.voters.length > 0 ? (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-slate-400">
                            {choice.isReal ? "Traff blink:" : "Gikk på bløffen:"}
                          </span>
                          {choice.voters.map((v) => (
                            <span
                              key={v.id}
                              className="rounded-full bg-slate-950/80 px-2.5 py-0.5 text-xs font-semibold text-white"
                            >
                              {v.avatar} {v.nickname}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-3 text-xs text-slate-500">
                          Ingen stemte på denne
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : null
            ) : null}

            {/* Live AI Host Commentary Banner */}
            {status === "reveal" && snapshot.room.hostCommentary ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-400/35 bg-sky-500/10 p-5">
                <div className="flex items-start gap-3">
                  <span className="text-3xl">{personaMeta.emoji}</span>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-widest text-sky-300">
                      {personaMeta.label} kommenterer
                    </p>
                    <p className="mt-1 text-lg font-semibold text-white sm:text-xl">
                      «{snapshot.room.hostCommentary}»
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void triggerSpeak(snapshot.room.hostCommentary ?? "")
                  }
                  disabled={isSpeaking}
                  className="rounded-xl border border-sky-400/40 bg-slate-950/70 px-3.5 py-2 text-xs font-bold text-sky-200 hover:bg-sky-500/20 disabled:opacity-40"
                >
                  🎙️ {isSpeaking ? "Snakker …" : "Les høyt"}
                </button>
              </div>
            ) : null}

            {/* Fun fact on reveal */}
            {status === "reveal" && snapshot.reveal?.funFact ? (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-5">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
                  Visste du at …
                </p>
                <p className="mt-1 text-base text-amber-50 sm:text-lg">
                  {snapshot.reveal.funFact}
                </p>
              </div>
            ) : null}

            {/* Host controls (hidden in Kino mode) */}
            {isAuthorized && !cinemaMode ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                {/* Quick soundboard */}
                <div className="flex flex-wrap gap-1.5">
                  {(["drumroll", "applause", "buzzer", "airhorn"] as const).map(
                    (cue) => (
                      <button
                        key={cue}
                        type="button"
                        onClick={() => void handleSoundCue(cue)}
                        className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-amber-400/60 hover:text-white"
                      >
                        {SOUND_CUE_META[cue].emoji} {SOUND_CUE_META[cue].label}
                      </button>
                    ),
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {status === "question" ? (
                    currentQuestion.questionType === "bluff" ? (
                      <button
                        type="button"
                        onClick={() => handleAdvance("bluff_vote")}
                        disabled={isAdvancing}
                        className={`rounded-2xl px-7 py-4 text-lg font-black transition disabled:opacity-40 ${
                          allAnswered || timer.isExpired
                            ? "bg-rose-400 text-slate-950 shadow-lg shadow-rose-500/25 hover:bg-rose-300"
                            : "border border-slate-700 bg-slate-900 text-white hover:border-rose-400"
                        }`}
                      >
                        {isAdvancing
                          ? "Blander bløffer …"
                          : "Start bløff-avstemning →"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAdvance("reveal")}
                        disabled={isAdvancing}
                        className={`rounded-2xl px-7 py-4 text-lg font-black transition disabled:opacity-40 ${
                          allAnswered || timer.isExpired
                            ? "bg-amber-400 text-slate-950 shadow-lg shadow-amber-400/25 hover:bg-amber-300"
                            : "border border-slate-700 bg-slate-900 text-white hover:border-amber-400"
                        }`}
                      >
                        {isAdvancing
                          ? currentQuestion.questionType === "free_text"
                            ? "AI-dommer retter …"
                            : "Avslører …"
                          : allAnswered
                            ? "Alle har svart – vis fasit →"
                            : timer.isExpired
                              ? "Tiden er ute – vis fasit →"
                              : "Vis fasit nå →"}
                      </button>
                    )
                  ) : status === "bluff_vote" ? (
                    <button
                      type="button"
                      onClick={() => handleAdvance("reveal")}
                      disabled={isAdvancing}
                      className="rounded-2xl bg-amber-400 px-7 py-4 text-lg font-black text-slate-950 shadow-lg shadow-amber-400/25 transition hover:bg-amber-300 disabled:opacity-40"
                    >
                      {isAdvancing ? "Avslører bløffer …" : "Avslør bløffene! 🎭"}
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

            {isAuthorized && !cinemaMode ? (
              <div className="flex justify-center pt-4">
                <button
                  type="button"
                  onClick={() => handleAdvance("next")}
                  disabled={isAdvancing}
                  className="rounded-2xl bg-emerald-400 px-8 py-4 text-xl font-black text-slate-950 transition hover:bg-emerald-300 disabled:opacity-40"
                >
                  {isLastQuestion
                    ? "Avslutt og vis podium 🏆"
                    : "Neste spørsmål →"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* FINISHED / PODIUM + SUPERLATIVES */}
        {status === "finished" ? (
          <div className="mx-auto max-w-5xl space-y-10 text-center">
            <div>
              <p className="text-sm font-semibold uppercase tracking-widest text-amber-400">
                Quizen er ferdig!
              </p>
              <h1 className="mt-1 text-4xl font-black text-white sm:text-6xl">
                Podium 🏆
              </h1>
              {snapshot.room.hostCommentary ? (
                <p className="mx-auto mt-3 max-w-2xl text-lg text-sky-200">
                  {personaMeta.emoji} «{snapshot.room.hostCommentary}»
                </p>
              ) : null}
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

            {/* Kveldens kåringer (Superlatives) */}
            {snapshot.awards.length > 0 ? (
              <div className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-widest text-amber-300">
                  Kveldens kåringer
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {snapshot.awards.map((award) => (
                    <div
                      key={award.id}
                      className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 text-left"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-2xl">{award.emoji}</span>
                        <span className="rounded-full bg-amber-400/15 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-300">
                          {award.metric}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-black text-white">
                        {award.title}
                      </p>
                      <p className="text-xs text-slate-400">{award.subtitle}</p>
                      <div className="mt-3 flex items-center gap-2 border-t border-slate-800 pt-2.5 text-sm font-bold text-slate-100">
                        <span>{award.player.avatar}</span>
                        <span className="truncate">{award.player.nickname}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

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

            <div className="flex flex-wrap justify-center gap-4 pt-2">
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

      <footer className="relative z-20 flex items-center justify-between border-t border-slate-800/80 pt-4 text-xs text-slate-500">
        <span>Spillerlenke: /rom/{snapshot.room.code}</span>
        <span>{snapshot.players.length} spillere tilkoblet</span>
      </footer>
    </div>
  );
}

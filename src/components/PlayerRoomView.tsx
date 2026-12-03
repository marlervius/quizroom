"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useQuestionTimer } from "@/hooks/useQuestionTimer";
import {
  formatNumberWithUnit,
  formatPoints,
  OPTION_LETTERS,
  OPTION_STYLES,
  PLAYER_AVATARS,
  QUESTION_TYPE_META,
} from "@/lib/game/ui";
import {
  roomChannelName,
  type PublicPlayer,
  type RoomBroadcastPayload,
  type RoomSnapshot,
} from "@/types/quizrom";

interface PlayerRoomViewProps {
  roomCode: string;
}

export function PlayerRoomView({ roomCode }: PlayerRoomViewProps) {
  const normalizedCode = roomCode.toUpperCase();
  const storageKey = `quizrom:player:${normalizedCode}`;

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [connectionState, setConnectionState] = useState<
    "connecting" | "live" | "offline"
  >("connecting");

  // Join form state
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<string>(PLAYER_AVATARS[0]);
  const [isJoining, setIsJoining] = useState(false);

  // Format-specific answer inputs
  const [freeTextInput, setFreeTextInput] = useState("");
  const [bluffInput, setBluffInput] = useState("");
  const [numberDraft, setNumberDraft] = useState<{
    questionId: string;
    value: number;
  } | null>(null);

  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);
  const hasSubscribedOnceRef = useRef(false);

  const fetchSnapshot = useCallback(
    async (tokenOverride?: string | null) => {
      const tokenToUse =
        tokenOverride !== undefined ? tokenOverride : tokenRef.current;

      const headers: Record<string, string> = {};
      if (tokenToUse) {
        headers["x-player-token"] = tokenToUse;
      }

      try {
        const res = await fetch(`/api/rooms/${normalizedCode}`, {
          headers,
          cache: "no-store",
        });
        const data = (await res.json()) as RoomSnapshot & { error?: string };

        if (!res.ok) {
          setErrorMessage(data.error ?? "Fant ikke rommet.");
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
        setErrorMessage("Nettverksfeil. Sjekk tilkoblingen og prøv igjen.");
      } finally {
        setIsLoading(false);
      }
    },
    [normalizedCode],
  );

  // Initial load + seamless reconnect from localStorage
  useEffect(() => {
    const init = async () => {
      let savedToken: string | null = null;
      try {
        savedToken = localStorage.getItem(storageKey);
      } catch {
        savedToken = null;
      }
      tokenRef.current = savedToken;
      await fetchSnapshot(savedToken);
    };
    void init();
  }, [storageKey, fetchSnapshot]);

  // Subscribe to Realtime Broadcast + mobile visibilitychange/online auto-resync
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
        { event: "player_kicked" },
        (msg: { payload: RoomBroadcastPayload["player_kicked"] }) => {
          setSnapshot((prev) => {
            if (!prev) return prev;
            const wasMe = prev.me?.id === msg.payload.playerId;
            if (wasMe) {
              tokenRef.current = null;
              try {
                localStorage.removeItem(storageKey);
              } catch {
                // ignore
              }
              setErrorMessage("Du ble fjernet fra rommet av verten.");
              return { ...prev, players: msg.payload.players, me: null };
            }
            return { ...prev, players: msg.payload.players };
          });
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
        { event: "room_updated" },
        (msg: { payload: RoomBroadcastPayload["room_updated"] }) => {
          const payload = msg.payload;
          const serverMs = new Date(payload.serverNow).getTime();
          if (Number.isFinite(serverMs)) {
            setServerOffsetMs(serverMs - Date.now());
          }

          setSnapshot((prev) => {
            if (!prev) return prev;
            const isNewQuestion =
              payload.status === "question" &&
              payload.question?.id !== prev.currentQuestion?.id;

            if (isNewQuestion) {
              setFreeTextInput("");
              setBluffInput("");
              setErrorMessage(null);
            }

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
              myAnswer: isNewQuestion ? null : prev.myAnswer,
            };
          });

          // On reveal, fetch personal points + judge rationale (with small jitter to avoid thundering herd)
          if (payload.status === "reveal" && tokenRef.current) {
            const jitterMs = Math.floor(Math.random() * 220);
            window.setTimeout(() => {
              void fetchSnapshot();
            }, jitterMs);
          }
        },
      )
      .on(
        "broadcast",
        { event: "leaderboard_updated" },
        (msg: { payload: RoomBroadcastPayload["leaderboard_updated"] }) => {
          setSnapshot((prev) => {
            if (!prev) return prev;
            const nextMe = prev.me
              ? (msg.payload.players.find((p) => p.id === prev.me?.id) ??
                prev.me)
              : null;
            return {
              ...prev,
              players: msg.payload.players,
              me: nextMe,
            };
          });
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
          if (hasSubscribedOnceRef.current) {
            void fetchSnapshot();
          }
          hasSubscribedOnceRef.current = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionState("offline");
        }
      });

    // Mobile resilience: re-sync whenever player unlocks screen or regains network
    const onWake = () => {
      if (document.visibilityState === "visible") {
        void fetchSnapshot();
      }
    };
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [normalizedCode, storageKey, fetchSnapshot]);

  const status = snapshot?.room.status ?? "lobby";
  const currentQuestion = snapshot?.currentQuestion ?? null;

  const defaultNumberValue = useMemo(() => {
    if (
      currentQuestion?.questionType === "closest_number" &&
      currentQuestion.numberRange
    ) {
      const { min, max, step } = currentQuestion.numberRange;
      const mid = Math.round((min + max) / 2 / step) * step;
      return Math.min(Math.max(mid, min), max);
    }
    return 0;
  }, [currentQuestion]);

  const numberInput =
    currentQuestion && numberDraft?.questionId === currentQuestion.id
      ? numberDraft.value
      : defaultNumberValue;

  const setNumberInput = (value: number) => {
    if (!currentQuestion) return;
    setNumberDraft({ questionId: currentQuestion.id, value });
  };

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

  const myRank = useMemo(() => {
    if (!snapshot?.me) return null;
    const idx = sortedPlayers.findIndex((p) => p.id === snapshot.me?.id);
    return idx >= 0 ? idx + 1 : null;
  }, [snapshot, sortedPlayers]);

  const myAwards = useMemo(() => {
    if (!snapshot?.me) return [];
    return snapshot.awards.filter((a) => a.player.id === snapshot.me?.id);
  }, [snapshot]);

  async function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const trimmed = nickname.trim();
    if (!trimmed) {
      setErrorMessage("Skriv inn et kallenavn for å bli med.");
      return;
    }

    setIsJoining(true);
    try {
      const res = await fetch(`/api/rooms/${normalizedCode}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nickname: trimmed,
          avatar,
          sessionToken: tokenRef.current,
        }),
      });

      const data = (await res.json()) as {
        player?: PublicPlayer;
        sessionToken?: string;
        error?: string;
      };

      if (!res.ok || !data.player || !data.sessionToken) {
        setErrorMessage(data.error ?? "Kunne ikke bli med i rommet.");
        return;
      }

      try {
        localStorage.setItem(storageKey, data.sessionToken);
      } catch {
        // Ignore storage errors
      }
      tokenRef.current = data.sessionToken;
      await fetchSnapshot(data.sessionToken);
    } catch {
      setErrorMessage("Nettverksfeil. Prøv igjen.");
    } finally {
      setIsJoining(false);
    }
  }

  async function submitAnswerPayload(payload: Record<string, unknown>) {
    if (!currentQuestion || !tokenRef.current || isSubmittingAnswer) return;

    setErrorMessage(null);
    setIsSubmittingAnswer(true);

    try {
      const res = await fetch(`/api/rooms/${normalizedCode}/answer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-player-token": tokenRef.current,
        },
        body: JSON.stringify({
          questionId: currentQuestion.id,
          ...payload,
        }),
      });

      const data = (await res.json()) as {
        accepted?: boolean;
        phase?: string;
        choiceIndex?: number | null;
        answerText?: string | null;
        answerNumber?: number | null;
        bluffChoiceId?: string | null;
        bluffText?: string | null;
        error?: string;
      };

      if (!res.ok) {
        setErrorMessage(data.error ?? "Kunne ikke sende svaret.");
        return;
      }

      setSnapshot((prev) => {
        if (!prev) return prev;
        if (data.phase === "bluff_submit") {
          return {
            ...prev,
            myAnswer: {
              ...(prev.myAnswer ?? { questionId: currentQuestion.id }),
              questionId: currentQuestion.id,
              hasSubmittedBluff: true,
              bluffText: data.bluffText ?? bluffInput.trim(),
            },
          };
        }
        return {
          ...prev,
          myAnswer: {
            ...(prev.myAnswer ?? { questionId: currentQuestion.id }),
            questionId: currentQuestion.id,
            choiceIndex: data.choiceIndex ?? null,
            answerText: data.answerText ?? null,
            answerNumber: data.answerNumber ?? null,
            bluffChoiceId: data.bluffChoiceId ?? null,
          },
        };
      });
    } catch {
      setErrorMessage("Nettverksfeil ved innsending av svar.");
    } finally {
      setIsSubmittingAnswer(false);
    }
  }

  async function handleShareResult() {
    if (!snapshot?.me) return;
    const awardLine =
      myAwards.length > 0
        ? `\nUtmerkelser: ${myAwards.map((a) => `${a.emoji} ${a.title}`).join(", ")}`
        : "";
    const text = `🏆 Quizrom: ${snapshot.quiz.title}\n${snapshot.me.avatar} ${snapshot.me.nickname} tok #${myRank ?? "?"} av ${sortedPlayers.length} med ${formatPoints(snapshot.me.score)} poeng!${awardLine}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2200);
    } catch {
      // ignore
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-slate-300">
        Kobler til rom {normalizedCode} …
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-bold text-white">Fant ikke rommet</h1>
        <p className="mt-2 text-sm text-slate-300">
          {errorMessage ?? `Sjekk at romkoden ${normalizedCode} stemmer.`}
        </p>
        <Link
          href="/"
          className="mt-6 rounded-xl bg-amber-400 px-6 py-3 font-semibold text-slate-950"
        >
          Tilbake til forsiden
        </Link>
      </div>
    );
  }

  const me = snapshot.me;
  const myAns =
    currentQuestion && snapshot.myAnswer?.questionId === currentQuestion.id
      ? snapshot.myAnswer
      : null;

  const hasSubmittedBluff = Boolean(myAns?.hasSubmittedBluff);
  const hasLockedAnswer = Boolean(
    myAns &&
      (typeof myAns.choiceIndex === "number" ||
        typeof myAns.answerNumber === "number" ||
        Boolean(myAns.answerText) ||
        Boolean(myAns.bluffChoiceId)),
  );

  // Bugfix: derive immediate reveal status so correct players NEVER see a brief "Ikke denne gangen" flash!
  const revealFeedback = (() => {
    if (status !== "reveal" || !snapshot.reveal) return null;
    const rev = snapshot.reveal;
    if (!myAns || !hasLockedAnswer) {
      return {
        state: "no_answer" as const,
        pointsAwarded: myAns?.pointsAwarded ?? 0,
        fooledCount: myAns?.fooledCount ?? 0,
      };
    }

    if (typeof myAns.isCorrect === "boolean") {
      return {
        state: myAns.isCorrect ? ("correct" as const) : ("wrong" as const),
        pointsAwarded: myAns.pointsAwarded ?? 0,
        judgeReason: myAns.judgeReason ?? null,
        fooledCount: myAns.fooledCount ?? 0,
      };
    }

    // Immediate client derivation while fetchSnapshot() is in flight
    if (
      rev.questionType === "multiple_choice" &&
      typeof myAns.choiceIndex === "number" &&
      typeof rev.correctIndex === "number"
    ) {
      return {
        state:
          myAns.choiceIndex === rev.correctIndex
            ? ("correct" as const)
            : ("wrong" as const),
        pointsAwarded: null,
        judgeReason: null,
        fooledCount: 0,
      };
    }

    if (rev.questionType === "bluff" && myAns.bluffChoiceId && rev.bluffResults) {
      const picked = rev.bluffResults.find((c) => c.id === myAns.bluffChoiceId);
      if (picked) {
        return {
          state: picked.isReal ? ("correct" as const) : ("wrong" as const),
          pointsAwarded: null,
          judgeReason: null,
          fooledCount: 0,
        };
      }
    }

    return {
      state: "loading" as const,
      pointsAwarded: null,
      judgeReason: null,
      fooledCount: 0,
    };
  })();

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-between px-5 py-6">
      {/* Compact mobile header */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link href="/" className="text-sm font-bold text-amber-400">
            Quizrom
          </Link>
          <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-xs font-bold tracking-widest text-slate-200">
            {snapshot.room.code}
          </span>
          <span
            title={
              connectionState === "live"
                ? "Sanntid tilkoblet"
                : connectionState === "offline"
                  ? "Frakoblet – prøver på nytt"
                  : "Kobler til"
            }
            className={`h-2 w-2 rounded-full ${
              connectionState === "live"
                ? "bg-emerald-400"
                : connectionState === "offline"
                  ? "bg-rose-400"
                  : "bg-slate-400"
            }`}
          />
        </div>

        {me ? (
          <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
            <span>{me.avatar}</span>
            <span className="max-w-28 truncate">{me.nickname}</span>
            <span className="font-mono text-amber-300">
              {formatPoints(me.score)}p
            </span>
          </div>
        ) : null}
      </header>

      {errorMessage ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Main Mobile Controller Area */}
      <main className="my-auto py-6">
        {/* JOIN SCREEN */}
        {!me ? (
          <section className="rounded-3xl border border-slate-800 bg-slate-900/70 p-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-amber-400">
              {snapshot.quiz.title}
            </p>
            <h1 className="mt-1 text-2xl font-black text-white">
              Bli med i rom {snapshot.room.code}
            </h1>

            {status === "finished" ? (
              <p className="mt-4 text-sm text-slate-300">
                Denne quizen er allerede avsluttet.
              </p>
            ) : (
              <form onSubmit={handleJoin} className="mt-6 space-y-5">
                <div>
                  <label
                    htmlFor="player-nickname"
                    className="mb-1.5 block text-sm font-medium text-slate-200"
                  >
                    Kallenavn
                  </label>
                  <input
                    id="player-nickname"
                    type="text"
                    maxLength={24}
                    autoComplete="nickname"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="F.eks. QuizKongen"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-base text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <span className="mb-2 block text-sm font-medium text-slate-200">
                    Velg avatar
                  </span>
                  <div className="grid grid-cols-8 gap-1.5">
                    {PLAYER_AVATARS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => setAvatar(emoji)}
                        className={`flex h-10 items-center justify-center rounded-xl border text-xl transition ${
                          avatar === emoji
                            ? "scale-105 border-amber-400 bg-amber-400/20"
                            : "border-slate-800 bg-slate-950 hover:border-slate-600"
                        }`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isJoining || nickname.trim().length === 0}
                  className="w-full rounded-2xl bg-amber-400 py-4 text-lg font-black text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isJoining ? "Kobler til …" : "Bli med i quizen!"}
                </button>
              </form>
            )}
          </section>
        ) : null}

        {/* LOBBY WAITING */}
        {me && status === "lobby" ? (
          <section className="rounded-3xl border border-slate-800 bg-slate-900/70 p-8 text-center">
            <div className="text-6xl">{me.avatar}</div>
            <h1 className="mt-4 text-2xl font-black text-white">
              Du er inne, {me.nickname}!
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              Følg med på storskjermen – verten starter showet straks.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-950 px-4 py-1.5 text-xs font-semibold text-slate-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {snapshot.players.length} spillere klare i rommet
            </div>
          </section>
        ) : null}

        {/* QUESTION & BLUFF_VOTE ANSWERING */}
        {me && (status === "question" || status === "bluff_vote") && currentQuestion ? (
          <section className="space-y-5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <div className="flex items-center gap-2">
                <span>
                  {snapshot.room.currentQuestionIndex + 1}/
                  {snapshot.quiz.totalQuestions}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${QUESTION_TYPE_META[currentQuestion.questionType].badgeClass}`}
                >
                  {QUESTION_TYPE_META[currentQuestion.questionType].emoji}{" "}
                  {QUESTION_TYPE_META[currentQuestion.questionType].shortLabel}
                </span>
              </div>
              <span
                className={`font-mono text-base font-black ${
                  timer.remainingSec <= 5 ? "text-rose-400" : "text-amber-300"
                }`}
              >
                {timer.remainingSec}s
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-[width] duration-100 ${
                  timer.remainingSec <= 5 ? "bg-rose-500" : "bg-amber-400"
                }`}
                style={{ width: `${Math.round(timer.progress * 100)}%` }}
              />
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
              <h1 className="text-lg font-bold leading-snug text-white">
                {currentQuestion.prompt}
              </h1>
              {currentQuestion.questionType === "free_text" &&
              currentQuestion.freeTextHint ? (
                <p className="mt-2 text-xs text-violet-300">
                  Hint: {currentQuestion.freeTextHint}
                </p>
              ) : null}
            </div>

            {/* BLUFF PHASE 1: WRITE A LIE */}
            {currentQuestion.questionType === "bluff" &&
            status === "question" ? (
              hasSubmittedBluff ? (
                <div className="rounded-3xl border border-rose-400/35 bg-rose-500/10 p-7 text-center">
                  <p className="text-xs font-bold uppercase tracking-widest text-rose-300">
                    🎭 Bløff sendt inn!
                  </p>
                  <p className="mt-2 text-xl font-black text-white">
                    «{myAns?.bluffText}»
                  </p>
                  <p className="mt-3 text-sm text-slate-300">
                    Venter på at alle skal sende inn sine bløffer …
                  </p>
                </div>
              ) : timer.isExpired ? (
                <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-7 text-center">
                  <p className="text-xl font-bold text-slate-200">
                    Tiden er ute!
                  </p>
                  <p className="mt-2 text-sm text-slate-400">
                    Straks klar for avstemning …
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!bluffInput.trim()) return;
                    void submitAnswerPayload({ bluffText: bluffInput.trim() });
                  }}
                  className="space-y-3"
                >
                  <input
                    type="text"
                    maxLength={80}
                    value={bluffInput}
                    onChange={(e) => setBluffInput(e.target.value)}
                    placeholder={
                      currentQuestion.bluffPlaceholder ??
                      "Skriv en troverdig løgn …"
                    }
                    className="w-full rounded-2xl border border-rose-400/40 bg-slate-950 px-4 py-4 text-base text-white placeholder:text-slate-500 focus:border-rose-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isSubmittingAnswer || !bluffInput.trim()}
                    className="w-full rounded-2xl bg-rose-500 py-4 text-lg font-black text-white transition hover:bg-rose-400 disabled:opacity-40"
                  >
                    {isSubmittingAnswer ? "Sender …" : "Send inn bløff 🎭"}
                  </button>
                </form>
              )
            ) : hasLockedAnswer ? (
              <div className="rounded-3xl border border-amber-400/30 bg-amber-400/10 p-7 text-center">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
                  Svar låst
                </p>
                <p className="mt-2 text-xl font-black text-white">
                  {currentQuestion.questionType === "multiple_choice" &&
                  currentQuestion.options
                    ? `${OPTION_LETTERS[myAns?.choiceIndex ?? 0]}: ${currentQuestion.options[myAns?.choiceIndex ?? 0]}`
                    : currentQuestion.questionType === "closest_number" &&
                        typeof myAns?.answerNumber === "number"
                      ? formatNumberWithUnit(
                          myAns.answerNumber,
                          currentQuestion.numberRange?.unit,
                        )
                      : currentQuestion.questionType === "free_text"
                        ? `«${myAns?.answerText}»`
                        : (currentQuestion.bluffChoices?.find(
                            (c) => c.id === myAns?.bluffChoiceId,
                          )?.text ?? "Stemme registrert")}
                </p>
                <p className="mt-3 text-sm text-slate-300">
                  Venter på at verten skal avsløre fasit …
                </p>
              </div>
            ) : timer.isExpired ? (
              <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-7 text-center">
                <p className="text-xl font-bold text-slate-200">
                  Tiden er ute!
                </p>
                <p className="mt-2 text-sm text-slate-400">
                  Venter på fasit fra verten …
                </p>
              </div>
            ) : currentQuestion.questionType === "multiple_choice" &&
              currentQuestion.options ? (
              <div className="grid gap-3">
                {currentQuestion.options.map((optionText, idx) => {
                  const style = OPTION_STYLES[idx];
                  return (
                    <button
                      key={OPTION_LETTERS[idx]}
                      type="button"
                      onClick={() => submitAnswerPayload({ choiceIndex: idx })}
                      disabled={isSubmittingAnswer}
                      className={`flex items-center gap-3.5 rounded-2xl border px-4 py-4 text-left font-bold shadow-md transition disabled:opacity-50 ${style.button}`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/20 font-mono text-base font-black">
                        {OPTION_LETTERS[idx]}
                      </span>
                      <span className="text-base leading-snug">
                        {optionText}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : currentQuestion.questionType === "closest_number" &&
              currentQuestion.numberRange ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitAnswerPayload({ answerNumber: numberInput });
                }}
                className="space-y-4 rounded-3xl border border-amber-400/30 bg-slate-900/70 p-5"
              >
                <div className="text-center">
                  <p className="text-xs font-semibold uppercase tracking-widest text-amber-300">
                    Ditt gjett
                  </p>
                  <p className="mt-1 font-mono text-4xl font-black text-white">
                    {formatNumberWithUnit(
                      numberInput,
                      currentQuestion.numberRange.unit,
                    )}
                  </p>
                </div>

                <input
                  type="range"
                  min={currentQuestion.numberRange.min}
                  max={currentQuestion.numberRange.max}
                  step={currentQuestion.numberRange.step}
                  value={numberInput}
                  onChange={(e) => setNumberInput(Number(e.target.value))}
                  className="h-3 w-full cursor-pointer accent-amber-400"
                />

                <div className="flex items-center justify-between font-mono text-xs text-slate-400">
                  <span>
                    {formatNumberWithUnit(
                      currentQuestion.numberRange.min,
                      currentQuestion.numberRange.unit,
                    )}
                  </span>
                  <span>
                    {formatNumberWithUnit(
                      currentQuestion.numberRange.max,
                      currentQuestion.numberRange.unit,
                    )}
                  </span>
                </div>

                <input
                  type="number"
                  step="any"
                  min={currentQuestion.numberRange.min}
                  max={currentQuestion.numberRange.max}
                  value={numberInput}
                  onChange={(e) => setNumberInput(Number(e.target.value))}
                  aria-label="Skriv inn eksakt tall"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-center font-mono text-lg font-bold text-white"
                />

                <button
                  type="submit"
                  disabled={isSubmittingAnswer}
                  className="w-full rounded-2xl bg-amber-400 py-4 text-lg font-black text-slate-950 transition hover:bg-amber-300 disabled:opacity-40"
                >
                  {isSubmittingAnswer ? "Sender …" : "Lås inn gjett 📏"}
                </button>
              </form>
            ) : currentQuestion.questionType === "free_text" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!freeTextInput.trim()) return;
                  void submitAnswerPayload({
                    answerText: freeTextInput.trim(),
                  });
                }}
                className="space-y-3"
              >
                <input
                  type="text"
                  maxLength={100}
                  value={freeTextInput}
                  onChange={(e) => setFreeTextInput(e.target.value)}
                  placeholder="Skriv svaret ditt her …"
                  className="w-full rounded-2xl border border-violet-400/40 bg-slate-950 px-4 py-4 text-base text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSubmittingAnswer || !freeTextInput.trim()}
                  className="w-full rounded-2xl bg-violet-500 py-4 text-lg font-black text-white transition hover:bg-violet-400 disabled:opacity-40"
                >
                  {isSubmittingAnswer ? "Sender …" : "Send svar ✍️"}
                </button>
              </form>
            ) : currentQuestion.questionType === "bluff" &&
              status === "bluff_vote" ? (
              <div className="space-y-2.5">
                <p className="text-center text-xs font-bold uppercase tracking-widest text-rose-300">
                  🗳️ Finn det EKTE svaret!
                </p>
                {(currentQuestion.bluffChoices ?? []).map((choice) => {
                  const isOwnBluff =
                    choice.isMine ||
                    (Boolean(myAns?.bluffText) &&
                      choice.text.trim().toLowerCase() ===
                        myAns?.bluffText?.trim().toLowerCase());
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      disabled={isSubmittingAnswer || isOwnBluff}
                      onClick={() =>
                        submitAnswerPayload({ bluffChoiceId: choice.id })
                      }
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-4 text-left font-bold transition ${
                        isOwnBluff
                          ? "cursor-not-allowed border-slate-800 bg-slate-900/40 text-slate-500"
                          : "border-slate-700 bg-slate-900 text-white hover:border-amber-400 active:scale-[0.98]"
                      }`}
                    >
                      <span className="text-base">{choice.text}</span>
                      {isOwnBluff ? (
                        <span className="shrink-0 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[10px] font-bold text-rose-300">
                          Din bløff
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* REVEAL FEEDBACK */}
        {me && status === "reveal" && snapshot.reveal && revealFeedback ? (
          <section className="space-y-4">
            <div
              className={`rounded-3xl border p-7 text-center ${
                revealFeedback.state === "correct"
                  ? "border-emerald-400/60 bg-emerald-500/20"
                  : revealFeedback.state === "wrong"
                    ? "border-rose-500/50 bg-rose-500/15"
                    : "border-slate-700 bg-slate-900/70"
              }`}
            >
              {revealFeedback.state === "loading" ? (
                <>
                  <p className="text-3xl">⚖️</p>
                  <h1 className="mt-2 text-2xl font-black text-white">
                    Sjekker resultatet …
                  </h1>
                </>
              ) : revealFeedback.state === "correct" ? (
                <>
                  <p className="text-4xl">🎉</p>
                  <h1 className="mt-2 text-3xl font-black text-emerald-300">
                    {snapshot.reveal.questionType === "closest_number"
                      ? "Nærmest fasit!"
                      : snapshot.reveal.questionType === "bluff"
                        ? "Du fant sannheten!"
                        : "Riktig!"}
                  </h1>
                  {revealFeedback.pointsAwarded !== null ? (
                    <p className="mt-1 font-mono text-xl font-bold text-white">
                      +{formatPoints(revealFeedback.pointsAwarded)} poeng
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-emerald-200">
                      Henter poengsum …
                    </p>
                  )}
                  {revealFeedback.judgeReason ? (
                    <p className="mt-1.5 text-xs text-emerald-200">
                      {revealFeedback.judgeReason}
                    </p>
                  ) : null}
                  {me.streak >= 2 ? (
                    <p className="mt-2 inline-block rounded-full bg-amber-400/20 px-3 py-1 text-xs font-bold text-amber-300">
                      🔥 {me.streak} på rad!
                    </p>
                  ) : null}
                </>
              ) : revealFeedback.state === "wrong" ? (
                <>
                  <p className="text-4xl">😅</p>
                  <h1 className="mt-2 text-2xl font-black text-rose-300">
                    Ikke denne gangen
                  </h1>
                  {revealFeedback.pointsAwarded &&
                  revealFeedback.pointsAwarded > 0 ? (
                    <p className="mt-1 font-mono text-lg font-bold text-amber-300">
                      +{formatPoints(revealFeedback.pointsAwarded)} bonuspoeng!
                    </p>
                  ) : null}
                  {revealFeedback.judgeReason ? (
                    <p className="mt-1 text-xs text-rose-200">
                      {revealFeedback.judgeReason}
                    </p>
                  ) : null}
                  <p className="mt-2 text-sm text-slate-200">
                    Fasit:{" "}
                    <span className="font-bold text-white">
                      {snapshot.reveal.questionType === "multiple_choice" &&
                      typeof snapshot.reveal.correctIndex === "number"
                        ? `${OPTION_LETTERS[snapshot.reveal.correctIndex]}: ${currentQuestion?.options?.[snapshot.reveal.correctIndex] ?? ""}`
                        : snapshot.reveal.questionType === "closest_number"
                          ? formatNumberWithUnit(
                              snapshot.reveal.targetNumber ?? 0,
                              snapshot.reveal.unit,
                            )
                          : snapshot.reveal.questionType === "free_text"
                            ? (snapshot.reveal.acceptedAnswers?.[0] ?? "")
                            : (snapshot.reveal.realAnswer ?? "")}
                    </span>
                  </p>
                </>
              ) : (
                <>
                  <p className="text-4xl">⏱️</p>
                  <h1 className="mt-2 text-2xl font-black text-slate-200">
                    Ingen svar registrert
                  </h1>
                </>
              )}

              {(revealFeedback.fooledCount ?? 0) > 0 ? (
                <p className="mt-3 inline-block rounded-full bg-rose-500/25 px-3.5 py-1 text-xs font-bold text-rose-200">
                  🎭 Du lurte {revealFeedback.fooledCount} spiller
                  {revealFeedback.fooledCount === 1 ? "" : "e"}!
                </p>
              ) : null}
            </div>

            {snapshot.reveal.funFact ? (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
                <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
                  Fun fact
                </p>
                <p className="mt-1 text-sm text-amber-50">
                  {snapshot.reveal.funFact}
                </p>
              </div>
            ) : null}

            <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm">
              <span className="text-slate-400">Din poengsum</span>
              <span className="font-mono font-bold text-amber-300">
                {formatPoints(me.score)} p
                {myRank ? ` · #${myRank}` : ""}
              </span>
            </div>
          </section>
        ) : null}

        {/* LEADERBOARD & FINISHED */}
        {me && (status === "leaderboard" || status === "finished") ? (
          <section className="space-y-5">
            <div className="rounded-3xl border border-amber-400/40 bg-amber-400/10 p-6 text-center">
              <p className="text-4xl">
                {status === "finished" && myRank === 1
                  ? "🏆"
                  : status === "finished" && myRank && myRank <= 3
                    ? "🏅"
                    : me.avatar}
              </p>
              <p className="mt-2 text-xs font-bold uppercase tracking-widest text-amber-300">
                {status === "finished" ? "Sluttresultat" : "Din plassering"}
              </p>
              <h1 className="mt-1 text-3xl font-black text-white">
                {myRank ? `#${myRank} av ${sortedPlayers.length}` : me.nickname}
              </h1>
              <p className="mt-1 font-mono text-xl font-bold text-amber-300">
                {formatPoints(me.score)} poeng
              </p>
              {me.streak >= 2 ? (
                <p className="mt-2 text-xs font-semibold text-amber-200">
                  🔥 {me.streak} på rad
                </p>
              ) : null}
              {status === "finished" && myAwards.length > 0 ? (
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {myAwards.map((a) => (
                    <span
                      key={a.id}
                      className="rounded-full border border-amber-400/40 bg-slate-950/70 px-3 py-1 text-xs font-bold text-amber-200"
                    >
                      {a.emoji} {a.title}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Topp {Math.min(5, sortedPlayers.length)}
              </p>
              {sortedPlayers.slice(0, 5).map((player, idx) => (
                <div
                  key={player.id}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm ${
                    player.id === me.id
                      ? "border-amber-400/60 bg-amber-400/10"
                      : "border-slate-800 bg-slate-900/60"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 font-mono text-xs font-bold text-slate-400">
                      #{idx + 1}
                    </span>
                    <span className="text-lg">{player.avatar}</span>
                    <span className="font-semibold text-white">
                      {player.nickname}
                    </span>
                  </div>
                  <span className="font-mono font-bold text-amber-300">
                    {formatPoints(player.score)} p
                  </span>
                </div>
              ))}
            </div>

            {status === "finished" ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleShareResult}
                  className="w-full rounded-2xl bg-amber-400 py-3.5 text-sm font-black text-slate-950 transition hover:bg-amber-300"
                >
                  {copiedShare
                    ? "✓ Resultatkort kopiert!"
                    : "📤 Kopier resultatkort"}
                </button>
                <Link
                  href="/"
                  className="block w-full rounded-2xl border border-slate-700 bg-slate-900 py-3.5 text-center text-sm font-bold text-white transition hover:border-amber-400"
                >
                  Tilbake til forsiden
                </Link>
              </div>
            ) : (
              <p className="text-center text-xs text-slate-400">
                Gjør deg klar – neste spørsmål kommer snart …
              </p>
            )}
          </section>
        ) : null}
      </main>

      <footer className="text-center text-[11px] text-slate-500">
        Ingen konto kreves · Økten lagres lokalt for reconnect
      </footer>
    </div>
  );
}

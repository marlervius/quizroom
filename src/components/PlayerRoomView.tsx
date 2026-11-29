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
  formatPoints,
  OPTION_LETTERS,
  OPTION_STYLES,
  PLAYER_AVATARS,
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

  // Join form state
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState<string>(PLAYER_AVATARS[0]);
  const [isJoining, setIsJoining] = useState(false);

  // Answer submission state
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);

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

  // Subscribe to Realtime Broadcast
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
              myAnswer: isNewQuestion ? null : prev.myAnswer,
            };
          });

          // On reveal, re-fetch personal answer result (pointsAwarded + updated score/streak)
          if (payload.status === "reveal" && tokenRef.current) {
            void fetchSnapshot();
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
          void fetchSnapshot();
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [normalizedCode, fetchSnapshot]);

  const status = snapshot?.room.status ?? "lobby";
  const currentQuestion = snapshot?.currentQuestion ?? null;

  const timer = useQuestionTimer(
    snapshot?.room.questionStartedAt ?? null,
    currentQuestion?.timeLimitSec ?? 20,
    serverOffsetMs,
    status === "question",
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

  async function handleSubmitAnswer(choiceIndex: number) {
    if (
      !currentQuestion ||
      !tokenRef.current ||
      isSubmittingAnswer ||
      snapshot?.myAnswer?.questionId === currentQuestion.id
    ) {
      return;
    }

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
          choiceIndex,
        }),
      });

      const data = (await res.json()) as {
        accepted?: boolean;
        questionId?: string;
        choiceIndex?: number;
        error?: string;
      };

      if (!res.ok) {
        setErrorMessage(data.error ?? "Kunne ikke sende svaret.");
        return;
      }

      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              myAnswer: {
                questionId: currentQuestion.id,
                choiceIndex,
              },
            }
          : prev,
      );
    } catch {
      setErrorMessage("Nettverksfeil ved innsending av svar.");
    } finally {
      setIsSubmittingAnswer(false);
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
  const hasAnsweredCurrent =
    Boolean(currentQuestion) &&
    snapshot.myAnswer?.questionId === currentQuestion?.id;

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
                            ? "border-amber-400 bg-amber-400/20 scale-105"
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
              Følg med på storskjermen – verten starter quizen straks.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-950 px-4 py-1.5 text-xs font-semibold text-slate-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {snapshot.players.length} spillere klare i rommet
            </div>
          </section>
        ) : null}

        {/* QUESTION ANSWERING */}
        {me && status === "question" && currentQuestion ? (
          <section className="space-y-5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>
                Spørsmål {snapshot.room.currentQuestionIndex + 1} av{" "}
                {snapshot.quiz.totalQuestions}
              </span>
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
            </div>

            {hasAnsweredCurrent ? (
              <div className="rounded-3xl border border-amber-400/30 bg-amber-400/10 p-7 text-center">
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">
                  Svar låst
                </p>
                <p className="mt-2 text-xl font-black text-white">
                  {OPTION_LETTERS[snapshot.myAnswer?.choiceIndex ?? 0]}:{" "}
                  {
                    currentQuestion.options[
                      snapshot.myAnswer?.choiceIndex ?? 0
                    ]
                  }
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
            ) : (
              <div className="grid gap-3">
                {currentQuestion.options.map((optionText, idx) => {
                  const style = OPTION_STYLES[idx];
                  return (
                    <button
                      key={OPTION_LETTERS[idx]}
                      type="button"
                      onClick={() => handleSubmitAnswer(idx)}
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
            )}
          </section>
        ) : null}

        {/* REVEAL FEEDBACK */}
        {me && status === "reveal" && snapshot.reveal ? (
          <section className="space-y-4">
            <div
              className={`rounded-3xl border p-7 text-center ${
                snapshot.myAnswer?.isCorrect
                  ? "border-emerald-400/60 bg-emerald-500/20"
                  : snapshot.myAnswer
                    ? "border-rose-500/50 bg-rose-500/15"
                    : "border-slate-700 bg-slate-900/70"
              }`}
            >
              {snapshot.myAnswer?.isCorrect ? (
                <>
                  <p className="text-4xl">🎉</p>
                  <h1 className="mt-2 text-3xl font-black text-emerald-300">
                    Riktig!
                  </h1>
                  <p className="mt-1 font-mono text-xl font-bold text-white">
                    +{formatPoints(snapshot.myAnswer.pointsAwarded ?? 0)} poeng
                  </p>
                  {me.streak >= 2 ? (
                    <p className="mt-2 inline-block rounded-full bg-amber-400/20 px-3 py-1 text-xs font-bold text-amber-300">
                      🔥 {me.streak} på rad!
                    </p>
                  ) : null}
                </>
              ) : snapshot.myAnswer ? (
                <>
                  <p className="text-4xl">😅</p>
                  <h1 className="mt-2 text-2xl font-black text-rose-300">
                    Ikke denne gangen
                  </h1>
                  <p className="mt-2 text-sm text-slate-200">
                    Riktig svar var{" "}
                    <span className="font-bold text-white">
                      {OPTION_LETTERS[snapshot.reveal.correctIndex]}:{" "}
                      {currentQuestion?.options[snapshot.reveal.correctIndex]}
                    </span>
                  </p>
                </>
              ) : (
                <>
                  <p className="text-4xl">⏱️</p>
                  <h1 className="mt-2 text-2xl font-black text-slate-200">
                    Ingen svar registrert
                  </h1>
                  <p className="mt-2 text-sm text-slate-300">
                    Riktig svar var{" "}
                    <span className="font-bold text-white">
                      {OPTION_LETTERS[snapshot.reveal.correctIndex]}:{" "}
                      {currentQuestion?.options[snapshot.reveal.correctIndex]}
                    </span>
                  </p>
                </>
              )}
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
              <Link
                href="/"
                className="block w-full rounded-2xl border border-slate-700 bg-slate-900 py-3.5 text-center text-sm font-bold text-white transition hover:border-amber-400"
              >
                Tilbake til forsiden
              </Link>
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

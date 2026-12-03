"use client";

import { useEffect, useState } from "react";

interface QuestionTimerResult {
  remainingSec: number;
  progress: number;
  isExpired: boolean;
}

function computeRemainingMs(
  questionStartedAt: string | null,
  timeLimitSec: number,
  serverOffsetMs: number,
): number {
  const safeLimit = Math.max(timeLimitSec, 1);
  if (!questionStartedAt) return safeLimit * 1000;
  const startedMs = new Date(questionStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return safeLimit * 1000;
  const estimatedServerNow = Date.now() + serverOffsetMs;
  const elapsedMs = Math.max(0, estimatedServerNow - startedMs);
  return Math.max(0, safeLimit * 1000 - elapsedMs);
}

export function useQuestionTimer(
  questionStartedAt: string | null,
  timeLimitSec: number,
  serverOffsetMs: number,
  isActive: boolean,
): QuestionTimerResult {
  const timerKey = `${questionStartedAt ?? ""}:${timeLimitSec}`;
  const [tickState, setTickState] = useState<{ key: string; ms: number }>(() => ({
    key: timerKey,
    ms: isActive
      ? computeRemainingMs(questionStartedAt, timeLimitSec, serverOffsetMs)
      : 0,
  }));

  useEffect(() => {
    if (!isActive || !questionStartedAt) {
      return;
    }

    const update = () => {
      setTickState({
        key: timerKey,
        ms: computeRemainingMs(questionStartedAt, timeLimitSec, serverOffsetMs),
      });
    };

    update();
    const interval = window.setInterval(update, 100);
    return () => window.clearInterval(interval);
  }, [isActive, questionStartedAt, timeLimitSec, serverOffsetMs, timerKey]);

  // Prevents a 1-frame stale 0ms / isExpired flash when switching to a new question
  const currentRemainingMs = !isActive
    ? 0
    : tickState.key === timerKey
      ? tickState.ms
      : computeRemainingMs(questionStartedAt, timeLimitSec, serverOffsetMs);

  const totalMs = Math.max(timeLimitSec * 1000, 1000);
  const progress = Math.max(0, Math.min(1, currentRemainingMs / totalMs));
  const remainingSec = Math.ceil(currentRemainingMs / 1000);

  return {
    remainingSec,
    progress,
    isExpired: isActive && currentRemainingMs <= 0,
  };
}

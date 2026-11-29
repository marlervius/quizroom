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
  if (!questionStartedAt) return timeLimitSec * 1000;
  const startedMs = new Date(questionStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return timeLimitSec * 1000;
  const estimatedServerNow = Date.now() + serverOffsetMs;
  const elapsedMs = Math.max(0, estimatedServerNow - startedMs);
  return Math.max(0, timeLimitSec * 1000 - elapsedMs);
}

export function useQuestionTimer(
  questionStartedAt: string | null,
  timeLimitSec: number,
  serverOffsetMs: number,
  isActive: boolean,
): QuestionTimerResult {
  const [remainingMs, setRemainingMs] = useState(() =>
    isActive
      ? computeRemainingMs(questionStartedAt, timeLimitSec, serverOffsetMs)
      : 0,
  );

  useEffect(() => {
    if (!isActive || !questionStartedAt) {
      return;
    }

    const update = () => {
      setRemainingMs(
        computeRemainingMs(questionStartedAt, timeLimitSec, serverOffsetMs),
      );
    };

    update();
    const interval = window.setInterval(update, 100);
    return () => window.clearInterval(interval);
  }, [isActive, questionStartedAt, timeLimitSec, serverOffsetMs]);

  const effectiveRemainingMs = isActive ? remainingMs : 0;
  const totalMs = Math.max(timeLimitSec * 1000, 1000);
  const progress = Math.max(0, Math.min(1, effectiveRemainingMs / totalMs));
  const remainingSec = Math.ceil(effectiveRemainingMs / 1000);

  return {
    remainingSec,
    progress,
    isExpired: isActive && effectiveRemainingMs <= 0,
  };
}

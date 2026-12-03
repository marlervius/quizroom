import { NextResponse } from "next/server";

interface BucketEntry {
  timestamps: number[];
}

const buckets = new Map<string, BucketEntry>();
let lastPruneMs = Date.now();

function pruneOldBuckets(nowMs: number, maxWindowMs: number) {
  if (nowMs - lastPruneMs < 60_000) return;
  lastPruneMs = nowMs;
  for (const [key, entry] of buckets.entries()) {
    entry.timestamps = entry.timestamps.filter((t) => nowMs - t < maxWindowMs);
    if (entry.timestamps.length === 0) {
      buckets.delete(key);
    }
  }
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

export interface RateLimitOptions {
  bucket: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function checkRateLimit(
  identifier: string,
  options: RateLimitOptions,
): RateLimitResult {
  const nowMs = Date.now();
  pruneOldBuckets(nowMs, Math.max(options.windowMs, 300_000));

  const key = `${options.bucket}:${identifier}`;
  const entry = buckets.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter(
    (ts) => nowMs - ts < options.windowMs,
  );

  if (entry.timestamps.length >= options.limit) {
    const oldest = entry.timestamps[0] ?? nowMs;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + options.windowMs - nowMs) / 1000),
    );
    buckets.set(key, entry);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec,
    };
  }

  entry.timestamps.push(nowMs);
  buckets.set(key, entry);

  return {
    allowed: true,
    remaining: Math.max(0, options.limit - entry.timestamps.length),
    retryAfterSec: 0,
  };
}

export function enforceRateLimit(
  request: Request,
  options: RateLimitOptions,
  customMessage?: string,
): NextResponse | null {
  const ip = getClientIp(request);
  const result = checkRateLimit(ip, options);

  if (!result.allowed) {
    return NextResponse.json(
      {
        error:
          customMessage ??
          `For mange forespørsler akkurat nå. Prøv igjen om ${result.retryAfterSec} sekunder.`,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(result.retryAfterSec),
        },
      },
    );
  }

  return null;
}

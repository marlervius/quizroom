"use client";

import type { SoundCue } from "@/types/quizrom";

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType = "sine",
  volume = 0.14,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(
    volume,
    ctx.currentTime + startOffset + 0.015,
  );
  gain.gain.exponentialRampToValueAtTime(
    0.0001,
    ctx.currentTime + startOffset + duration,
  );

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

function createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

export function playJoinPop() {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 523.25, 0, 0.09, "triangle", 0.12);
  playTone(ctx, 783.99, 0.06, 0.12, "triangle", 0.12);
}

export function playCountdownTick(urgent: boolean) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (urgent) {
    playTone(ctx, 880, 0, 0.08, "square", 0.09);
    playTone(ctx, 660, 0.08, 0.06, "triangle", 0.06);
  } else {
    playTone(ctx, 520, 0, 0.05, "sine", 0.06);
  }
}

export function playRevealFanfare() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((freq, idx) => {
    playTone(ctx, freq, idx * 0.065, 0.28, "triangle", 0.14);
  });
}

export function playPodiumFanfare() {
  const ctx = getAudioContext();
  if (!ctx) return;
  const melody: Array<[number, number, number]> = [
    [523.25, 0, 0.16],
    [659.25, 0.14, 0.16],
    [783.99, 0.28, 0.16],
    [1046.5, 0.44, 0.48],
    [783.99, 0.44, 0.48],
    [523.25, 0.44, 0.48],
  ];
  for (const [freq, start, dur] of melody) {
    playTone(ctx, freq, start, dur, "triangle", 0.14);
  }
}

export function playSoundCue(cue: SoundCue) {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (cue === "drumroll") {
    const noiseBuffer = createNoiseBuffer(ctx, 1.5);
    for (let i = 0; i < 18; i++) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1100 + i * 40;
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.075;
      const peak = 0.04 + (i / 18) * 0.14;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t);
      src.stop(t + 0.07);
    }
    // Final cymbal hit
    playTone(ctx, 523.25, 1.38, 0.35, "triangle", 0.15);
    return;
  }

  if (cue === "applause") {
    const noiseBuffer = createNoiseBuffer(ctx, 1.8);
    for (let i = 0; i < 12; i++) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1400 + (i % 4) * 350;
      filter.Q.value = 1.2;
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.1;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t);
      src.stop(t + 0.28);
    }
    return;
  }

  if (cue === "buzzer") {
    playTone(ctx, 145, 0, 0.45, "sawtooth", 0.16);
    playTone(ctx, 138, 0.02, 0.45, "square", 0.1);
    return;
  }

  if (cue === "airhorn") {
    const hits = [0, 0.16, 0.34];
    hits.forEach((offset, idx) => {
      const dur = idx === 2 ? 0.48 : 0.13;
      playTone(ctx, 466.16, offset, dur, "sawtooth", 0.12);
      playTone(ctx, 587.33, offset, dur, "sawtooth", 0.12);
      playTone(ctx, 698.46, offset, dur, "triangle", 0.14);
    });
  }
}

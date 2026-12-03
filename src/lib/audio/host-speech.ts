"use client";

import type { HostPersona } from "@/types/quizrom";

let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;

export function stopHostSpeech() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakBrowserFallback(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "nb-NO";
    utterance.rate = 1.03;
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    window.speechSynthesis.speak(utterance);
  });
}

/**
 * Speaks text as the AI host using Gemini 3.8 TTS via /api/rooms/[kode]/host-voice
 * when hostSecret is available, falling back gracefully to browser Web Speech.
 */
export async function speakAsHost(params: {
  roomCode: string;
  hostSecret?: string;
  text: string;
  persona: HostPersona;
}): Promise<void> {
  const cleaned = params.text.trim();
  if (!cleaned) return;

  stopHostSpeech();

  if (params.hostSecret) {
    try {
      const res = await fetch(`/api/rooms/${params.roomCode}/host-voice`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-host-secret": params.hostSecret,
        },
        body: JSON.stringify({
          text: cleaned,
          persona: params.persona,
        }),
      });

      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        activeObjectUrl = url;
        const audio = new Audio(url);
        activeAudio = audio;
        await audio.play();
        audio.onended = () => {
          if (activeObjectUrl === url) {
            URL.revokeObjectURL(url);
            activeObjectUrl = null;
          }
          if (activeAudio === audio) {
            activeAudio = null;
          }
        };
        return;
      }
    } catch {
      // Fall through to browser speech fallback
    }
  }

  await speakBrowserFallback(cleaned);
}

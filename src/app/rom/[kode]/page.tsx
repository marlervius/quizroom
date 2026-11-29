import type { Metadata } from "next";
import { Suspense } from "react";
import { PlayerRoomView } from "@/components/PlayerRoomView";

export const metadata: Metadata = {
  title: "Spillerkontroller",
};

async function PlayerRoomLoader({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  const { kode } = await params;
  return <PlayerRoomView roomCode={kode} />;
}

export default function PlayerRoomPage({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center text-sm text-slate-400">
          Kobler til rom …
        </main>
      }
    >
      <PlayerRoomLoader params={params} />
    </Suspense>
  );
}

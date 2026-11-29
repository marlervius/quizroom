import type { Metadata } from "next";
import { Suspense } from "react";
import { HostRoomView } from "@/components/HostRoomView";

export const metadata: Metadata = {
  title: "Vertsvisning",
};

async function HostRoomLoader({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  const { kode } = await params;
  return <HostRoomView roomCode={kode} />;
}

export default function HostRoomPage({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center text-lg text-slate-400">
          Laster storskjermvisning …
        </main>
      }
    >
      <HostRoomLoader params={params} />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { HostRemoteView } from "@/components/HostRemoteView";

export const metadata: Metadata = {
  title: "Vert-fjernkontroll",
};

async function HostRemoteLoader({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  const { kode } = await params;
  return <HostRemoteView roomCode={kode} />;
}

export default function HostRemotePage({
  params,
}: {
  params: Promise<{ kode: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center text-sm text-slate-400">
          Kobler til fjernkontroll …
        </main>
      }
    >
      <HostRemoteLoader params={params} />
    </Suspense>
  );
}

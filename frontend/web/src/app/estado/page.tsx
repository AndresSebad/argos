import type { Metadata } from "next";

import { HealthStatus } from "@/components/health-status";

export const metadata: Metadata = { title: "Estado del backend" };

export default function Estado() {
  return (
    <main className="mx-auto max-w-md p-8 font-mono">
      <h1 className="text-xl font-bold">Estado del backend</h1>
      <HealthStatus />
    </main>
  );
}

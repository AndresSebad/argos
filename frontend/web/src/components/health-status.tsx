"use client";

import { useHealth } from "@/hooks/use-health";

export function HealthStatus() {
  const { data, error, isLoading } = useHealth();

  if (isLoading) return <p className="mt-4">Consultando…</p>;
  if (error) return <p className="mt-4 text-red-600">Sin conexión: {error.message}</p>;

  return (
    <p className="mt-4">
      {data?.status} · {data?.env} · v{data?.version}
    </p>
  );
}

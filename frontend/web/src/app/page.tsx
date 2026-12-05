"use client";

import { useEffect, useState } from "react";

type Health = { status: string; env: string; version: string };

export default function Home() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<Health>;
      })
      .then(setHealth)
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <main className="mx-auto max-w-md p-8 font-mono">
      <h1 className="text-xl font-bold">Estado del backend</h1>
      {error && <p className="mt-4 text-red-600">Sin conexión: {error}</p>}
      {!error && !health && <p className="mt-4">Consultando…</p>}
      {health && (
        <p className="mt-4">
          {health.status} · {health.env} · v{health.version}
        </p>
      )}
    </main>
  );
}

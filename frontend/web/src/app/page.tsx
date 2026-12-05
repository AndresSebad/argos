import { HealthStatus } from "@/components/health-status";

export default function Home() {
  return (
    <main className="mx-auto max-w-md p-8 font-mono">
      <h1 className="text-xl font-bold">Estado del backend</h1>
      <HealthStatus />
    </main>
  );
}

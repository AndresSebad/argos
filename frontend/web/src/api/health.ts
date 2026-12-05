import { apiFetch } from "./client";

export type Health = { status: string; env: string; version: string };

export const getHealth = () => apiFetch<Health>("/health");

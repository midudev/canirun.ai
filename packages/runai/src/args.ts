import { RUNAI_DEFAULT_PORT } from "./config";

export function positiveInteger(value: string | undefined, flag: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throw new Error(`--${flag} must be a positive integer.`);
  }
  return Number(value);
}

export function portNumber(value?: string): number {
  const port = positiveInteger(value, "port", RUNAI_DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port must be between 1 and 65535.");
  return port;
}

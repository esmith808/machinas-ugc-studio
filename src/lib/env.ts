import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const PROJECT_ROOT = resolve(import.meta.dir, "../..");

let defaultEnvLoaded = false;

/**
 * Parse a .env file into key/value pairs without mutating process.env.
 */
export function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = normalized.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    let value = normalized.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t");
      }
    }

    parsed[key] = value;
  }

  return parsed;
}

/**
 * Load environment variables from a .env file (defaulting to project root .env)
 * without overriding variables already present in process.env.
 * Never logs secret values.
 */
export function loadEnv(envPath?: string): { loaded: boolean; keysLoaded: string[] } {
  const targetPath = envPath ?? resolve(PROJECT_ROOT, ".env");
  if (!envPath) {
    defaultEnvLoaded = true;
  }

  if (!existsSync(targetPath)) {
    return { loaded: false, keysLoaded: [] };
  }

  const content = readFileSync(targetPath, "utf8");
  const parsed = parseEnvContent(content);
  const keysLoaded: string[] = [];

  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
      keysLoaded.push(key);
    }
  }

  return { loaded: true, keysLoaded };
}

function ensureDefaultEnvLoaded(): void {
  if (!defaultEnvLoaded) {
    loadEnv();
  }
}

/**
 * Read an environment variable safely without logging its value.
 * Returns fallback if unset or empty/whitespace-only.
 */
export function getEnv(key: string, fallback?: string): string | undefined {
  ensureDefaultEnvLoaded();
  const value = process.env[key];
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  return value.trim();
}

/**
 * Check whether an environment variable is configured with a non-empty value.
 */
export function hasEnv(key: string): boolean {
  return getEnv(key) !== undefined;
}

/**
 * Read a required environment variable, throwing a safe error if missing.
 */
export function requireEnv(key: string): string {
  const value = getEnv(key);
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

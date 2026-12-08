import type { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getEnv, parseEnvContent, PROJECT_ROOT } from "../../env.ts";
import { resolveVidlabKey } from "./assist.ts";
import { createKie } from "./kie.ts";
import { createVidlab, type VidlabClient } from "./vidlab.ts";

export function generationProvider(): "kie" | "vidlab" {
  const provider = getEnv("STUDIO_GENERATION_PROVIDER", getEnv("KIE_API_KEY") ? "kie" : "vidlab");
  if (provider === "kie" || provider === "vidlab") return provider;
  throw new Error("STUDIO_GENERATION_PROVIDER must be kie or vidlab");
}

export function resolveKieKey(): string {
  const envFile = join(PROJECT_ROOT, ".env");
  const key = getEnv("KIE_API_KEY") || (existsSync(envFile) && parseEnvContent(readFileSync(envFile, "utf8")).KIE_API_KEY?.trim());
  if (!key) throw new Error("Set KIE_API_KEY in .env to use Kie.ai");
  return key;
}

export function createGenerationProvider(db: Database): VidlabClient {
  if (generationProvider() === "vidlab") return createVidlab({ apiKey: resolveVidlabKey, db });
  return createKie({
    db, resolution: getEnv("STUDIO_KIE_RESOLUTION", "720P"),
    apiKey: resolveKieKey,
  });
}

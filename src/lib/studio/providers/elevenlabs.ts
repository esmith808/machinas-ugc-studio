/**
 * ElevenLabs: the voice every clip of an ad ends up speaking in.
 *
 *   voices()             the account's voices plus Studio's two quick picks, cached for an hour
 *   preview(id)          a voice's sample, downloaded once to disk: the browser plays it from
 *                        Studio, so the page's strict CSP never has to allow another host
 *   credits()            what is used and left this billing period
 *   convert(request)     Speech-to-Speech: one voice track in, the same words and timing out
 *                        in the chosen voice
 *
 * ElevenLabs bills in credits, not dollars. `usdOf()` prices them at the plan's rate
 * (`ELEVENLABS_USD_PER_1K_CREDITS`, default the Creator plan), so every dollar figure that
 * comes from here is an estimate and the UI marks it `est.`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnvContent, PROJECT_ROOT } from "../../env.ts";

export const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";
export const STS_MODEL = "eleven_multilingual_sts_v2";
export const STS_OUTPUT_FORMAT = "mp3_44100_192";
export const VOICES_TTL_MS = 60 * 60 * 1000;
/** The two voices the shipped ads were made with: always offered first. */
export const PRESET_VOICES: readonly string[] = ["HQgTtgt4URZLaIV9ASJg", "eXpIbVcVbLo8ZJQDlDnl"];
/** Creator plan: $22 for 100,000 credits. */
export const DEFAULT_USD_PER_1K_CREDITS = 0.22;

const VOICE_ID = /^[A-Za-z0-9]{8,40}$/;
export const isVoiceId = (value: unknown): value is string => typeof value === "string" && VOICE_ID.test(value);

export interface ElevenVoice {
  voice_id: string;
  name: string;
  category: string | null;
  description: string | null;
  labels: Record<string, string>;
  /** ElevenLabs has a sample of it. */
  has_sample: boolean;
  preset: boolean;
}

export interface ElevenCredits {
  used: number;
  limit: number;
  left: number;
  resets_at: string | null;
}

export interface ConvertRequest {
  voiceId: string;
  /** The voice track to convert (WAV or MP3). */
  input: string;
  /** Where the converted MP3 is written, atomically. */
  output: string;
  model?: string;
  stability: number;
  similarity: number;
  style: number;
  signal?: AbortSignal;
}

/** A request ElevenLabs refused. `code` is its own `detail.status`. */
export class ElevenLabsError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
    /** A retry of the same request can work (rate limit, 5xx, network). */
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

export interface ElevenLabsClient {
  voices(): Promise<ElevenVoice[]>;
  /** One voice by id: from the list, else asked for by id. Null when ElevenLabs has none. */
  voice(id: string): Promise<ElevenVoice | null>;
  /** When the cached list was read; null before the first read. */
  voicesFetchedAt(): string | null;
  /** The voice's sample as a local file. Null when there is none. */
  preview(id: string): Promise<{ file: string; mime: string } | null>;
  credits(options?: { signal?: AbortSignal }): Promise<ElevenCredits>;
  convert(request: ConvertRequest): Promise<{ bytes: number }>;
  /** Credits in dollars at the plan's rate. An estimate. */
  usdOf(credits: number): number;
}

export interface ElevenLabsOptions {
  apiKey: () => string;
  baseUrl?: string;
  /** Where voice samples are kept. */
  previewDir: string;
  fetch?: typeof fetch;
  now?: () => Date;
  usdPerThousandCredits?: number;
}

function envValue(name: string): string | null {
  const envPath = resolve(PROJECT_ROOT, ".env");
  if (existsSync(envPath)) {
    const parsed = parseEnvContent(readFileSync(envPath, "utf8"));
    if (parsed[name]) return parsed[name]!;
  }
  return process.env[name] || null;
}

export function resolveElevenLabsKey(): string {
  const key = envValue("ELEVENLABS_API_KEY");
  if (!key) throw new Error("ELEVENLABS_API_KEY not set in .env or environment");
  return key;
}

/** Dollars per 1,000 credits on the operator's plan. */
export function resolveCreditRate(): number {
  const rate = Number(envValue("ELEVENLABS_USD_PER_1K_CREDITS"));
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_PER_1K_CREDITS;
}

type Loose = Record<string, unknown>;
const isRecord = (v: unknown): v is Loose => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

interface Known {
  voice: ElevenVoice;
  sample: string | null;
}

function parseVoice(raw: unknown): Known | null {
  if (!isRecord(raw) || !isVoiceId(raw.voice_id)) return null;
  const labels: Record<string, string> = {};
  if (isRecord(raw.labels)) for (const [k, v] of Object.entries(raw.labels)) if (typeof v === "string" && v) labels[k] = v;
  const sample = text(raw.preview_url);
  return {
    voice: {
      voice_id: raw.voice_id,
      name: text(raw.name) ?? raw.voice_id,
      category: text(raw.category),
      description: text(raw.description),
      labels,
      has_sample: Boolean(sample && /^https?:\/\//.test(sample)),
      preset: PRESET_VOICES.includes(raw.voice_id),
    },
    sample: sample && /^https?:\/\//.test(sample) ? sample : null,
  };
}

export function createElevenLabs(options: ElevenLabsOptions): ElevenLabsClient {
  const base = (options.baseUrl ?? ELEVENLABS_BASE_URL).replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const rate = options.usdPerThousandCredits ?? DEFAULT_USD_PER_1K_CREDITS;

  let listed: { at: number; voices: Known[] } | null = null;
  /** Voices asked for by id that the list does not hold. */
  const extra = new Map<string, Known | null>();
  const fetching = new Map<string, Promise<{ file: string; mime: string } | null>>();

  /** One call. Turns a refusal or a network failure into an `ElevenLabsError`. */
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const key = options.apiKey();
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { ...init, headers: { "xi-api-key": key, ...(init.headers as Record<string, string> | undefined) } });
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new ElevenLabsError(`ElevenLabs could not be reached: ${err instanceof Error ? err.message : String(err)}`, 0, null, true);
    }
    if (res.ok) return res;
    const body = (await res.json().catch(() => null)) as unknown;
    const detail = isRecord(body) ? body.detail : null;
    const code = isRecord(detail) ? text(detail.status) : null;
    let message = (isRecord(detail) ? text(detail.message) : text(detail)) ?? `ElevenLabs answered ${res.status}`;
    if (res.status === 401) message = "ElevenLabs refused the key: check ELEVENLABS_API_KEY in .env";
    throw new ElevenLabsError(message, res.status, code, res.status === 429 || res.status >= 500);
  };

  const byId = async (id: string): Promise<Known | null> => {
    if (extra.has(id)) return extra.get(id)!;
    try {
      const known = parseVoice(await (await call(`/v1/voices/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })).json());
      extra.set(id, known);
      return known;
    } catch (err) {
      // An id ElevenLabs does not know is an answer; an outage is not, so it is asked again.
      if (err instanceof ElevenLabsError && (err.status === 404 || err.status === 400 || err.status === 422)) extra.set(id, null);
      return null;
    }
  };

  const known = async (): Promise<Known[]> => {
    if (listed && now().getTime() - listed.at < VOICES_TTL_MS) return listed.voices;
    const body = (await (await call("/v1/voices", { signal: AbortSignal.timeout(10_000) })).json()) as unknown;
    const rows = isRecord(body) && Array.isArray(body.voices) ? body.voices : [];
    const voices = rows.map(parseVoice).filter((v): v is Known => v !== null);
    for (const id of PRESET_VOICES) {
      if (voices.some((v) => v.voice.voice_id === id)) continue;
      const preset = await byId(id);
      if (preset) voices.push(preset);
    }
    // The quick picks first, in their own order; then by name.
    const rank = (v: Known) => (v.voice.preset ? PRESET_VOICES.indexOf(v.voice.voice_id) : PRESET_VOICES.length);
    voices.sort((a, b) => rank(a) - rank(b) || a.voice.name.localeCompare(b.voice.name));
    listed = { at: now().getTime(), voices };
    return voices;
  };

  const find = async (id: string): Promise<Known | null> => {
    if (!isVoiceId(id)) return null;
    return (await known()).find((v) => v.voice.voice_id === id) ?? (await byId(id));
  };

  return {
    async voices() {
      return (await known()).map((v) => v.voice);
    },

    async voice(id) {
      return (await find(id))?.voice ?? null;
    },

    voicesFetchedAt() {
      return listed ? new Date(listed.at).toISOString() : null;
    },

    async preview(id) {
      if (!isVoiceId(id)) return null;
      const file = join(options.previewDir, `${id}.mp3`);
      if (existsSync(file)) return { file, mime: "audio/mpeg" };
      const running = fetching.get(id);
      if (running) return running;
      const work = (async () => {
        const sample = (await find(id))?.sample;
        if (!sample) return null;
        // The sample sits on a file host, not the API: it is fetched without the key.
        const res = await doFetch(sample, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
        if (!res?.ok) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!bytes.length || bytes.length > 5_000_000) return null;
        mkdirSync(options.previewDir, { recursive: true });
        const tmp = `${file}.tmp.${process.pid}`;
        writeFileSync(tmp, bytes);
        renameSync(tmp, file);
        return { file, mime: "audio/mpeg" };
      })().finally(() => fetching.delete(id));
      fetching.set(id, work);
      return work;
    },

    async credits({ signal } = {}) {
      const body = (await (await call("/v1/user/subscription", { signal: signal ?? AbortSignal.timeout(10_000) })).json()) as unknown;
      const sub = isRecord(body) ? body : {};
      const used = typeof sub.character_count === "number" ? sub.character_count : 0;
      const limit = typeof sub.character_limit === "number" ? sub.character_limit : 0;
      const reset = typeof sub.next_character_count_reset_unix === "number" ? new Date(sub.next_character_count_reset_unix * 1000).toISOString() : null;
      return { used, limit, left: Math.max(0, limit - used), resets_at: reset };
    },

    async convert(request) {
      if (!isVoiceId(request.voiceId)) throw new ElevenLabsError("Choose a voice first", 400, null, false);
      const form = new FormData();
      form.append("audio", Bun.file(request.input), "voice.wav");
      form.append("model_id", request.model ?? STS_MODEL);
      form.append("remove_background_noise", "true");
      form.append("voice_settings", JSON.stringify({ stability: request.stability, similarity_boost: request.similarity, style: request.style, use_speaker_boost: true }));
      const res = await call(`/v1/speech-to-speech/${encodeURIComponent(request.voiceId)}?output_format=${STS_OUTPUT_FORMAT}`, { method: "POST", body: form, signal: request.signal });
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length) throw new ElevenLabsError("ElevenLabs sent back no audio", 502, null, true);
      mkdirSync(dirname(request.output), { recursive: true });
      const tmp = `${request.output}.tmp.${process.pid}`;
      try {
        writeFileSync(tmp, bytes);
        renameSync(tmp, request.output);
      } finally {
        rmSync(tmp, { force: true });
      }
      return { bytes: bytes.length };
    },

    usdOf(credits) {
      return Math.round(((credits * rate) / 1000) * 10_000) / 10_000;
    },
  };
}

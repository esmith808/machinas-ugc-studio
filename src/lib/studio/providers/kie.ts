import type { Database } from "bun:sqlite";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Balance, CatalogModel, ModelKind } from "../../../../apps/studio/src/lib/contract.ts";
import { probeMedia } from "../../studio-media.ts";
import { kvGet, kvSet } from "../db.ts";
import { parseModel, sha256File, uploadType, type Generation, type GenerationRequest, type Upload, type VidlabClient } from "./vidlab.ts";

const API = "https://api.kie.ai/api/v1";
const UPLOAD = "https://kieai.redpandaai.co/api/file-stream-upload";
const IMAGE = "nano-banana-2";
const VIDEO = "happywan/video";
const MUSIC = "ai-music-api/generate";
const USD_PER_CREDIT = 0.005;
const VIDEO_RATES: Record<string, number> = { "480P": 0.05, "720P": 0.1, "1080P": 0.2 };

interface Options {
  db: Database;
  apiKey: () => string;
  resolution?: string;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

interface Task {
  model: string;
  estimate: number;
}

type Row = Record<string, unknown>;
const object = (v: unknown): Row => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : {};

class KieError extends Error {
  constructor(message: string, readonly code: number) { super(message); }
}

function catalogue(resolution: string): CatalogModel[] {
  const prompt = { required: true };
  // Normalized Studio fields. The adapter maps these into each model's documented API.
  return [
    { id: IMAGE, kind: "image", name: "Nano Banana 2 · 1K", maker: "Google", unit: "per_image", prices: { "*": 0.04 }, params: { prompt, images: { file: {} }, aspect_ratio: {} } },
    { id: VIDEO, kind: "video", name: "HappyWan · " + resolution, maker: "Alibaba", unit: "per_second", prices: { [resolution]: VIDEO_RATES[resolution] }, params: {
      prompt, duration: { required: true, min: 2, max: 45, integer: true }, resolution: { values: [resolution] }, aspect_ratio: {}, images: { file: {} }, audios: { file: {} }, generate_audio: {},
    } },
    { id: MUSIC, kind: "audio", name: "Suno V6 instrumental", maker: "Suno", unit: "per_request", prices: { "*": 0.06 }, params: { prompt, instrumental: {} } },
  ].map((row) => parseModel({ ...row, status: "active", featured: true })!);
}

function references(value: unknown, max: number): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max || value.some((v) => typeof v !== "string" || !v.startsWith("https://"))) {
    throw new Error("Kie.ai requires at most " + max + " HTTPS reference URLs of this type");
  }
  return value;
}

export function kieRequest({ model, input }: GenerationRequest, resolution: string) {
  if (typeof input.prompt !== "string" || !input.prompt.trim()) throw new Error("A prompt is required");
  const prompt = input.prompt;
  if (model === IMAGE) {
    return { estimate: 0.04, body: { model, input: { prompt, image_input: references(input.images, 10), aspect_ratio: input.aspect_ratio ?? "auto", resolution: "1K", output_format: "png" } } };
  }
  if (model === VIDEO) {
    const duration = Number(input.duration);
    if (!Number.isInteger(duration) || duration < 2 || duration > 45) throw new Error("HappyWan needs 2–45 whole seconds");
    if (!Object.hasOwn(VIDEO_RATES, resolution)) throw new Error("Unsupported HappyWan resolution");
    const images = references(input.images, 50);
    const audios = references(input.audios, 10);
    return { estimate: Math.round(VIDEO_RATES[resolution]! * duration * 100) / 100, body: { model, input: {
      prompt: prompt.replace(/@(Image|Audio)(\d+)\b/g, "$1$2"), duration, resolution, aspect_ratio: input.aspect_ratio ?? "9:16",
      audio: input.generate_audio !== false, output_format: "mp4",
      ...(images.length ? { reference_image_urls: images } : {}), ...(audios.length ? { reference_audio_urls: audios } : {}),
    } } };
  }
  if (model === MUSIC) {
    if (prompt.length > 3000) throw new Error("Suno reads up to 3,000 characters");
    return { estimate: 0.06, body: { model, input: { model: "V6", custom_mode: false, instrumental: true, prompt } } };
  }
  throw new Error("Unsupported Kie.ai model: " + model);
}

function resultUrls(data: Row): string[] {
  const result = typeof data.resultJson === "string" ? object(JSON.parse(data.resultJson)) : object(data.resultJson);
  const response = object(data.response);
  const tracks = [response.data, result.data, object(result.response).data, result.sunoData].find(Array.isArray);
  const urls = Array.isArray(result.resultUrls) ? result.resultUrls : (tracks ?? []).map((track) => object(track).audio_url ?? object(track).audioUrl);
  return urls.filter((url): url is string => typeof url === "string" && url.startsWith("https://"));
}

export function createKie({ db, apiKey, resolution = "720P", fetch: send = fetch }: Options): VidlabClient {
  resolution = resolution.toUpperCase();
  if (!Object.hasOwn(VIDEO_RATES, resolution)) throw new Error("STUDIO_KIE_RESOLUTION must be 480P, 720P or 1080P");
  const models = catalogue(resolution);
  const loaded = new Date().toISOString();
  const inFlightUploads = new Map<string, Promise<Upload>>();
  let balance: Balance | null = null;

  function requireApiKey(): string {
    const value = apiKey()?.trim();
    if (!value) throw new Error("Set KIE_API_KEY in .env to use Kie.ai");
    return value;
  }

  async function api(url: string, init: RequestInit = {}, token = requireApiKey()): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + token);
    const res = await send(url, { ...init, headers });
    const body = object(await res.json());
    const code = res.ok ? Number(body.code) : res.status;
    if (code !== 200) throw new KieError("Kie.ai: " + (body.msg ?? body.message ?? res.statusText ?? "request failed"), code);
    return body.data;
  }

  const cachedUpload = (hash: string): Upload | null => {
    const hit = kvGet<{ url: string; time: number }>(db, "kie:upload:" + hash);
    return hit && Date.now() - hit.time < 23 * 3600_000 ? { url: hit.url, sha256: hash, cached: true } : null;
  };

  async function get(id: string, options: { signal?: AbortSignal } = {}): Promise<Generation> {
    const data = object(await api(API + "/jobs/recordInfo?taskId=" + encodeURIComponent(id), options));
    const local = kvGet<Task>(db, "kie:task:" + id);
    const model = local?.model ?? String(data.model ?? "");
    const state = data.state;
    const status = state === "success" ? "succeeded" : state === "fail" ? "failed" : state === "generating" ? "running" : "queued";
    if (!["success", "fail", "waiting", "queuing", "generating"].includes(String(state))) throw new Error("Unrecognized Kie.ai task state: " + state);
    const urls = status === "succeeded" ? resultUrls(data) : [];
    if (status === "succeeded" && !urls.length) throw new Error("Kie.ai completed the task without a downloadable result");
    const mime = model === VIDEO ? "video/mp4" : model === IMAGE ? "image/png" : model === MUSIC ? "audio/mpeg" : null;
    const credits = data.creditsConsumed;
    const charged = typeof credits === "number" && Number.isFinite(credits) && credits >= 0 ? credits * USD_PER_CREDIT : local?.estimate ?? null;
    return { id, model, status, price_usd: status === "succeeded" ? charged : null,
      outputs: urls.map((url) => ({ url, mime })), error: status === "failed" ? { code: String(data.failCode ?? ""), message: String(data.failMsg || "Kie.ai generation failed"), retryable: true } : null };
  }

  const client: VidlabClient = {
    provider: "kie",
    async models(kind: ModelKind) { return models.filter((m) => m.kind === kind); },
    async model(id, kind) { return models.find((m) => m.id === id && m.kind === kind) ?? null; },
    modelsFetchedAt: () => loaded,
    async balance({ maxAgeMs = 60_000 } = {}) {
      if (balance && Date.now() - Date.parse(balance.fetched_at) < maxAgeMs) return balance;
      const next = { fetched_at: new Date().toISOString(), deposits_paused: false };
      try {
        const value = await api(API + "/chat/credit");
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Kie.ai returned an invalid credit balance");
        balance = { ...next, usd: value * USD_PER_CREDIT, error: null };
      } catch (err) {
        balance = { ...next, usd: null, error: err instanceof Error ? err.message : String(err) };
      }
      return balance;
    },
    cachedBalance: () => balance,
    async uploaded(file) { return cachedUpload(await sha256File(file)); },
    async upload(file, { signal } = {}) {
      const hash = await sha256File(file);
      const hit = cachedUpload(hash);
      if (hit) return hit;
      const pending = inFlightUploads.get(hash);
      if (pending) return pending;
      const task = (async () => {
        const mime = uploadType(file);
        const blob = Bun.file(file);
        const audio = mime === "audio/mpeg" || mime === "audio/wav";
        if (!audio && !mime?.startsWith("image/")) throw new Error("Kie.ai references require an image, WAV or MP3");
        if (blob.size > (audio ? 15 : 30) * 1024 * 1024) throw new Error("Reference exceeds the Kie.ai file size limit");
        if (audio) {
          const { duration_s } = await probeMedia(file);
          if (duration_s < 2 || duration_s > 45) throw new Error("HappyWan audio references must be 2–45 seconds");
        }
        const name = hash + extname(file).toLowerCase();
        const form = new FormData();
        form.set("file", blob, name);
        form.set("uploadPath", "studio/references");
        form.set("fileName", name);
        const data = object(await api(UPLOAD, { method: "POST", body: form, signal }));
        if (typeof data.downloadUrl !== "string" || !data.downloadUrl.startsWith("https://")) throw new Error("Kie.ai upload did not return a URL");
        kvSet(db, "kie:upload:" + hash, { url: data.downloadUrl, time: Date.now() });
        return { url: data.downloadUrl, sha256: hash, cached: false };
      })();
      inFlightUploads.set(hash, task);
      try { return await task; } finally { inFlightUploads.delete(hash); }
    },
    async quote(request) {
      const { estimate } = kieRequest(request, resolution);
      const available = balance && Date.now() - Date.parse(balance.fetched_at) < 60000 ? balance.usd : null;
      return { quoted_usd: estimate, reserved_usd: estimate, enough_credit: available === null || available >= estimate, available_usd: available };
    },
    async generate(request, { signal } = {}) {
      const token = requireApiKey();
      signal?.throwIfAborted();
      const { estimate, body } = kieRequest(request, resolution);
      if (!request.idemKey || !Number.isFinite(request.max_cost_usd)) throw new Error("Kie.ai generation needs a job ID and approved estimate");
      if (estimate > request.max_cost_usd + 1e-8) throw new Error("Kie.ai estimate exceeds the approved amount");
      const key = "kie:submission:" + request.idemKey;
      // createTask has no documented idempotency header. Persist intent before sending,
      // retaining unknown outcomes across restarts so a retry cannot create a second charge.
      const old = kvGet<{ id: string | null }>(db, key);
      if (old?.id) {
        const earlier = await get(old.id, { signal });
        if (earlier.status !== "failed") return earlier;
        db.query("DELETE FROM kv WHERE key = ? AND value = ?").run(key, JSON.stringify(old));
      }
      const reserved = db.query("INSERT OR IGNORE INTO kv (key,value) VALUES (?,?)").run(key, JSON.stringify({ id: null }));
      if (!reserved.changes) throw new Error("Kie.ai submission has an unknown outcome. Check the Kie.ai task log before starting a new job.");
      let data: Row;
      try {
        data = object(await api(API + "/jobs/createTask", { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, token));
      } catch (error) {
        if (error instanceof KieError && error.code >= 400 && error.code < 500 && error.code !== 408) db.query("DELETE FROM kv WHERE key = ?").run(key);
        throw error;
      }
      if (typeof data.taskId !== "string" || !data.taskId) throw new Error("Kie.ai did not return a task ID. Check the Kie.ai task log before starting a new job.");
      const id = data.taskId;
      db.transaction(() => {
        kvSet(db, key, { id });
        kvSet(db, "kie:task:" + id, { model: body.model, estimate });
      })();
      balance = null;
      return { id, status: "queued", model: body.model, price_usd: null, outputs: [], error: null };
    },
    get,
    async wait(id, { signal, onPoll } = {}) {
      let polls = 0;
      let readFailures = 0;
      for (;;) {
        let current: Generation;
        try {
          current = await get(id, { signal });
          readFailures = 0;
        } catch (err) {
          const transient = err instanceof TypeError || (err instanceof KieError && (err.code === 429 || err.code >= 500));
          if (!transient || signal?.aborted || ++readFailures > 5) throw err;
          await delay(Math.min(10000, 1000 * 2 ** readFailures), undefined, { signal });
          continue;
        }
        onPoll?.(current);
        if (current.status === "succeeded" || current.status === "failed") return current;
        await delay(Math.min(8000, 1500 * ++polls), undefined, { signal });
      }
    },
    async download(id, dest, { index = 1, signal } = {}) {
      const output = (await get(id, { signal })).outputs[index - 1];
      if (!output) throw new Error("Kie.ai output is unavailable");
      const res = await send(output.url, { signal });
      if (!res.ok || !res.body) throw new Error("Kie.ai output download failed: " + res.status);
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = dest + "." + crypto.randomUUID() + ".part";
      try {
        const bytes = await Bun.write(tmp, res);
        if (!bytes) throw new Error("Kie.ai returned an empty output");
        renameSync(tmp, dest);
        return { bytes, mime: output.mime };
      } finally { rmSync(tmp, { force: true }); }
    },
  };
  return client;
}

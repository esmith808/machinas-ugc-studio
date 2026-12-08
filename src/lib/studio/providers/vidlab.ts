/**
 * VidLab: the one provider behind Studio's images, clips and music.
 *
 *   models(kind)        the live catalogue, cached for an hour; params are never assumed
 *   balance()           what is left on the prepaid balance
 *   upload(file)        a local file → a link the models accept, uploaded once per content
 *   quote(request)      the exact price of a request. Free, holds nothing
 *   generate(request)   start a generation, capped at its quote, safe to repeat
 *   wait(id)            hold `GET /v1/generations/{id}?wait=60` until it ends
 *   download(id, dest)  fetch the finished file with the key, at once (links last 6 hours)
 *
 * Money rules this module keeps:
 *  - `generate` always sends an `Idempotency-Key`. The caller hands in the key the job row
 *    already holds, so a POST repeated after a network error is the same job, not a second charge.
 *  - `max_cost_usd` is always sent: a generation can never cost more than its quote.
 *  - Nothing here retries a POST on its own. Retrying is the job runner's call.
 */
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import type { Balance, CatalogModel, CatalogParam, ModelKind } from "../../../../apps/studio/src/lib/contract.ts";
import { MODEL_KINDS } from "../../../../apps/studio/src/lib/contract.ts";
import { VIDLAB_BASE_URL } from "./assist.ts";

export const MODELS_TTL_MS = 60 * 60 * 1000;
export const BALANCE_TTL_MS = 60 * 1000;
/** VidLab deletes an upload after 7 days; a cached link older than this is uploaded again. */
export const UPLOAD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Re-upload a little early, so a link never expires between the quote and the generation. */
const UPLOAD_MARGIN_MS = 6 * 60 * 60 * 1000;
/** How long one read of a generation is held open, in seconds. */
export const WAIT_SECONDS = 60;

const UPLOAD_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

export type GenerationStatus = "queued" | "running" | "succeeded" | "failed";

export interface Generation {
  id: string;
  status: GenerationStatus;
  model: string | null;
  /** Charged only on success; on a failed generation it is what it would have cost. */
  price_usd: number | null;
  outputs: Array<{ url: string; mime: string | null }>;
  error: { code: string | null; message: string; retryable: boolean } | null;
}

export interface VidlabQuote {
  /** The listed price: what a success is charged. */
  quoted_usd: number;
  /** The most the call can come to if a backup route has to finish it. */
  reserved_usd: number;
  enough_credit: boolean;
  available_usd: number | null;
}

export interface GenerationRequest {
  model: string;
  input: Record<string, unknown>;
}

export interface Upload {
  url: string;
  sha256: string;
  /** True when the link came from the cache and nothing was sent. */
  cached: boolean;
}

/** A request VidLab refused. `code` is its own error code; branch on that, not on the text. */
export class VidlabError extends Error {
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

export interface VidlabClient {
  readonly provider?: "vidlab" | "kie";
  /** The models of one kind VidLab offers now. Cached for an hour. */
  models(kind: ModelKind): Promise<CatalogModel[]>;
  /** One model by id, from the catalogue. Null when VidLab no longer lists it. */
  model(id: string, kind: ModelKind): Promise<CatalogModel | null>;
  /** When the cached list of a kind was read; null before the first read. */
  modelsFetchedAt(kind: ModelKind): string | null;
  /** Never throws: a balance that cannot be read comes back with `usd: null` and the reason. */
  balance(options?: { maxAgeMs?: number }): Promise<Balance>;
  /** The balance as last read, without a request. */
  cachedBalance(): Balance | null;
  upload(file: string, options?: { signal?: AbortSignal }): Promise<Upload>;
  /** The cached link for a file, if it was uploaded within the last week. No request. */
  uploaded(file: string): Promise<Upload | null>;
  quote(request: GenerationRequest, options?: { signal?: AbortSignal }): Promise<VidlabQuote>;
  generate(request: GenerationRequest & { max_cost_usd: number; idemKey: string }, options?: { signal?: AbortSignal }): Promise<Generation>;
  get(id: string, options?: { wait?: number; signal?: AbortSignal }): Promise<Generation>;
  /** Poll until the generation is `succeeded` or `failed`. */
  wait(id: string, options?: { signal?: AbortSignal; onPoll?: (generation: Generation) => void }): Promise<Generation>;
  /** Write output `index` (1-based) to `dest`. Returns the bytes written. */
  download(id: string, dest: string, options?: { index?: number; signal?: AbortSignal }): Promise<{ bytes: number; mime: string | null }>;
}

export interface VidlabOptions {
  apiKey: () => string;
  baseUrl?: string;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Holds the upload cache (`uploads` table). Without it every upload is sent. */
  db?: Database;
  /** Seconds one read is held open. Tests pass 0. */
  waitSeconds?: number;
}

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

type Loose = Record<string, unknown>;
const isRecord = (v: unknown): v is Loose => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function parseParam(raw: unknown): CatalogParam {
  const p = isRecord(raw) ? raw : {};
  const values = Array.isArray(p.values) ? p.values.filter((v): v is string | number | boolean => ["string", "number", "boolean"].includes(typeof v)) : null;
  return {
    required: p.required === true,
    values: values?.length ? values : null,
    min: num(p.min),
    max: num(p.max),
    integer: p.integer === true,
    file: isRecord(p.file),
    keys: Array.isArray(p.keys) ? p.keys.filter((k): k is string => typeof k === "string") : null,
  };
}

/** One row of `GET /v1/models` → the catalogue shape. Null when it is not a usable model. */
export function parseModel(raw: unknown): CatalogModel | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) return null;
  if (!MODEL_KINDS.includes(raw.kind as ModelKind)) return null;
  const prices: Record<string, number> = {};
  for (const [key, value] of Object.entries(isRecord(raw.prices) ? raw.prices : {})) if (typeof value === "number" && Number.isFinite(value)) prices[key] = value;
  const params: Record<string, CatalogParam> = {};
  for (const [key, value] of Object.entries(isRecord(raw.params) ? raw.params : {})) params[key] = parseParam(value);
  return {
    id: raw.id,
    name: typeof raw.name === "string" && raw.name ? raw.name : raw.id,
    kind: raw.kind as ModelKind,
    maker: typeof raw.maker === "string" ? raw.maker : null,
    unit: typeof raw.unit === "string" ? raw.unit : null,
    description: typeof raw.description === "string" ? raw.description : "",
    prices,
    params,
    featured: raw.featured === true,
    status: typeof raw.status === "string" ? raw.status : "unknown",
  };
}

/** What a kind asks a model for could not be sent: the operator has to change something. */
export class InputError extends Error {}

/**
 * Shape what Studio wants to send into what this model takes, read from its `params`:
 * a field the model does not list is left out (VidLab refuses unknown fields), a choice it
 * does not offer is left to the model's default, a number is brought inside its range and a
 * list is cut to its limit. Throws `InputError` when a required field is missing or a text
 * is longer than the model reads, because cutting a prompt silently would change the result.
 */
export function fitInput(model: Pick<CatalogModel, "id" | "params">, wanted: Record<string, unknown>): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(wanted)) {
    const param = model.params[key];
    if (!param || value === undefined || value === null) continue;
    if (typeof value === "string") {
      if (param.values && !param.values.includes(value)) continue;
      if (param.max !== null && !param.values && value.length > param.max) {
        throw new InputError(`${key} is ${value.length.toLocaleString("en-US")} characters; ${model.id} reads ${param.max.toLocaleString("en-US")}`);
      }
      if (value) input[key] = value;
    } else if (typeof value === "number") {
      if (param.values) {
        // A choice of numbers: take the nearest one on offer.
        const options = param.values.filter((v): v is number => typeof v === "number");
        if (!options.length) continue;
        input[key] = options.reduce((best, v) => (Math.abs(v - value) < Math.abs(best - value) ? v : best));
        continue;
      }
      let n = param.integer ? Math.round(value) : value;
      if (param.min !== null) n = Math.max(param.min, n);
      if (param.max !== null) n = Math.min(param.max, n);
      input[key] = n;
    } else if (typeof value === "boolean") {
      if (param.values && !param.values.includes(value)) continue;
      input[key] = value;
    } else if (Array.isArray(value)) {
      if (!value.length) continue;
      input[key] = param.max !== null ? value.slice(0, param.max) : value;
    } else if (isRecord(value)) {
      const allowed = param.keys;
      const kept = Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== undefined && v !== null && (!allowed || allowed.includes(k))));
      if (Object.keys(kept).length) input[key] = kept;
    }
  }
  const missing = Object.entries(model.params).filter(([key, param]) => param.required && input[key] === undefined).map(([key]) => key);
  if (missing.length) throw new InputError(`${model.id} needs ${missing.join(", ")}`);
  return input;
}

/** Does this model take `extra.<key>`? */
export function takesExtra(model: Pick<CatalogModel, "params">, key: string): boolean {
  const extra = model.params.extra;
  return Boolean(extra && (!extra.keys || extra.keys.includes(key)));
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export function uploadType(file: string): string | null {
  return UPLOAD_TYPES[extname(file).toLowerCase()] ?? null;
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

interface UploadRow {
  url: string;
  uploaded_at: string;
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

function parseGeneration(body: unknown): Generation {
  const data = isRecord(body) && isRecord(body.data) ? body.data : isRecord(body) ? body : {};
  if (typeof data.id !== "string" || !data.id) throw new VidlabError("VidLab answered without a generation id", 502, null, true);
  const status = (["queued", "running", "succeeded", "failed"] as const).find((s) => s === data.status) ?? "running";
  const error = isRecord(data.error) ? data.error : null;
  return {
    id: data.id,
    status,
    model: typeof data.model === "string" ? data.model : null,
    price_usd: num(data.price_usd),
    outputs: (Array.isArray(data.outputs) ? data.outputs : [])
      .filter((o): o is Loose => isRecord(o) && typeof o.url === "string")
      .map((o) => ({ url: o.url as string, mime: typeof o.mime === "string" ? o.mime : null })),
    error:
      status === "failed"
        ? {
            code: typeof error?.code === "string" ? error.code : null,
            message: typeof error?.message === "string" && error.message ? error.message : "The generation failed",
            retryable: error?.retryable === true,
          }
        : null,
  };
}

export function createVidlab(options: VidlabOptions): VidlabClient {
  const base = (options.baseUrl ?? VIDLAB_BASE_URL).replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const waitSeconds = options.waitSeconds ?? WAIT_SECONDS;
  const db = options.db;

  const catalogue = new Map<ModelKind, { at: number; models: CatalogModel[] }>();
  let lastBalance: Balance | null = null;
  /** Uploads in flight, by content hash: two clips that share a hero send it once. */
  const uploading = new Map<string, Promise<Upload>>();

  const auth = (): Record<string, string> => ({ Authorization: `Bearer ${options.apiKey()}` });

  /** One JSON call. Turns a refusal or a network failure into a `VidlabError`. */
  const call = async (path: string, init: RequestInit & { keyed?: boolean } = {}): Promise<unknown> => {
    const { keyed = true, headers, ...rest } = init;
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { ...rest, headers: { ...(keyed ? auth() : {}), ...(headers as Record<string, string> | undefined) } });
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new VidlabError(`VidLab could not be reached: ${err instanceof Error ? err.message : String(err)}`, 0, null, true);
    }
    const body = (await res.json().catch(() => null)) as unknown;
    if (res.ok) return body;
    const error = isRecord(body) ? body.error : null;
    const message = isRecord(error) && typeof error.message === "string" ? error.message : typeof error === "string" ? error : `VidLab answered ${res.status}`;
    const code = isRecord(error) && typeof error.code === "string" ? error.code : null;
    throw new VidlabError(message, res.status, code, res.status === 429 || res.status >= 500);
  };

  const models: VidlabClient["models"] = async (kind) => {
    const hit = catalogue.get(kind);
    if (hit && now().getTime() - hit.at < MODELS_TTL_MS) return hit.models;
    const body = await call(`/models?kind=${kind}`, { keyed: false, signal: AbortSignal.timeout(10_000) });
    const rows = isRecord(body) && Array.isArray(body.data) ? body.data : [];
    const list = rows.map(parseModel).filter((m): m is CatalogModel => m !== null && m.kind === kind);
    // Featured first, then by name: the order the pickers show.
    list.sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
    catalogue.set(kind, { at: now().getTime(), models: list });
    return list;
  };

  const get: VidlabClient["get"] = async (id, { wait, signal } = {}) =>
    parseGeneration(await call(`/generations/${encodeURIComponent(id)}${wait ? `?wait=${wait}` : ""}`, { signal }));

  const cachedUpload = (sha256: string): Upload | null => {
    if (!db) return null;
    const row = db.query("SELECT url, uploaded_at FROM uploads WHERE sha256 = ? AND provider = 'vidlab'").get(sha256) as UploadRow | null;
    if (!row) return null;
    const age = now().getTime() - Date.parse(row.uploaded_at);
    return age >= 0 && age < UPLOAD_TTL_MS - UPLOAD_MARGIN_MS ? { url: row.url, sha256, cached: true } : null;
  };

  return {
    models,

    async model(id, kind) {
      return (await models(kind)).find((m) => m.id === id) ?? null;
    },

    modelsFetchedAt(kind) {
      const hit = catalogue.get(kind);
      return hit ? new Date(hit.at).toISOString() : null;
    },

    async balance({ maxAgeMs = BALANCE_TTL_MS } = {}) {
      if (lastBalance && now().getTime() - Date.parse(lastBalance.fetched_at) < maxAgeMs) return lastBalance;
      const fetched_at = now().toISOString();
      try {
        const body = await call("/balance", { signal: AbortSignal.timeout(6000) });
        const data = isRecord(body) && isRecord(body.data) ? body.data : {};
        const usd = num(data.available_usd) ?? (num(data.available_cents) !== null ? num(data.available_cents)! / 100 : null);
        lastBalance = { usd, deposits_paused: data.deposits_paused === true, error: usd === null ? "VidLab answered without a balance" : null, fetched_at };
      } catch (err) {
        lastBalance = { usd: null, deposits_paused: false, error: err instanceof Error ? err.message : String(err), fetched_at };
      }
      return lastBalance;
    },

    cachedBalance: () => lastBalance,

    async uploaded(file) {
      return cachedUpload(await sha256File(file));
    },

    async upload(file, { signal } = {}) {
      const type = uploadType(file);
      if (!type) throw new InputError(`${basename(file)} is not a file VidLab takes (${extname(file) || "no extension"})`);
      const sha256 = await sha256File(file);
      const hit = cachedUpload(sha256);
      if (hit) return hit;
      const running = uploading.get(sha256);
      if (running) return running;

      const send = (async (): Promise<Upload> => {
        const body = await call("/uploads", {
          method: "POST",
          headers: { "Content-Type": type, "X-File-Name": basename(file).replace(/[^\x20-\x7e]/g, "_") },
          body: Bun.file(file),
          signal,
        });
        const data = isRecord(body) && isRecord(body.data) ? body.data : {};
        if (typeof data.url !== "string" || !/^https?:\/\//.test(data.url)) throw new VidlabError("VidLab answered an upload without a link", 502, null, true);
        db?.query(
          `INSERT INTO uploads (sha256, provider, url, mime, kind, bytes, file_name, uploaded_at) VALUES (?, 'vidlab', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sha256) DO UPDATE SET url = excluded.url, mime = excluded.mime, kind = excluded.kind, bytes = excluded.bytes,
             file_name = excluded.file_name, uploaded_at = excluded.uploaded_at`,
        ).run(sha256, data.url, typeof data.mime === "string" ? data.mime : type, typeof data.kind === "string" ? data.kind : type.split("/")[0]!, statSync(file).size, basename(file), now().toISOString());
        return { url: data.url, sha256, cached: false };
      })();
      uploading.set(sha256, send);
      try {
        return await send;
      } finally {
        uploading.delete(sha256);
      }
    },

    async quote(request, { signal } = {}) {
      const body = await call("/generations/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: request.model, input: request.input }),
        signal,
      });
      const data = isRecord(body) && isRecord(body.data) ? body.data : {};
      const quoted = num(data.quoted_usd) ?? num(data.price_usd);
      if (quoted === null) throw new VidlabError("VidLab answered a quote without a price", 502, null, true);
      return {
        quoted_usd: quoted,
        reserved_usd: Math.max(quoted, num(data.reserved_usd) ?? quoted),
        enough_credit: data.enough_credit !== false,
        available_usd: num(data.available_usd),
      };
    },

    async generate(request, { signal } = {}) {
      if (!request.idemKey) throw new Error("A generation needs an idempotency key");
      if (!(request.max_cost_usd > 0)) throw new Error("A generation needs max_cost_usd: quote it first");
      const body = await call("/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": request.idemKey },
        body: JSON.stringify({ model: request.model, input: request.input, max_cost_usd: request.max_cost_usd }),
        signal,
      });
      return parseGeneration(body);
    },

    get,

    async wait(id, { signal, onPoll } = {}) {
      for (;;) {
        if (signal?.aborted) throw new Error("aborted");
        let generation: Generation;
        try {
          generation = await get(id, { wait: waitSeconds || undefined, signal });
        } catch (err) {
          // A dropped connection or a busy server says nothing about the generation: ask again.
          if (signal?.aborted || !(err instanceof VidlabError) || !err.retryable) throw err;
          await Bun.sleep(waitSeconds ? 2000 : 5);
          continue;
        }
        onPoll?.(generation);
        if (generation.status === "succeeded" || generation.status === "failed") return generation;
        // The server held the call open; without that (tests, a proxy that cuts it) pause briefly.
        if (!waitSeconds) await Bun.sleep(5);
      }
    },

    async download(id, dest, { index = 1, signal } = {}) {
      const path = `/generations/${encodeURIComponent(id)}/content${index > 1 ? `/${index}` : ""}`;
      let res: Response;
      try {
        // The answer redirects to the file; fetch follows it and drops the key on the other host.
        res = await doFetch(`${base}${path}`, { headers: auth(), redirect: "follow", signal });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new VidlabError(`The file of ${id} could not be fetched: ${err instanceof Error ? err.message : String(err)}`, 0, null, true);
      }
      // `res.body` is not looked at here: reading the getter makes Bun.write(file, res) hang (Bun 1.3).
      if (!res.ok) throw new VidlabError(`VidLab answered ${res.status} for the file of ${id}`, res.status, null, res.status === 429 || res.status >= 500);
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = `${dest}.part.${process.pid}`;
      try {
        const bytes = await Bun.write(tmp, res);
        if (!bytes) throw new VidlabError(`The file of ${id} came back empty`, 502, null, true);
        renameSync(tmp, dest);
        return { bytes, mime: res.headers.get("content-type") };
      } finally {
        rmSync(tmp, { force: true });
      }
    },
  };
}

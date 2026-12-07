/**
 * The HTTP kernel every local app server shares (`os studio ui`, `os thumb ui`, …):
 * localhost guards, JSON responses, body parsing, safe path decoding and the route matcher.
 *
 * Nothing here knows about any one app. A server builds its own context type and passes it
 * as the `App` parameter of RouteContext / Route / createRouter.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

export const MAX_BODY_BYTES = 64 * 1024;
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Extra fields for the JSON error body. */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export function baseHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...extra,
  });
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: baseHeaders({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    }),
  });
}

export function fail(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return json({ error, ...extra }, status);
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

export interface GuardOptions {
  /**
   * One extra Host the server also answers to (a tunnel), read on every request so tests and
   * long-running servers see env changes. `*.trycloudflare.com` allows any quick tunnel.
   */
  extraHost?: () => string | null | undefined;
}

function isAllowedHost(host: string, port: number, extra: string | null): boolean {
  if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return true;
  if (!extra) return false;
  if (extra === "*.trycloudflare.com") return /^[a-z0-9-]+\.trycloudflare\.com$/.test(host);
  return host === extra;
}

function isAllowedOrigin(origin: string, port: number, extra: string | null): boolean {
  if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  if (!extra) return false;
  if (extra === "*.trycloudflare.com") return /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin);
  return origin === `https://${extra}`;
}

export const MUTATING_METHODS: ReadonlySet<string> = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Host allowlist on every request (DNS-rebinding defence); on mutations also a same-origin
 * Origin and no cross-site Sec-Fetch-Site (CSRF defence). Returns a rejection Response, or
 * null when the request may proceed.
 */
export function guardRequest(req: Request, port: number, options: GuardOptions = {}): Response | null {
  const extra = options.extraHost?.()?.trim().toLowerCase() || null;
  const host = req.headers.get("host")?.trim().toLowerCase() ?? "";
  if (!isAllowedHost(host, port, extra)) return fail(403, "Forbidden host");
  if (MUTATING_METHODS.has(req.method)) {
    const origin = req.headers.get("origin")?.trim().toLowerCase() ?? "";
    if (!isAllowedOrigin(origin, port, extra)) return fail(403, "Forbidden origin");
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return fail(403, "Forbidden cross-site request");
  }
  return null;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/**
 * Decode `/`-separated, percent-encoded path segments and refuse anything that could
 * name a different place: empty, `.`/`..`, embedded slashes or backslashes, NUL, dotfiles.
 */
export function decodeSafeSegments(rest: string): string[] {
  if (!rest) throw new HttpError(400, "Missing media path");
  const out: string[] = [];
  for (const raw of rest.split("/")) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      throw new HttpError(400, "Malformed media path");
    }
    if (!seg || seg === "." || seg === "..") throw new HttpError(400, "Invalid media path");
    if (seg.includes("/") || seg.includes("\\") || seg.includes("\0")) {
      throw new HttpError(400, "Invalid media path");
    }
    if (seg.startsWith(".")) throw new HttpError(403, "Hidden files are not served");
    out.push(seg);
  }
  return out;
}

/** Decode one raw path parameter and require an id alphabet (default: ID_RE). */
export function decodeId(raw: string, label: string, pattern: RegExp = ID_RE): string {
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, `Malformed ${label}`);
  }
  if (!pattern.test(id)) throw new HttpError(400, `Invalid ${label}`);
  return id;
}

function insideLexically(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Resolve `rel` under `baseDir` and prove it stays there, lexically and through symlinks
 * (the target's real path, or its nearest existing parent's). Throws HttpError 403 otherwise.
 */
export function resolveInside(baseDir: string, rel: string): string {
  const base = existsSync(baseDir) ? realpathSync(baseDir) : resolve(baseDir);
  const candidate = resolve(base, rel);
  if (!insideLexically(base, candidate)) throw new HttpError(403, "Forbidden path");
  if (existsSync(candidate)) {
    const real = realpathSync(candidate);
    if (!insideLexically(base, real)) throw new HttpError(403, "Forbidden path");
    return real;
  }
  let parent = dirname(candidate);
  while (parent !== dirname(parent) && !existsSync(parent)) parent = dirname(parent);
  if (existsSync(parent) && !insideLexically(base, realpathSync(parent))) throw new HttpError(403, "Forbidden path");
  return candidate;
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

export type JsonBody = Record<string, unknown>;

export interface ReadJsonOptions {
  /** Largest accepted body, in bytes. Default MAX_BODY_BYTES (64 KiB). */
  maxBytes?: number;
}

export async function readJsonBody(req: Request, options: ReadJsonOptions = {}): Promise<JsonBody> {
  const maxBytes = options.maxBytes ?? MAX_BODY_BYTES;
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Expected application/json");
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "Body too large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "Body too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Body must be a JSON object");
  }
  return body as JsonBody;
}

export function onlyKeys(body: JsonBody, allowed: readonly string[]): void {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length) throw new HttpError(400, `Unknown field(s): ${extra.join(", ")}`);
  if (Object.keys(body).length === 0) throw new HttpError(400, `Expected one of: ${allowed.join(", ")}`);
}

/** Like onlyKeys, for bodies where every field is required: nothing extra, nothing missing. */
export function exactKeys(body: JsonBody, required: readonly string[]): void {
  const extra = Object.keys(body).filter((k) => !required.includes(k));
  if (extra.length) throw new HttpError(400, `Unknown field(s): ${extra.join(", ")}`);
  const missing = required.filter((k) => body[k] === undefined);
  if (missing.length) throw new HttpError(400, `Missing field(s): ${missing.join(", ")}`);
}

export function optBool(body: JsonBody, key: string): boolean | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new HttpError(400, `${key} must be a boolean`);
  return v;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export type RouteMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface RouteContext<App> {
  req: Request;
  url: URL;
  app: App;
  server: ReturnType<typeof Bun.serve>;
  /** Raw (still percent-encoded) `:name` segments. Handlers decode them with decodeId(). */
  params: Record<string, string>;
  /** Raw remainder matched by a trailing `*`, without its leading slash. */
  rest: string;
}

export type RouteHandler<App> = (ctx: RouteContext<App>) => Response | Promise<Response>;

/** One line of the route table: `[method, pattern, handler]`. */
export type Route<App> = readonly [method: RouteMethod, pattern: string, handler: RouteHandler<App>];

export type RouteMatch<App> =
  | { handler: RouteHandler<App>; params: Record<string, string>; rest: string }
  /** The path exists but not for this method. */
  | "method-not-allowed"
  | null;

/**
 * Match one pattern against a raw pathname. `:name` takes one non-empty segment, a trailing
 * `*` takes the rest untouched (so an encoded separator stays inside its segment), and
 * repeated or trailing slashes between fixed segments are ignored.
 */
function matchPattern(pattern: string, pathname: string): { params: Record<string, string>; rest: string } | null {
  const segments = pattern.split("/").filter(Boolean);
  const wildcard = segments.at(-1) === "*";
  if (wildcard) segments.pop();

  const params: Record<string, string> = {};
  let pos = 0;
  for (const seg of segments) {
    while (pathname[pos] === "/") pos++;
    const slash = pathname.indexOf("/", pos);
    const end = slash < 0 ? pathname.length : slash;
    const raw = pathname.slice(pos, end);
    if (!raw) return null;
    if (seg.startsWith(":")) params[seg.slice(1)] = raw;
    else if (seg !== raw) return null;
    pos = end;
  }
  if (wildcard) return { params, rest: pathname[pos] === "/" ? pathname.slice(pos + 1) : "" };
  return /[^/]/.test(pathname.slice(pos)) ? null : { params, rest: "" };
}

/** Compile a route table into a matcher. The first matching line wins; GET also answers HEAD. */
export function createRouter<App>(routes: readonly Route<App>[]): (method: string, pathname: string) => RouteMatch<App> {
  return (method, pathname) => {
    let pathMatched = false;
    for (const [routeMethod, pattern, handler] of routes) {
      const match = matchPattern(pattern, pathname);
      if (!match) continue;
      pathMatched = true;
      if (routeMethod === method || (routeMethod === "GET" && method === "HEAD")) return { handler, ...match };
    }
    return pathMatched ? "method-not-allowed" : null;
  };
}

/**
 * A built single-page app served from a `dist/` folder: hashed assets, an index.html
 * fallback for client routes, and the Content-Security-Policy every page is served under.
 */
import { existsSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { baseHeaders, decodeSafeSegments, fail, HttpError, resolveInside } from "./http.ts";

export const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

export function contentTypeFor(path: string): string {
  return STATIC_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

/** Build a CSP header value from `directive → sources` pairs. */
export function buildCsp(directives: Record<string, string>): string {
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v}`)
    .join("; ");
}

/** The strict default: everything from this origin, no remote scripts, no framing. */
export const DEFAULT_CSP_DIRECTIVES: Readonly<Record<string, string>> = {
  "default-src": "'self'",
  "script-src": "'self'",
  "style-src": "'self' 'unsafe-inline'",
  "font-src": "'self'",
  "img-src": "'self' data: blob:",
  "media-src": "'self' blob:",
  "connect-src": "'self'",
  "object-src": "'none'",
  "base-uri": "'none'",
  "frame-ancestors": "'none'",
  "form-action": "'none'",
};

export interface NotBuiltInfo {
  /** e.g. "Machina Studio" */
  appName: string;
  /** Repo-relative app folder, e.g. "apps/studio". */
  appDir: string;
  /** One line about what already works, as HTML (e.g. the live API path). */
  apiHint: string;
}

function escapeText(s: string): string {
  return s.replace(/[<>&]/g, "");
}

export function notBuiltPage(distDir: string, info: NotBuiltInfo): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeText(info.appName)} not built</title></head>
<body style="font:15px/1.6 ui-monospace,monospace;padding:48px;max-width:640px">
<h1 style="font-size:18px">${escapeText(info.appName)} is not built yet</h1>
<p>No build found at <code>${escapeText(distDir)}</code>.</p>
<pre>cd ${escapeText(info.appDir)}
bun install
bun run build</pre>
<p>${info.apiHint}</p>
</body></html>`;
  return new Response(body, {
    status: 503,
    headers: baseHeaders({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }),
  });
}

export interface ServeStaticOptions {
  csp: string;
  notBuilt: NotBuiltInfo;
  /** X-Frame-Options for the HTML shell. Default DENY. */
  frameOptions?: "DENY" | "SAMEORIGIN";
}

export function serveStatic(req: Request, distDir: string, pathname: string, options: ServeStaticOptions): Response {
  const isShell = pathname === "/" || pathname === "/index.html";

  // Refuse unsafe paths first, built or not. (WHATWG URL parsing folds `%2e%2e` into `..`,
  // so `/api/assets/%2e%2e/%2e%2e/.env` reaches this handler as `/.env`.)
  let segments: string[] = [];
  let abs = "";
  if (!isShell) {
    try {
      segments = decodeSafeSegments(pathname.slice(1));
      abs = resolveInside(distDir, segments.join("/"));
    } catch (err) {
      if (err instanceof HttpError) return fail(err.status, err.message);
      throw err;
    }
  }

  const indexPath = join(distDir, "index.html");
  if (!existsSync(indexPath)) return notBuiltPage(distDir, options.notBuilt);

  const htmlResponse = () =>
    new Response(req.method === "HEAD" ? null : Bun.file(indexPath), {
      headers: baseHeaders({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        "Content-Security-Policy": options.csp,
        "X-Frame-Options": options.frameOptions ?? "DENY",
      }),
    });

  if (isShell) return htmlResponse();

  const rel = segments.join("/");
  if (existsSync(abs) && statSync(abs).isFile()) {
    const immutable = rel.startsWith("assets/");
    return new Response(req.method === "HEAD" ? null : Bun.file(abs), {
      headers: baseHeaders({
        "Content-Type": contentTypeFor(abs),
        "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      }),
    });
  }
  // A missing file with an extension is a real 404; anything else is a client route.
  if (extname(rel)) return fail(404, "Not found");
  return htmlResponse();
}

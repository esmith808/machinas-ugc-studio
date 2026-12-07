/**
 * The built SPA from apps/studio/dist, served by the shared local-app static server under
 * the Studio's Content-Security-Policy.
 */
import { buildCsp, DEFAULT_CSP_DIRECTIVES, serveStatic as serveLocalStatic } from "../../../lib/local-app/static.ts";

/** Everything the SPA shows comes from this origin: no remote images, media or scripts. */
export const CSP = buildCsp({
  ...DEFAULT_CSP_DIRECTIVES,
  "style-src": "'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src": "'self' https://fonts.gstatic.com",
});

const NOT_BUILT = {
  appName: "AI UGC Studio",
  appDir: "apps/studio",
  apiHint: "Run <code>bun run build</code>, then reload. The JSON API under <code>/api/projects</code> is already live.",
} as const;

export function serveStatic(req: Request, distDir: string, pathname: string): Response {
  return serveLocalStatic(req, distDir, pathname, { csp: CSP, notBuilt: NOT_BUILT });
}

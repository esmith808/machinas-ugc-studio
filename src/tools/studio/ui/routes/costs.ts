/**
 * Cost routes: what has been spent and is pending, the two soft caps, and the provider
 * balance. The arithmetic lives in `src/lib/studio/ledger.ts`.
 */
import type { Costs } from "../../../../../apps/studio/src/lib/contract.ts";
import { HttpError, json, onlyKeys, PROJECT_KEY_RE, readJsonBody, type RouteContext } from "../http.ts";

/**
 * `GET /api/costs?project&since&balance` — the ledger's totals plus VidLab's balance. The
 * balance is the last one read; `balance=1` reads it now (cached for a minute, never fatal).
 */
export async function getCostsRoute({ url, app }: RouteContext): Promise<Response> {
  const project = url.searchParams.get("project");
  if (project !== null && !PROJECT_KEY_RE.test(project)) throw new HttpError(400, "Invalid project key");
  const since = url.searchParams.get("since");
  if (since !== null && Number.isNaN(Date.parse(since))) throw new HttpError(400, "since must be an ISO date");
  const fresh = url.searchParams.get("balance");
  if (fresh !== null && fresh !== "1" && fresh !== "0") throw new HttpError(400, "balance must be 1 or 0");
  const costs: Costs = {
    ...app.ledger.summary({ project, since: since === null ? null : new Date(since).toISOString() }),
    balances: { [app.vidlab.provider ?? "vidlab"]: fresh === "1" ? await app.vidlab.balance() : app.vidlab.cachedBalance() },
  };
  return json(costs);
}

/** `PUT /api/costs/caps` — `{project_usd?, apify_daily_usd?}` → the caps now in force. */
export async function putCapsRoute({ req, app }: RouteContext): Promise<Response> {
  const body = await readJsonBody(req);
  onlyKeys(body, ["project_usd", "apify_daily_usd"]);
  try {
    return json({
      caps: app.ledger.setCaps({
        project_usd: body.project_usd as number | undefined,
        apify_daily_usd: body.apify_daily_usd as number | undefined,
      }),
    });
  } catch (err) {
    if (err instanceof RangeError) throw new HttpError(400, err.message);
    throw err;
  }
}

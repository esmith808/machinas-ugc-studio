/**
 * Job routes: quote, enqueue, list, read, cancel, retry. The routes only translate between
 * HTTP and the job runner; every rule lives in `src/lib/studio/jobs.ts`.
 */
import { JOB_STATES, type JobSpecBody, type JobState, type JobsResponse } from "../../../../../apps/studio/src/lib/contract.ts";
import { JobError, type JobSpec } from "../../../../lib/studio/jobs.ts";
import { decodeId, HttpError, type JsonBody, json, PROJECT_KEY_RE, readJsonBody, type RouteContext } from "../http.ts";
import { resolveProject } from "../media.ts";

const MAX_LIST = 500;

/** Run a runner call and turn its refusals into HTTP errors (a `confirm` refusal carries the quote). */
async function withRunner<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof JobError) {
      throw new HttpError(err.status, err.message, { code: err.code, ...(err.quote ? { quote: err.quote } : {}) });
    }
    throw err;
  }
}

/** `{kind, project?, input?, confirm?}` → a runner spec. The project must exist. */
export function parseJobSpec(body: JsonBody, projectsDir: string): JobSpec {
  const extra = Object.keys(body).filter((k) => !["kind", "project", "input", "confirm"].includes(k));
  if (extra.length) throw new HttpError(400, `Unknown field(s): ${extra.join(", ")}`);

  const spec = body as Partial<Record<keyof JobSpecBody, unknown>>;
  if (typeof spec.kind !== "string" || !spec.kind.trim()) throw new HttpError(400, "kind is required");

  let project: string | null = null;
  if (spec.project !== undefined && spec.project !== null) {
    if (typeof spec.project !== "string" || !PROJECT_KEY_RE.test(spec.project)) throw new HttpError(400, "Invalid project key");
    resolveProject(projectsDir, spec.project);
    project = spec.project;
  }

  if (spec.input !== undefined && (spec.input === null || typeof spec.input !== "object" || Array.isArray(spec.input))) {
    throw new HttpError(400, "input must be a JSON object");
  }
  if (spec.confirm !== undefined && typeof spec.confirm !== "boolean") throw new HttpError(400, "confirm must be a boolean");

  return {
    kind: spec.kind.trim(),
    project_key: project,
    input: (spec.input as Record<string, unknown> | undefined) ?? {},
    confirm: spec.confirm === true,
  };
}

/** `POST /api/jobs/quote` — what it would cost. Free, changes nothing. */
export async function quoteJobRoute({ req, app }: RouteContext): Promise<Response> {
  const spec = parseJobSpec(await readJsonBody(req), app.projectsDir);
  return json(await withRunner(() => app.runner.quote(spec)));
}

/** `POST /api/jobs` — enqueue. 202 with the job; 409 with the quote when it needs confirmation. */
export async function createJobRoute({ req, app }: RouteContext): Promise<Response> {
  const spec = parseJobSpec(await readJsonBody(req), app.projectsDir);
  return json({ job: await withRunner(() => app.runner.enqueue(spec)) }, 202);
}

/** `GET /api/jobs?project&state&limit` — newest first. */
export function listJobsRoute({ url, app }: RouteContext): Response {
  const project = url.searchParams.get("project");
  if (project !== null && !PROJECT_KEY_RE.test(project)) throw new HttpError(400, "Invalid project key");
  const state = url.searchParams.get("state");
  if (state !== null && !JOB_STATES.includes(state as JobState)) {
    throw new HttpError(400, `state must be one of ${JOB_STATES.join(", ")}`);
  }
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? undefined : Number(rawLimit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST)) {
    throw new HttpError(400, `limit must be an integer between 1 and ${MAX_LIST}`);
  }
  const body: JobsResponse = { jobs: app.runner.list({ project, state: state as JobState | null, limit }) };
  return json(body);
}

/** `GET /api/jobs/kinds` — the kinds this build can run. */
export function listJobKindsRoute({ app }: RouteContext): Response {
  return json({ kinds: app.runner.kinds() });
}

/** `GET /api/jobs/:id` */
export function getJobRoute({ app, params }: RouteContext): Response {
  const id = decodeId(params.id!, "job id");
  const job = app.runner.get(id);
  if (!job) throw new HttpError(404, `Job not found: ${id}`);
  return json({ job });
}

/** `POST /api/jobs/:id/cancel` */
export async function cancelJobRoute({ app, params }: RouteContext): Promise<Response> {
  const id = decodeId(params.id!, "job id");
  return json({ job: await withRunner(() => app.runner.cancel(id)) });
}

/** `POST /api/jobs/:id/retry` */
export async function retryJobRoute({ app, params }: RouteContext): Promise<Response> {
  const id = decodeId(params.id!, "job id");
  return json({ job: await withRunner(() => app.runner.retry(id)) });
}

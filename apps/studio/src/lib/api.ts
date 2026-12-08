import type {
  AssetCreateBody,
  AssetPatch,
  Caps,
  CatalogResponse,
  Costs,
  EditPatch,
  Job,
  JobKindInfo,
  JobSpecBody,
  JobState,
  JobsResponse,
  GetHookdImportResult,
  LibraryItemDetail,
  LibraryItemsResponse,
  LibraryScrapesResponse,
  LibrarySort,
  ModelKind,
  MontageState,
  NamedExport,
  ProjectExports,
  MusicPatch,
  Platform,
  ProjectDetail,
  ProjectPatch,
  ProjectsResponse,
  Quote,
  ReferencePatch,
  ReferenceSaveBody,
  SequencePatch,
  TakePatch,
  VoicePatch,
  VoicesResponse,
} from "./contract.ts";

/** One page of a research feed. Empty and null fields are left out of the query. */
export interface FeedQuery {
  platform: Platform;
  scrape?: string | null;
  q?: string | null;
  sort?: LibrarySort | null;
  min_lift?: number | null;
  min_views?: number | null;
  max_s?: number | null;
  cursor?: string | null;
  limit?: number | null;
}

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The parsed error body: a 409 from `POST /api/jobs` carries the `quote` to confirm. */
    readonly body: Record<string, unknown> | null = null,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: "no-store", credentials: "same-origin" });
  } catch {
    throw new ApiFailure(0, "Studio server is offline. Is `bun run start` running?");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON (e.g. a proxy error page)
  }
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : res.statusText;
    throw new ApiFailure(
      res.status,
      msg || `Request failed (${res.status})`,
      body && typeof body === "object" ? (body as Record<string, unknown>) : null,
    );
  }
  return body as T;
}

const seg = encodeURIComponent;

function send<T>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
}

function query(params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
  return q.size ? `?${q}` : "";
}

export const api = {
  projects: () => request<ProjectsResponse>("/api/projects"),
  createProject: (body: { slug: string; title?: string; format?: "ugc-ads" | "fiction-showcase"; aspect_ratio?: "9:16" | "16:9" | "1:1" | "4:5" }) =>
    send<ProjectDetail>("POST", "/api/projects", body),
  project: (key: string) => request<ProjectDetail>(`/api/projects/${seg(key)}`),
  /** The Script step's save. Rejects with status 409 when the project changed since `if_updated_at`. */
  patchProject: (key: string, body: ProjectPatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}`, body),
  createAsset: (key: string, body: AssetCreateBody) => send<ProjectDetail>("POST", `/api/projects/${seg(key)}/assets`, body),
  patchSequence: (key: string, seqId: string, body: SequencePatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/sequences/${seg(seqId)}`, body),
  patchAsset: (key: string, assetId: string, body: AssetPatch) =>
    send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/assets/${seg(assetId)}`, body),
  patchTake: (key: string, seqId: string, takeId: string, body: TakePatch) =>
    send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/sequences/${seg(seqId)}/takes/${seg(takeId)}`, body),

  jobs: (filter: { project?: string | null; state?: JobState | null } = {}) =>
    request<JobsResponse>(`/api/jobs${query({ project: filter.project, state: filter.state })}`),
  jobKinds: () => request<{ kinds: JobKindInfo[] }>("/api/jobs/kinds"),
  quoteJob: (spec: JobSpecBody) => send<Quote>("POST", "/api/jobs/quote", spec),
  /** Rejects with an ApiFailure (status 409, `body.quote`) when the budget needs confirmation. */
  enqueueJob: (spec: JobSpecBody) => send<{ job: Job }>("POST", "/api/jobs", spec),
  cancelJob: (id: string) => send<{ job: Job }>("POST", `/api/jobs/${seg(id)}/cancel`),
  retryJob: (id: string) => send<{ job: Job }>("POST", `/api/jobs/${seg(id)}/retry`),

  searchGetHookd: (body: { project: string; query: string; limit: number; platform?: string; format?: string }) => send<GetHookdImportResult>("POST", "/api/library/gethookd/search", body),
  importGetHookd: (body: { project: string; query: string; ads: unknown }) => send<GetHookdImportResult>("POST", "/api/library/gethookd/import", body),
  libraryItems: (feed: FeedQuery) => request<LibraryItemsResponse>(`/api/library/items${query({ ...feed })}`),
  libraryItem: (id: string) => request<LibraryItemDetail>(`/api/library/items/${seg(id)}`),
  libraryScrapes: (project: string | null, platform: Platform) => request<LibraryScrapesResponse>(`/api/library/scrapes${query({ project, platform })}`),
  saveReference: (key: string, body: ReferenceSaveBody) => send<ProjectDetail>("POST", `/api/projects/${seg(key)}/references`, body),
  patchReference: (key: string, refId: string, body: ReferencePatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/references/${seg(refId)}`, body),
  removeReference: (key: string, refId: string) => send<ProjectDetail>("DELETE", `/api/projects/${seg(key)}/references/${seg(refId)}`),

  /** `balance` asks the server to read the provider balance now instead of showing the last one. */
  costs: (project: string | null, balance = false) => request<Costs>(`/api/costs${query({ project, balance: balance ? 1 : null })}`),
  models: (kind: ModelKind) => request<CatalogResponse>(`/api/catalog/models${query({ kind })}`),
  /** The montage build as it stands: stages, the converted voice, the timeline, the log. */
  projectExports: (key: string) => request<ProjectExports>(`/api/projects/${seg(key)}/exports`),
  saveCurrentExport: (key: string, id: string, title: string) => send<NamedExport>("POST", `/api/projects/${seg(key)}/exports`, { id, title }),
  montage: (key: string) => request<MontageState>(`/api/projects/${seg(key)}/montage`),
  patchVoice: (key: string, body: VoicePatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/voice`, body),
  patchMusic: (key: string, body: MusicPatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/music`, body),
  patchEdit: (key: string, body: EditPatch) => send<ProjectDetail>("PATCH", `/api/projects/${seg(key)}/edit`, body),
  /** Show a project file in Finder. Rejects with status 501 where there is no Finder. */
  reveal: (key: string, file: string) => send<{ ok: true; file: string; abs: string }>("POST", `/api/projects/${seg(key)}/reveal`, { file }),
  /** The ElevenLabs voices. Always answers; `problem` says why the list is empty. */
  voices: () => request<VoicesResponse>("/api/catalog/voices"),
  setCaps: (caps: Partial<Caps>) => send<{ caps: Caps }>("PUT", "/api/costs/caps", caps),
};

export function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

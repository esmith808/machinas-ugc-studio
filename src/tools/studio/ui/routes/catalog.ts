/**
 * Catalogue routes: the models VidLab offers now, with the params and prices the pickers are
 * drawn from, and the ElevenLabs voices with their samples. Nothing about a model or a voice
 * is hard-coded in the SPA; the lists are read live and cached for an hour by the clients.
 */
import { type CatalogResponse, DEFAULT_MODELS, MODEL_KINDS, type ModelKind, type VoicesResponse } from "../../../../../apps/studio/src/lib/contract.ts";
import { isVoiceId } from "../../../../lib/studio/providers/elevenlabs.ts";
import { HttpError, json, type RouteContext } from "../http.ts";
import { streamFile } from "../media.ts";

/** `GET /api/catalog/models?kind=image|video|audio` */
export async function listModelsRoute({ url, app }: RouteContext): Promise<Response> {
  const kind = url.searchParams.get("kind") ?? "video";
  if (!MODEL_KINDS.includes(kind as ModelKind)) throw new HttpError(400, `kind must be one of ${MODEL_KINDS.join(", ")}`);
  let models: CatalogResponse["models"];
  try {
    models = await app.vidlab.models(kind as ModelKind);
  } catch (err) {
    throw new HttpError(502, `The provider's model list could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  const preferred = DEFAULT_MODELS[kind as ModelKind];
  const body: CatalogResponse = {
    kind: kind as ModelKind,
    models,
    default_model: (models.find((m) => m.id === preferred) ?? models.find((m) => m.featured) ?? models[0])?.id ?? null,
    fetched_at: app.vidlab.modelsFetchedAt(kind as ModelKind) ?? new Date().toISOString(),
  };
  return json(body);
}

const previewUrl = (id: string) => `/api/catalog/voices/${encodeURIComponent(id)}/preview`;

/**
 * `GET /api/catalog/voices` — the account's voices (Studio's two quick picks first) and the
 * credits left this period. Always 200: without a key, or with ElevenLabs down, the list is
 * empty and `problem` says why, so the Audio step can still show what is already converted.
 */
export async function listVoicesRoute({ app }: RouteContext): Promise<Response> {
  const body: VoicesResponse = { voices: [], credits: null, problem: null, fetched_at: null };
  try {
    const voices = await app.elevenlabs.voices();
    body.voices = voices.map(({ has_sample, ...voice }) => ({ ...voice, preview_url: has_sample ? previewUrl(voice.voice_id) : null }));
    body.fetched_at = app.elevenlabs.voicesFetchedAt();
    body.credits = await app.elevenlabs.credits().catch(() => null);
  } catch (err) {
    body.problem = err instanceof Error ? err.message : String(err);
  }
  return json(body);
}

/**
 * `GET /api/catalog/voices/:id/preview` — a voice's sample, from Studio's own disk cache. The
 * browser never talks to ElevenLabs, so the page's CSP stays `media-src 'self'`.
 */
export async function voicePreviewRoute({ req, app, params }: RouteContext): Promise<Response> {
  let id: string;
  try {
    id = decodeURIComponent(params.id!);
  } catch {
    throw new HttpError(400, "Malformed voice id");
  }
  if (!isVoiceId(id)) throw new HttpError(400, "Invalid voice id");
  let sample: Awaited<ReturnType<typeof app.elevenlabs.preview>>;
  try {
    sample = await app.elevenlabs.preview(id);
  } catch (err) {
    throw new HttpError(502, `The voice sample could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!sample) throw new HttpError(404, "This voice has no sample");
  return streamFile(req, sample.file, sample.mime, "private, max-age=86400");
}

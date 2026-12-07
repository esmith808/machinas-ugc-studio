/**
 * The live model catalogue, one read per kind per page load. Nothing about a model is written
 * into the SPA: pickers, limits and prices all come from here.
 */
import { api, describeError } from "./api.ts";
import type { CatalogModel, CatalogResponse, ModelKind, VoicesResponse } from "./contract.ts";
import { createStore, type Store, useStore } from "./store.ts";

export interface CatalogState {
  models: CatalogModel[];
  default_model: string | null;
  /** Null once loaded; the reason when the list could not be read. */
  error: string | null;
  loaded: boolean;
}

const EMPTY: CatalogState = { models: [], default_model: null, error: null, loaded: false };
const stores = new Map<ModelKind, Store<CatalogState>>();

function load(kind: ModelKind, store: Store<CatalogState>): void {
  api.models(kind).then(
    (res: CatalogResponse) => store.set({ models: res.models, default_model: res.default_model, error: null, loaded: true }),
    (err: unknown) => store.set({ ...EMPTY, error: describeError(err), loaded: true }),
  );
}

/** The models of one kind. Empty (not loaded) on the first render, then the live list. */
export function useCatalog(kind: ModelKind): CatalogState {
  let store = stores.get(kind);
  if (!store) {
    store = createStore(EMPTY);
    stores.set(kind, store);
    load(kind, store);
  }
  return useStore(store);
}

/** The model a picker shows as chosen: the remembered one when still listed, else the default. */
export function chosenModel(catalog: Pick<CatalogState, "models" | "default_model">, remembered: string | null | undefined): CatalogModel | null {
  return catalog.models.find((m) => m.id === remembered) ?? catalog.models.find((m) => m.id === catalog.default_model) ?? catalog.models[0] ?? null;
}

// ---------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------

/** The ElevenLabs voices and the credits left. Null until first read. */
const voicesStore = createStore<VoicesResponse | null>(null);
let voicesAsked = false;

/** Read the voices again (after a conversion, the credits have moved). */
export function loadVoices(): void {
  voicesAsked = true;
  api.voices().then(
    (res) => voicesStore.set(res),
    (err: unknown) => voicesStore.set({ voices: voicesStore.get()?.voices ?? [], credits: null, problem: describeError(err), fetched_at: null }),
  );
}

/** One read per page load; the server keeps its own one-hour cache behind it. */
export function useVoices(): VoicesResponse | null {
  if (!voicesAsked) loadVoices();
  return useStore(voicesStore);
}

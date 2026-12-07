/**
 * The project store: the project list, the open project's detail, the writes each step makes,
 * the editing lock, and the one toast.
 *
 * It is invalidated by events, not by a clock: a `project` event from the live stream
 * triggers a refetch. Polling (every 3 s) only runs while the stream is down. Neither
 * replaces what the operator is typing: while a note or trim field is focused the refetch
 * waits, and runs once the field is released.
 * A mutation bumps an epoch; any fetch that started before it is discarded on arrival.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiFailure, api, describeError } from "../lib/api.ts";
import type {
  AssetCreateBody,
  AssetPatch,
  Board,
  EditPatch,
  FileInfo,
  MusicPatch,
  ProjectDetail,
  ProjectPatch,
  ProjectSummary,
  ReferencePatch,
  SequencePatch,
  TakePatch,
  VoicePatch,
} from "../lib/contract.ts";
import { costsStore, useStore } from "../lib/store.ts";
import { connectLive, streamStore, type LiveState } from "./live.tsx";

export const POLL_MS = 3000;

/** What every step receives: the open project and the step's own selection from the URL. */
export interface StepProps {
  detail: ProjectDetail;
  sub: string | null;
}

export interface Toast {
  id: number;
  text: string;
  tone: "neutral" | "ok";
}

/** How a script save ended: saved, refused because the project moved on, or failed. */
export type ScriptSave = { ok: true; detail: ProjectDetail } | { ok: false; conflict: boolean; message: string };

interface StudioApi {
  projects: ProjectSummary[] | null;
  projectsDir: string | null;
  /** The project in the URL; null on the projects home. */
  activeKey: string | null;
  detail: ProjectDetail | null;
  detailMissing: boolean;
  live: LiveState;
  lastSync: number | null;
  /** Hold while an input is focused; call the returned function to release. */
  holdEditing: () => () => void;
  /** The Script step's whole-document save. Says nothing itself: the step shows the outcome. */
  saveScript: (patch: ProjectPatch) => Promise<ScriptSave>;
  createAsset: (body: AssetCreateBody) => Promise<boolean>;
  updateAsset: (assetId: string, patch: AssetPatch) => Promise<boolean>;
  updateSequence: (seqId: string, patch: SequencePatch) => Promise<boolean>;
  updateTake: (seqId: string, takeId: string, patch: TakePatch) => Promise<boolean>;
  /** Save a library item onto a Moodboard board (or move it there if it is already saved). */
  saveReference: (itemId: string, board: Board) => Promise<boolean>;
  updateReference: (refId: string, patch: ReferencePatch) => Promise<boolean>;
  removeReference: (refId: string) => Promise<boolean>;
  /** The Speech-to-Speech voice and its settings. */
  updateVoice: (patch: VoicePatch, okText?: string) => Promise<boolean>;
  /** The music bed: which track, how loud, ducked or not. */
  updateMusic: (patch: MusicPatch, okText?: string) => Promise<boolean>;
  /** Caption settings and chunks, the overlay switch, the loudness targets. */
  updateEdit: (patch: EditPatch, okText?: string) => Promise<boolean>;
  /** Show a project file in Finder. */
  reveal: (file: string) => Promise<void>;
  file: (f: string | null | undefined) => FileInfo | null;
  toast: Toast | null;
  notify: (text: string, tone?: Toast["tone"]) => void;
}

const StudioContext = createContext<StudioApi | null>(null);

export function useStudio(): StudioApi {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio outside StudioProvider");
  return ctx;
}

function sameJson<T>(prev: T, next: T): T {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

type Reach = "connecting" | "ok" | "offline";

export function StudioProvider({ routeKey, children }: { routeKey: string | null; children: ReactNode }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectsDir, setProjectsDir] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailMissing, setDetailMissing] = useState(false);
  const [reach, setReach] = useState<Reach>("connecting");
  const [hidden, setHidden] = useState(() => document.hidden);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const [editingCount, setEditingCount] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const stream = useStore(streamStore);

  const activeKey = routeKey;
  const keyRef = useRef(activeKey);
  keyRef.current = activeKey;
  const epoch = useRef(0);
  const inflight = useRef(false);
  const editing = useRef(0);
  /** A change arrived while a field was focused or a fetch was running. */
  const stale = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((text: string, tone: Toast["tone"] = "neutral") => {
    setToast({ id: Date.now(), text, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const refresh = useCallback(async () => {
    if (inflight.current) {
      stale.current = true;
      return;
    }
    inflight.current = true;
    stale.current = false;
    const started = epoch.current;
    try {
      const list = await api.projects();
      const key = keyRef.current;
      let next: ProjectDetail | null = null;
      let missing = false;
      if (key) {
        try {
          next = await api.project(key);
        } catch (err) {
          if (err instanceof ApiFailure && err.status === 404) missing = true;
          else throw err;
        }
      }
      if (epoch.current !== started) return;
      setProjects((prev) => sameJson(prev, list.projects));
      setProjectsDir(list.projects_dir);
      setDetail((prev) => (next && prev ? sameJson(prev, next) : next));
      setDetailMissing(missing);
      setLastSync(Date.now());
      setReach("ok");
    } catch {
      if (epoch.current === started) setReach("offline");
    } finally {
      inflight.current = false;
      if (stale.current && editing.current === 0) void refresh();
    }
  }, []);

  /** Refetch now, or as soon as the operator stops typing. */
  const invalidate = useCallback(() => {
    if (editing.current > 0 || document.hidden) stale.current = true;
    else void refresh();
  }, [refresh]);

  const loadCosts = useCallback(async () => {
    try {
      costsStore.set(await api.costs(keyRef.current));
    } catch {
      // offline: the chip keeps its last value
    }
  }, []);

  // First load, and again whenever the open project changes.
  useEffect(() => {
    epoch.current += 1;
    inflight.current = false;
    void refresh();
    void loadCosts();
  }, [activeKey, refresh, loadCosts]);

  // The live stream: a project changed on disk, or the stream came back.
  useEffect(
    () =>
      connectLive({
        onProject: invalidate,
        onOpen: () => {
          invalidate();
          void loadCosts();
        },
      }),
    [invalidate, loadCosts],
  );

  // Fallback while the stream is down, and catch-up when the tab comes back.
  useEffect(() => {
    const tick = () => {
      if (streamStore.get() !== "open") invalidate();
    };
    const id = setInterval(tick, POLL_MS);
    const onVisibility = () => {
      setHidden(document.hidden);
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [invalidate, refresh]);

  const holdEditing = useCallback(() => {
    editing.current += 1;
    setEditingCount((n) => n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      editing.current = Math.max(0, editing.current - 1);
      setEditingCount((n) => Math.max(0, n - 1));
      if (editing.current === 0 && stale.current) void refresh();
    };
  }, [refresh]);

  const live: LiveState =
    reach === "offline"
      ? "offline"
      : reach === "connecting"
        ? "connecting"
        : hidden
          ? "hidden"
          : editingCount > 0
            ? "editing"
            : stream === "open"
              ? "live"
              : "polling";

  const applyMutation = useCallback(
    async (run: () => Promise<ProjectDetail>, okText?: string) => {
      epoch.current += 1;
      try {
        const next = await run();
        if (next.summary.key === keyRef.current) setDetail(next);
        setProjects((prev) => (prev ? prev.map((p) => (p.key === next.summary.key ? next.summary : p)) : prev));
        if (okText) notify(okText, "ok");
        return true;
      } catch (err) {
        notify(describeError(err));
        return false;
      }
    },
    [notify],
  );

  const saveScript = useCallback(async (patch: ProjectPatch): Promise<ScriptSave> => {
    const key = keyRef.current;
    if (!key) return { ok: false, conflict: false, message: "No project is open" };
    epoch.current += 1;
    try {
      const next = await api.patchProject(key, patch);
      if (next.summary.key === keyRef.current) setDetail(next);
      setProjects((prev) => (prev ? prev.map((p) => (p.key === next.summary.key ? next.summary : p)) : prev));
      return { ok: true, detail: next };
    } catch (err) {
      return { ok: false, conflict: err instanceof ApiFailure && err.status === 409, message: describeError(err) };
    }
  }, []);

  const createAsset = useCallback(
    (body: AssetCreateBody) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.createAsset(key, body), `${body.id} added`);
    },
    [applyMutation],
  );

  const updateSequence = useCallback(
    (seqId: string, patch: SequencePatch) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.patchSequence(key, seqId, patch));
    },
    [applyMutation],
  );

  const updateAsset = useCallback(
    (assetId: string, patch: AssetPatch) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      const okText =
        typeof patch.hero_version === "number"
          ? `Hero locked · ${assetId} v${patch.hero_version}`
          : patch.hero_version === null
            ? `${assetId} unlocked`
            : patch.approved === true
          ? `${assetId} locked`
          : patch.approved === false
            ? `${assetId} unlocked`
            : patch.rejected === true
              ? `${assetId} rejected`
              : patch.note !== undefined
                ? "Note saved"
                : undefined;
      return applyMutation(() => api.patchAsset(key, assetId, patch), okText);
    },
    [applyMutation],
  );

  const updateTake = useCallback(
    (seqId: string, takeId: string, patch: TakePatch) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      const okText =
        patch.picked === true
          ? `${takeId} wins ${seqId}`
          : patch.picked === false
            ? `${takeId} unpicked`
            : patch.in_s !== undefined || patch.out_s !== undefined
              ? "Trim saved"
              : patch.note !== undefined
                ? "Note saved"
                : undefined;
      return applyMutation(() => api.patchTake(key, seqId, takeId, patch), okText);
    },
    [applyMutation],
  );

  const saveReference = useCallback(
    (itemId: string, board: Board) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.saveReference(key, { item_id: itemId, board }), `Saved to ${board[0]!.toUpperCase()}${board.slice(1)}`);
    },
    [applyMutation],
  );

  const updateReference = useCallback(
    (refId: string, patch: ReferencePatch) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.patchReference(key, refId, patch), patch.board ? `Moved to ${patch.board[0]!.toUpperCase()}${patch.board.slice(1)}` : patch.note !== undefined ? "Note saved" : undefined);
    },
    [applyMutation],
  );

  const removeReference = useCallback(
    (refId: string) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.removeReference(key, refId), "Removed from the Moodboard");
    },
    [applyMutation],
  );

  const updateVoice = useCallback(
    (patch: VoicePatch, okText?: string) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.patchVoice(key, patch), okText);
    },
    [applyMutation],
  );

  const updateMusic = useCallback(
    (patch: MusicPatch, okText?: string) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.patchMusic(key, patch), okText);
    },
    [applyMutation],
  );

  const updateEdit = useCallback(
    (patch: EditPatch, okText?: string) => {
      const key = keyRef.current;
      if (!key) return Promise.resolve(false);
      return applyMutation(() => api.patchEdit(key, patch), okText);
    },
    [applyMutation],
  );

  const reveal = useCallback(
    async (file: string) => {
      const key = keyRef.current;
      if (!key) return;
      try {
        await api.reveal(key, file);
        notify("Shown in Finder", "ok");
      } catch (err) {
        notify(describeError(err));
      }
    },
    [notify],
  );

  const scopedDetail = detail && detail.summary.key === activeKey ? detail : null;

  const file = useCallback(
    (f: string | null | undefined) => (f && scopedDetail ? (scopedDetail.files[f] ?? null) : null),
    [scopedDetail],
  );

  const value = useMemo<StudioApi>(
    () => ({
      projects,
      projectsDir,
      activeKey,
      detail: scopedDetail,
      detailMissing,
      live,
      lastSync,
      holdEditing,
      saveScript,
      createAsset,
      updateAsset,
      updateSequence,
      updateTake,
      saveReference,
      updateReference,
      removeReference,
      updateVoice,
      updateMusic,
      updateEdit,
      reveal,
      file,
      toast,
      notify,
    }),
    [projects, projectsDir, activeKey, scopedDetail, detailMissing, live, lastSync, holdEditing, saveScript, createAsset, updateAsset, updateSequence, updateTake, saveReference, updateReference, removeReference, updateVoice, updateMusic, updateEdit, reveal, file, toast, notify],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

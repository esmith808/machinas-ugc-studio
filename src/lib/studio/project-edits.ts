/**
 * The edits the Script, Images, Clips, Audio and Montage steps make to a project, as rules on the project
 * itself. Each function changes a `StudioProject` in place and is meant to run inside
 * `mutateProject()`; it throws `EditRefusal` (with the HTTP status the server answers) when
 * the edit is not allowed. Parsing request bodies is the routes' job; nothing here knows HTTP.
 */
import type { AssetCreateBody, AssetPatch, Brief, EditPatch, MusicPatch, ScriptClip, SequencePatch, TakePatch, VoicePatch } from "../../../apps/studio/src/lib/contract.ts";
import { MAX_IMAGE_REFS, nextClipId } from "../../../apps/studio/src/lib/wiring.ts";
import type { StudioAsset, StudioProject, StudioSequence, StudioTake } from "../studio-project.ts";

export class EditRefusal extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

export function applyBrief(project: StudioProject, brief: Partial<Brief>): void {
  Object.assign(project.brief, brief);
}

/**
 * Replace the script with `clips`, in order. A row with an id updates that clip and keeps
 * everything generated for it; a row without one is a new clip; a clip left out is removed,
 * which is refused while it has takes (they were paid for).
 */
export function applyScript(project: StudioProject, clips: readonly ScriptClip[]): void {
  const byId = new Map(project.sequences.map((s) => [s.id, s]));
  const named = clips.flatMap((c) => (c.id ? [c.id] : []));
  if (new Set(named).size !== named.length) throw new EditRefusal(400, "A clip id appears twice");
  for (const id of named) if (!byId.has(id)) throw new EditRefusal(409, `Clip ${id} no longer exists: reload the script`);

  const kept = new Set(named);
  for (const seq of project.sequences) {
    if (!kept.has(seq.id) && seq.takes.length) throw new EditRefusal(409, `${seq.id} has ${seq.takes.length} take${seq.takes.length === 1 ? "" : "s"}: a clip with takes cannot be removed`);
  }

  const taken = new Set(project.sequences.map((s) => s.id));
  const next: StudioSequence[] = [];
  for (const clip of clips) {
    let seq = clip.id ? byId.get(clip.id)! : null;
    if (!seq) {
      const id = nextClipId(taken);
      taken.add(id);
      // A new clip is wired like the one before it: same creator, same product.
      const before = next.at(-1) ?? project.sequences.at(-1) ?? null;
      const refs = before ? [...(before.image_refs.length ? before.image_refs : before.asset_refs)] : [];
      seq = { id, duration_s: clip.duration_s, beats: [], asset_refs: [...refs], takes: [], line: "", caption: null, visual: "", image_refs: refs, audio_ref: null };
    }
    seq.title = clip.title;
    seq.line = clip.line;
    seq.caption = clip.caption;
    seq.visual = clip.visual;
    seq.duration_s = clip.duration_s;
    next.push(seq);
  }
  // The first clip sets the voice; every clip made after it speaks in it.
  next.forEach((seq, i) => {
    if (!byId.has(seq.id)) seq.audio_ref = i === 0 ? null : "voice";
  });
  project.sequences = next;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

function assetOf(project: StudioProject, assetId: string): StudioAsset {
  const asset = project.assets.find((a) => a.id === assetId);
  if (!asset) throw new EditRefusal(404, `Asset not found: ${assetId}`);
  return asset;
}

export function addAsset(project: StudioProject, body: AssetCreateBody): void {
  if (project.assets.some((a) => a.id === body.id)) throw new EditRefusal(409, `An image named ${body.id} already exists`);
  project.assets.push({
    id: body.id,
    kind: body.kind,
    ...(body.description ? { description: body.description } : {}),
    prompt: "",
    model: null,
    versions: [],
    approved: false,
    rejected: false,
    note: null,
    hero_version: null,
    seed_refs: [],
  });
}

export function applyAssetPatch(project: StudioProject, assetId: string, patch: AssetPatch): void {
  const asset = assetOf(project, assetId);
  // `approved` is the master switch; the store keeps `hero_version` in step with it.
  if (patch.approved !== undefined) {
    asset.approved = patch.approved;
    if (patch.approved) asset.rejected = false;
  }
  if (patch.rejected !== undefined) {
    asset.rejected = patch.rejected;
    if (patch.rejected) asset.approved = false;
  }
  if (patch.note !== undefined) asset.note = patch.note;
  if (patch.prompt !== undefined) asset.prompt = patch.prompt;
  if (patch.model !== undefined) asset.model = patch.model;
  if (patch.seed_refs !== undefined) {
    for (const id of patch.seed_refs) {
      const ref = project.references.find((r) => r.id === id);
      if (!ref) throw new EditRefusal(400, `${id} is not one of this project's references`);
      if (ref.kind !== "image") throw new EditRefusal(400, `${id} is a video: an image is seeded from image pins`);
    }
    asset.seed_refs = [...patch.seed_refs];
  }
  if (patch.hero_version !== undefined) {
    if (patch.hero_version === null) {
      asset.approved = false;
      asset.hero_version = null;
    } else {
      if (!asset.versions.some((v) => v.version === patch.hero_version)) throw new EditRefusal(400, `${assetId} has no version ${patch.hero_version}`);
      // Lock Hero: locked ⇔ approved.
      asset.approved = true;
      asset.rejected = false;
      asset.hero_version = patch.hero_version;
    }
  }
}

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

function sequenceOf(project: StudioProject, seqId: string): StudioSequence {
  const sequence = project.sequences.find((s) => s.id === seqId);
  if (!sequence) throw new EditRefusal(404, `Sequence not found: ${seqId}`);
  return sequence;
}

export function applySequencePatch(project: StudioProject, seqId: string, patch: SequencePatch): void {
  const seq = sequenceOf(project, seqId);
  if (patch.visual !== undefined) seq.visual = patch.visual;
  if (patch.image_refs !== undefined) {
    if (patch.image_refs.length > MAX_IMAGE_REFS) throw new EditRefusal(400, `A clip carries at most ${MAX_IMAGE_REFS} images`);
    for (const id of patch.image_refs) if (!project.assets.some((a) => a.id === id)) throw new EditRefusal(400, `${id} is not one of this project's images`);
    seq.image_refs = [...patch.image_refs];
    // The v1 list is what `image_refs` falls back to when empty: keep it the same list, so
    // taking the last image off a clip really takes it off.
    seq.asset_refs = [...patch.image_refs];
  }
  if (patch.audio_ref !== undefined) seq.audio_ref = patch.audio_ref;
  if (patch.models !== undefined) {
    if (patch.models.length) seq.models = [...patch.models];
    else delete seq.models;
  }
}

/**
 * Review one take: winner, trims, note. Returns the take whose voice should now be extracted
 * (the first clip's newly locked winner, when the project's voice is not already its), or null.
 */
export function applyTakePatch(project: StudioProject, seqId: string, takeId: string, patch: TakePatch): { voice_from: string | null } {
  const sequence = sequenceOf(project, seqId);
  const take: StudioTake | undefined = sequence.takes.find((t) => t.take_id === takeId);
  if (!take) throw new EditRefusal(404, `Take not found: ${takeId}`);

  const nextIn = patch.in_s !== undefined ? patch.in_s : take.in_s;
  const nextOut = patch.out_s !== undefined ? patch.out_s : take.out_s;
  if (nextIn !== null && nextOut !== null && nextIn >= nextOut) throw new EditRefusal(400, "in_s must be less than out_s");
  const limit = take.duration_s;
  if (limit !== null && limit > 0) {
    if (nextIn !== null && nextIn >= limit) throw new EditRefusal(400, `in_s must be below the take's ${limit}s duration`);
    if (nextOut !== null && nextOut > limit + 0.05) throw new EditRefusal(400, `out_s cannot pass the take's ${limit}s duration`);
  }
  if (patch.picked === true && take.status !== "completed") throw new EditRefusal(409, `Only completed takes can win (this one is ${take.status})`);

  if (patch.picked === true) {
    for (const sibling of sequence.takes) sibling.picked = sibling.take_id === take.take_id;
  } else if (patch.picked === false) {
    take.picked = false;
  }
  take.in_s = nextIn;
  take.out_s = nextOut;
  if (patch.note !== undefined) take.note = patch.note;

  const setsVoice =
    patch.picked === true &&
    project.sequences[0]?.id === sequence.id &&
    take.file !== null &&
    take.has_audio !== false &&
    !(project.voice.ref_file && project.voice.from_take === take.take_id);
  return { voice_from: setsVoice ? take.take_id : null };
}

// ---------------------------------------------------------------------------
// Voice, music and the montage edit
// ---------------------------------------------------------------------------

/** Most hand-set caption chunks one clip keeps, and the longest one. */
export const MAX_CHUNKS = 40;
export const MAX_CHUNK_CHARS = 80;

/** The voice every clip is converted to, and how. Turning it on needs a voice. */
export function applyVoicePatch(project: StudioProject, patch: VoicePatch): void {
  if (patch.sts) Object.assign(project.voice.sts, patch.sts);
  const sts = project.voice.sts;
  if (sts.enabled && !sts.voice_id) throw new EditRefusal(400, "Choose a voice before turning Speech-to-Speech on");
}

/** The bed under the voice: which track, how loud, and whether it ducks. */
export function applyMusicPatch(project: StudioProject, patch: MusicPatch): void {
  const music = project.music;
  if (patch.picked !== undefined) {
    if (patch.picked !== null && !music.tracks.some((t) => t.id === patch.picked)) throw new EditRefusal(404, `Track not found: ${patch.picked}`);
    for (const track of music.tracks) track.picked = track.id === patch.picked;
  }
  if (patch.bgm_lufs !== undefined) music.bgm_lufs = patch.bgm_lufs;
  if (patch.duck !== undefined) music.duck = patch.duck;
}

/**
 * Loudness targets, the caption style, hand-set caption chunks and the overlay switch.
 * Chunks are saved with the caption text they were made for, so a later rewording of the
 * line drops them instead of showing words nobody says.
 */
export function applyEditPatch(project: StudioProject, patch: EditPatch): void {
  const edit = project.edit;
  if (patch.voice_lufs !== undefined) edit.voice_lufs = patch.voice_lufs;
  if (patch.final_lufs !== undefined) edit.final_lufs = patch.final_lufs;
  if (patch.final_tp !== undefined) edit.final_tp = patch.final_tp;
  if (patch.overlay?.enabled !== undefined) edit.overlay.enabled = patch.overlay.enabled;

  if (patch.captions) {
    const { chunks, ...style } = patch.captions;
    Object.assign(edit.captions, style);
    if (chunks) {
      const kept = { ...(edit.captions.chunks ?? {}) };
      for (const [clipId, lines] of Object.entries(chunks)) {
        const sequence = sequenceOf(project, clipId);
        if (lines === null) delete kept[clipId];
        else kept[clipId] = { from: sequence.caption ?? sequence.line, lines: [...lines] };
      }
      // Chunks of a clip that is gone, or whose line was reworded since, are dead weight.
      for (const clipId of Object.keys(kept)) {
        const sequence = project.sequences.find((s) => s.id === clipId);
        if (!sequence || kept[clipId]!.from !== (sequence.caption ?? sequence.line)) delete kept[clipId];
      }
      if (Object.keys(kept).length) edit.captions.chunks = kept;
      else delete edit.captions.chunks;
    }
  }
}

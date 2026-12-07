/**
 * Pure parsers for the three prose files a hand-run production leaves behind:
 * `script.md` (brief bullets and the spoken line per clip), `storyboard.md` (the visual
 * per clip and its start frame) and `breakdown.md` (QA scores, the voice name, the music).
 *
 * They read the two real productions' conventions and stay tolerant: anything they cannot
 * find comes back null or empty, never guessed.
 */

export interface ScriptClip {
  /** 1-based clip number. */
  n: number;
  title: string | null;
  duration_s: number | null;
  /** The spoken words. */
  line: string;
}

export interface ScriptDoc {
  title: string | null;
  /** `- **Key:** value` bullets above the first clip, keyed by lower-cased key. */
  bullets: Record<string, string>;
  clips: ScriptClip[];
}

const unquote = (s: string) => s.trim().replace(/^["“”]+|["“”]+$/g, "").trim();
const stripMd = (s: string) => s.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();

/** `(10s, 32w)` → 10; `` (`0:10–0:20`) `` → 10. */
function clipDuration(header: string): number | null {
  const range = /(\d+):(\d{2})\s*[–—-]\s*(\d+):(\d{2})/.exec(header);
  if (range) {
    const d = Number(range[3]) * 60 + Number(range[4]) - (Number(range[1]) * 60 + Number(range[2]));
    if (d > 0) return d;
  }
  const secs = /\((?:[^)]*?\b)?(\d+(?:\.\d+)?)\s*s\b/.exec(header);
  return secs ? Number(secs[1]) : null;
}

/** The words after the dash, ignoring parenthesised asides (a time range has a dash of its own). */
function clipTitle(header: string): string | null {
  const bare = header.replace(/\*?\([^()]*\)\*?/g, " ");
  const dash = bare.search(/[—–]/);
  if (dash < 0) return null;
  return stripMd(bare.slice(dash + 1)) || null;
}

export function parseScriptDoc(source: string): ScriptDoc {
  const lines = source.split(/\r?\n/);
  const doc: ScriptDoc = { title: null, bullets: {}, clips: [] };
  let current: ScriptClip | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && doc.title === null) {
      doc.title = stripMd(h1[1]!);
      continue;
    }
    const clip = /^#{2,4}\s*Clip\s+(\d+)\b(.*)$/i.exec(line);
    if (clip) {
      current = { n: Number(clip[1]), title: clipTitle(clip[2]!), duration_s: clipDuration(clip[2]!), line: "" };
      doc.clips.push(current);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      current = null;
      continue;
    }
    if (current) {
      const quote = /^>\s?(.*)$/.exec(line);
      if (quote && quote[1]!.trim()) current.line = [current.line, unquote(quote[1]!)].filter(Boolean).join(" ");
      continue;
    }
    if (doc.clips.length === 0) {
      const bullet = /^[-*]\s+\*\*(.+?):?\*\*:?\s*(.+)$/.exec(line);
      if (bullet) doc.bullets[bullet[1]!.trim().toLowerCase()] = bullet[2]!.trim();
    }
  }
  doc.clips = doc.clips.filter((c) => c.line);
  return doc;
}

/** The first number in a string: `~3.5 words/sec` → 3.5. */
export function firstNumber(value: string | undefined): number | null {
  const m = value ? /(\d+(?:\.\d+)?)/.exec(value) : null;
  return m ? Number(m[1]) : null;
}

/** Plain text of a bullet: emphasis, backticks and markdown links removed. */
export function plainText(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface StoryboardRow {
  n: number;
  title: string | null;
  visual: string;
  camera: string | null;
  /** File name of the clip's start frame, when the storyboard names one. */
  start_frame: string | null;
}

function splitRow(line: string): string[] {
  return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
}

/** Rows of the first markdown table whose header has a `Clip` column. */
export function parseStoryboardDoc(source: string): StoryboardRow[] {
  const lines = source.split(/\r?\n/);
  const rows: StoryboardRow[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|/.test(lines[i]!) || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!)) continue;
    const header = splitRow(lines[i]!).map((h) => stripMd(h).toLowerCase());
    const col = (re: RegExp) => header.findIndex((h) => re.test(h));
    const clipCol = col(/^clip$/);
    const visualCol = col(/visual|action/);
    if (clipCol < 0 || visualCol < 0) continue;
    const cameraCol = col(/camera|framing/);
    const startCol = col(/start frame|keyframe|frame/);
    const titleCol = col(/^(beat|role|title)$/);

    for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]!); j++) {
      const cells = splitRow(lines[j]!);
      const n = Number(/(\d+)/.exec(cells[clipCol] ?? "")?.[1]);
      if (!Number.isInteger(n)) continue;
      const startCell = startCol >= 0 ? (cells[startCol] ?? "") : "";
      rows.push({
        n,
        title: titleCol >= 0 ? stripMd(cells[titleCol] ?? "") || null : null,
        visual: stripMd(cells[visualCol] ?? ""),
        camera: cameraCol >= 0 && cameraCol !== visualCol ? stripMd(cells[cameraCol] ?? "") || null : null,
        start_frame: /([\w.-]+\.(?:png|jpe?g|webp))/i.exec(startCell)?.[1] ?? null,
      });
    }
    if (rows.length) break;
  }
  return rows;
}

export interface BreakdownDoc {
  /** QA score and note per take file name (`clip2-vidra.mp4`). */
  byFile: Map<string, { score: number; note: string | null }>;
  /** QA score per `<clip number>|<model>`, from a bake-off line that lists models. */
  byClipModel: Map<string, number>;
  voice_name: string | null;
  music_model: string | null;
  music_price_usd: number | null;
  image_model: string | null;
}

const TAKE_FILE = /clip\d+[\w.-]*?\.mp4/gi;

export function parseBreakdownDoc(source: string): BreakdownDoc {
  const doc: BreakdownDoc = {
    byFile: new Map(),
    byClipModel: new Map(),
    voice_name: null,
    music_model: null,
    music_price_usd: null,
    image_model: null,
  };

  for (const line of source.split(/\r?\n/)) {
    // "`takes/clip1-vidra.mp4` — Cozy window intro (99/100)" or "`clip2-vidra.mp4` (`vidra-3.0`, 97/100 — pops lid)"
    const files = line.match(TAKE_FILE) ?? [];
    const score = /(\d{1,3})\s*\/\s*100/.exec(line);
    if (files.length === 1 && score) {
      const after = /\d{1,3}\s*\/\s*100\s*[—–-]\s*([^)]+)\)/.exec(line)?.[1];
      const before = /\.mp4`?\s*[—–]\s*(.+?)\s*\(\d{1,3}\s*\/\s*100\)/.exec(line)?.[1];
      doc.byFile.set(files[0]!.toLowerCase(), {
        score: Number(score[1]),
        note: stripMd(after ?? before ?? "") || null,
      });
    }

    // "Clip 1 4-model bake-off: `vidra-3.0` (**97/100** winner), `seedance-2.5-boost` (**92/100**), …"
    const clip = /\bClip\s+(\d+)\b/i.exec(line);
    const pairs = [...line.matchAll(/`([^`]+)`\s*\(\*{0,2}(\d{1,3})\s*\/\s*100/g)];
    if (clip && pairs.length >= 2) {
      for (const pair of pairs) doc.byClipModel.set(`${clip[1]}|${pair[1]!.toLowerCase()}`, Number(pair[2]));
    }

    // "ElevenLabs Speech-to-Speech (`Jessica - Playful, Bright, Warm`, `eleven_multilingual_sts_v2`, …)"
    if (doc.voice_name === null && /speech-to-speech/i.test(line)) {
      const first = /speech-to-speech\s*\(`([^`]+)`/i.exec(line)?.[1];
      if (first && !/^eleven_/i.test(first)) doc.voice_name = first.trim();
    }

    if (/\bmusic\b/i.test(line)) {
      const model = /`(suno[\w.-]*)`/i.exec(line)?.[1];
      if (model && doc.music_model === null) doc.music_model = model;
      const price = /`(?:suno[\w.-]*)`[^$\n]{0,24}\$(\d+(?:\.\d+)?)/i.exec(line)?.[1];
      if (price && doc.music_price_usd === null) doc.music_price_usd = Number(price);
    }

    if (doc.image_model === null) {
      const image = /`(ugc-image-[\w.-]+)`/.exec(line)?.[1];
      if (image) doc.image_model = image;
    }
  }
  return doc;
}

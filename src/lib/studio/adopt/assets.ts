/**
 * Turns the image files a hand-run production left in `assets/` into assets with versions
 * and a hero, from the file naming both real productions used:
 *
 *   creator-v1.png … creator-v4.png   four generated variations of asset `creator`
 *   creator-v3-fixed.png              an edit of version 3
 *   creator-hero.png                  the locked hero (often a byte copy of a version)
 *   creator-hero-clean.png            an edit of the hero, and the new hero
 *   kit-unboxing.png                  a standalone asset with one version
 *
 * Pure: the caller lists the files and supplies content hashes and generation metadata.
 */
import type { StudioAsset, StudioAssetKind, StudioAssetVersion } from "../../studio-project.ts";

export interface AssetFile {
  /** Project-relative path, `assets/creator-v1.png`. */
  file: string;
  /** File name without directory or extension. */
  stem: string;
  /** ISO time the file was last written. */
  mtime: string;
  /** Content hash, used to spot a hero that is a copy of a version. */
  sha: string;
}

/** What a batch JSON knows about one generation. */
export interface GenerationMeta {
  job_id: string | null;
  model: string | null;
  prompt: string | null;
  price_usd: number | null;
}

export interface GroupAssetsOptions {
  /** Metadata by file stem (`kit-unboxing`), or by `<asset id>#<version>` for numbered batches. */
  meta: Map<string, GenerationMeta>;
  /** File names (`creator-hero.png`) the production is known to have used as references. */
  used: Set<string>;
  /** Model to record when a batch file does not name one. */
  defaultModel: string | null;
}

type Parsed =
  | { type: "version"; base: string; n: number; suffix: string | null }
  | { type: "hero"; base: string; suffix: string | null }
  | { type: "single"; base: string };

function parseStem(stem: string): Parsed {
  const version = /^(.+?)-v(\d+)(?:-(.+))?$/.exec(stem);
  if (version) return { type: "version", base: version[1]!, n: Number(version[2]), suffix: version[3] ?? null };
  const hero = /^(.+?)-hero(?:-(.+))?$/.exec(stem);
  if (hero) return { type: "hero", base: hero[1]!, suffix: hero[2] ?? null };
  return { type: "single", base: stem };
}

const PERSON = /^(creator|character|model|person|talent|host)(-|$)/;

/**
 * A person with a version family is a character sheet; a single image of that person in a
 * situation is a scene keyframe; everything else is the product.
 */
function kindOf(id: string, isFamily: boolean): StudioAssetKind {
  if (PERSON.test(id)) return isFamily ? "character" : "keyframe";
  return "product";
}

const sentence = (suffix: string) => {
  const words = suffix.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const fileName = (file: string) => file.split("/").pop() ?? file;

export function groupAssetFiles(files: AssetFile[], options: GroupAssetsOptions): StudioAsset[] {
  const groups = new Map<string, Array<{ f: AssetFile; p: Parsed }>>();
  for (const f of files) {
    const p = parseStem(f.stem);
    const list = groups.get(p.base) ?? [];
    list.push({ f, p });
    groups.set(p.base, list);
  }

  const assets: StudioAsset[] = [];
  for (const [id, members] of groups) {
    const byTime = (a: { f: AssetFile }, b: { f: AssetFile }) => a.f.mtime.localeCompare(b.f.mtime) || a.f.file.localeCompare(b.f.file);
    const plain = members.filter((m) => m.p.type === "version" && m.p.suffix === null).sort((a, b) => (a.p as { n: number }).n - (b.p as { n: number }).n);
    const edits = members.filter((m) => m.p.type === "version" && m.p.suffix !== null).sort(byTime);
    const heroes = members.filter((m) => m.p.type === "hero" && m.p.suffix === null).sort(byTime);
    const heroEdits = members.filter((m) => m.p.type === "hero" && m.p.suffix !== null).sort(byTime);
    const singles = members.filter((m) => m.p.type === "single");
    const isFamily = plain.length + edits.length + heroes.length + heroEdits.length > 0;

    const versions: StudioAssetVersion[] = [];
    const shaOf = new Map<number, string>();
    let hero: number | null = null;
    let lastEdit: number | null = null;
    const next = () => versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;

    const add = (
      f: AssetFile,
      version: number,
      op: StudioAssetVersion["op"],
      parent: number | null,
      instruction: string | null,
      meta: GenerationMeta | undefined,
    ) => {
      versions.push({
        version,
        file: f.file,
        job_id: meta?.job_id ?? null,
        model: meta?.model ?? options.defaultModel,
        prompt: meta?.prompt ?? null,
        created_at: f.mtime,
        op,
        parent,
        instruction,
        price_usd: meta?.price_usd ?? null,
      });
      shaOf.set(version, f.sha);
    };

    for (const { f, p } of plain) {
      const n = (p as { n: number }).n;
      add(f, n, "generate", null, null, options.meta.get(`${id}#${n}`) ?? options.meta.get(f.stem));
    }
    for (const { f } of singles) add(f, next(), "generate", null, null, options.meta.get(f.stem));
    for (const { f, p } of edits) {
      const { n, suffix } = p as { n: number; suffix: string };
      const version = next();
      add(f, version, "edit", versions.some((v) => v.version === n) ? n : null, sentence(suffix), options.meta.get(f.stem));
      lastEdit = version;
    }
    for (const { f } of heroes) {
      const copyOf = [...shaOf].find(([, sha]) => sha === f.sha)?.[0];
      if (copyOf !== undefined) {
        hero = copyOf;
      } else {
        // A hero that matches no version is the end of the fix chain.
        const version = next();
        add(f, version, "edit", lastEdit, null, options.meta.get(f.stem));
        hero = version;
        lastEdit = version;
      }
    }
    for (const { f, p } of heroEdits) {
      const version = next();
      add(f, version, "edit", hero, sentence((p as { suffix: string }).suffix), options.meta.get(f.stem));
      hero = version;
    }

    // Without a hero file, a version the production demonstrably used is the locked one.
    if (hero === null) {
      hero = versions.find((v) => options.used.has(fileName(v.file)))?.version ?? null;
    }

    const first = versions[0];
    assets.push({
      id,
      kind: kindOf(id, isFamily),
      prompt: versions.find((v) => v.prompt)?.prompt ?? "",
      model: first?.model ?? options.defaultModel,
      versions,
      approved: hero !== null,
      rejected: false,
      note: null,
      hero_version: hero,
      seed_refs: [],
    });
  }

  const order: StudioAssetKind[] = ["character", "product", "environment", "prop", "keyframe"];
  return assets.sort(
    (a, b) =>
      Number(b.approved) - Number(a.approved) ||
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      a.id.localeCompare(b.id),
  );
}

/** The asset that owns a file name, counting a hero that is a copy of one of its versions. */
export function assetOwningFile(assets: StudioAsset[], name: string): StudioAsset | null {
  const direct = assets.find((a) => a.versions.some((v) => fileName(v.file) === name));
  if (direct) return direct;
  const hero = /^(.+?)-hero(?:-.+)?\.[a-z0-9]+$/i.exec(name)?.[1];
  return hero ? (assets.find((a) => a.id === hero) ?? null) : null;
}

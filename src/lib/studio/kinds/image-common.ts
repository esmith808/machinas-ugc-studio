/**
 * What `image.generate` and `image.edit` share: choosing the image model from the live
 * catalogue, and writing finished images onto an asset as versions (with their thumbnails).
 */
import { existsSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import type { AssetKind, CatalogModel } from "../../../../apps/studio/src/lib/contract.ts";
import { DEFAULT_MODELS } from "../../../../apps/studio/src/lib/contract.ts";
import { heroFile, thumbOf, type Wire } from "../../../../apps/studio/src/lib/wiring.ts";
import { mutateProject, type StudioAsset, type StudioAssetVersion, type StudioProject } from "../../studio-project.ts";
import { JobError } from "../jobs.ts";
import { announceProject, extOf, type GenerateServices, type SlotResult } from "./generation.ts";

/** The image model a job uses: the one asked for, else the asset's, else Studio's default. */
export async function pickImageModel(services: Pick<GenerateServices, "vidlab">, asked: string | null, asset: Pick<StudioAsset, "model">): Promise<CatalogModel> {
  const list = await services.vidlab.models("image");
  const wanted = [asked, asset.model, DEFAULT_MODELS.image].filter((id): id is string => Boolean(id));
  // An explicit ask must exist; the asset's remembered model and the default fall through.
  if (asked && !list.some((m) => m.id === asked)) throw new JobError("invalid_input", `The selected provider does not list the image model ${asked} any more. Pick another one.`);
  const model = wanted.map((id) => list.find((m) => m.id === id)).find(Boolean) ?? list.find((m) => m.featured) ?? list[0];
  if (!model) throw new JobError("invalid_input", "The selected provider lists no image models right now");
  return model;
}

const ROLE_OF: Record<AssetKind, string> = { character: "person", product: "product", environment: "reference", prop: "reference", keyframe: "reference" };

/** Reference images of an image generation, as wires: `@Image1`… over the named assets' heroes. */
export function referenceWires(project: Pick<StudioProject, "assets">, assetIds: readonly string[]): Array<Wire & { image_role: string }> {
  return assetIds.map((id, i) => {
    const handle = `@Image${i + 1}`;
    const asset = project.assets.find((a) => a.id === id);
    const hero = asset ? heroFile(asset) : null;
    return {
      handle,
      kind: "image" as const,
      asset_id: id,
      label: id,
      role: asset?.kind ?? "image",
      file: hero?.file ?? null,
      version: hero?.version ?? null,
      problem: !asset ? `${id} is not one of this project's images` : hero ? null : `${id} has no locked hero yet`,
      image_role: asset ? ROLE_OF[asset.kind] : "reference",
    };
  });
}

export interface NewVersion {
  result: SlotResult;
  op: "generate" | "edit";
  parent: number | null;
  instruction: string | null;
  prompt: string;
  params: Record<string, unknown>;
}

/**
 * Append finished images to an asset as versions. Each downloaded file is renamed to
 * `assets/<asset>-v<N>.<ext>` inside the project lock, where N is decided, and gets a
 * thumbnail beside it. A generation already recorded (a job run twice) is skipped.
 */
export async function appendVersions(services: Pick<GenerateServices, "projectsDir" | "bus" | "media">, key: string, assetId: string, items: readonly NewVersion[], actor: string): Promise<number[]> {
  const added: Array<{ version: number; file: string }> = [];
  const updated = await mutateProject(
    key,
    (project) => {
      const asset = project.assets.find((a) => a.id === assetId);
      if (!asset) throw new Error(`Asset not found: ${assetId}`);
      for (const item of items) {
        const { result } = item;
        if (!result.file || !result.generation_id) continue;
        if (asset.versions.some((v) => v.job_id === result.generation_id)) {
          rmSync(result.file, { force: true });
          continue;
        }
        const n = asset.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
        const ext = extname(result.file) || extOf(result.mime, ".png");
        const projectDir = join(services.projectsDir, key);
        let rel = `assets/${assetId}-v${n}${ext}`;
        for (let i = 2; existsSync(join(projectDir, rel)); i++) rel = `assets/${assetId}-v${n}-${i}${ext}`;
        renameSync(result.file, join(projectDir, rel));
        const version: StudioAssetVersion = {
          version: n,
          file: rel,
          job_id: result.generation_id,
          model: result.slot.model,
          prompt: item.prompt,
          params: item.params,
          created_at: new Date().toISOString(),
          op: item.op,
          parent: item.parent,
          instruction: item.instruction,
          price_usd: result.price_usd,
        };
        asset.versions.push(version);
        asset.model = result.slot.model;
        added.push({ version: n, file: rel });
      }
    },
    {
      projectsDir: services.projectsDir,
      event: () => (added.length ? { type: items[0]?.op === "edit" ? "asset_edited" : "asset_generated", actor, detail: { asset_id: assetId, versions: added.map((a) => a.version) } } : null),
    },
  );
  // Thumbnails are a convenience: a failed one leaves the grid loading the full image.
  await Promise.all(
    added.map(async ({ file }) => {
      const thumb = thumbOf(file);
      if (thumb) await services.media.thumb(join(updated.projectDir, file), join(updated.projectDir, thumb)).catch(() => {});
    }),
  );
  if (added.length) announceProject(services, key, updated.project.updated_at);
  return added.map((a) => a.version);
}

/**
 * `library.download`: bring one item's media onto disk (CDN first, then yt-dlp), build its
 * playback proxy and cover, and fill any project reference that was saved before it landed.
 * Free and local.
 */
import type { JobKind } from "../jobs.ts";
import { ensureMedia } from "../research/media.ts";
import { syncReferenceFiles } from "../research/references.ts";
import { announceItem, parseItemInput, type ResearchServices } from "./services.ts";

export function createLibraryDownloadKind(services: ResearchServices): JobKind<{ item_id: string }> {
  return {
    kind: "library.download",
    step: "research",
    lane: "local-media",
    parse: parseItemInput,
    async run({ input, progress }) {
      const row = await ensureMedia(services.library, input.item_id, { progress, fetchers: services.fetchers });
      announceItem(services, input.item_id);
      const projects = await syncReferenceFiles(services.projectsDir, services.library, input.item_id);
      return { result: { item_id: input.item_id, media_file: row.media_file, proxy_file: row.proxy_file, projects } };
    },
  };
}

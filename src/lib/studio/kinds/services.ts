/** What the research job kinds reach for. Built once per process by `createStudioRuntime()`. */
import type { Database } from "bun:sqlite";
import type { StudioEventBus } from "../events.ts";
import type { JobRunner } from "../jobs.ts";
import type { Ledger } from "../ledger.ts";
import type { ApifyClient } from "../providers/apify.ts";
import type { AssistClient } from "../providers/assist.ts";
import { ITEM_ID_RE } from "../research/types.ts";
import type { Library } from "../research/library.ts";
import type { MediaFetchers } from "../research/media.ts";
import type { Transcriber } from "../research/transcribe.ts";

export interface ResearchServices {
  db: Database;
  bus: StudioEventBus;
  ledger: Ledger;
  library: Library;
  projectsDir: string;
  apify: ApifyClient;
  assist: AssistClient;
  transcriber: Transcriber;
  fetchers?: Partial<MediaFetchers>;
  /** The runner these kinds are registered in. Null only while it is being built. */
  runner: () => JobRunner | null;
  /** Milliseconds between looks at a running scrape. Default 2000. */
  pollMs?: number;
  /** After a video scrape, download this many of its best. Default 12. */
  autoDownload?: number;
}

/** Tell open feeds that one item's media, transcript or analysis changed. */
export function announceItem(services: Pick<ResearchServices, "bus">, itemId: string): void {
  services.bus.publish("library", { scrape_id: null, added: 0, item_id: itemId });
}

export function parseItemInput(input: Record<string, unknown>): { item_id: string } {
  const extra = Object.keys(input).filter((k) => k !== "item_id");
  if (extra.length) throw new Error(`Unknown field(s): ${extra.join(", ")}`);
  if (typeof input.item_id !== "string" || !ITEM_ID_RE.test(input.item_id)) {
    throw new Error("item_id must be a library item id such as tiktok:7705019632087846158");
  }
  return { item_id: input.item_id };
}

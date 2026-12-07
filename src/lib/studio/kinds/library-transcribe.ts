/**
 * `library.transcribe`: the spoken words of one video, with timestamps, from mlx-whisper
 * on this machine. Free. Downloads the video first when it is not local yet.
 */
import type { JobKind } from "../jobs.ts";
import { ensureMedia } from "../research/media.ts";
import { ensureTranscript } from "../research/transcribe.ts";
import { announceItem, parseItemInput, type ResearchServices } from "./services.ts";

export function createLibraryTranscribeKind(services: ResearchServices): JobKind<{ item_id: string }> {
  const { library } = services;
  return {
    kind: "library.transcribe",
    step: "research",
    lane: "local-media",
    parse(input) {
      const parsed = parseItemInput(input);
      if (parsed.item_id.startsWith("pinterest:")) throw new Error("Only videos can be transcribed");
      return parsed;
    },
    async run({ input, signal, progress }) {
      if (library.get(input.item_id)?.media !== "video") throw new Error("Only videos can be transcribed");
      await ensureMedia(library, input.item_id, { progress: (f, label) => progress(f * 0.4, label), fetchers: services.fetchers });
      progress(0.45, "Transcribing");
      const transcript = await ensureTranscript(library, input.item_id, services.transcriber, { signal });
      announceItem(services, input.item_id);
      return { result: { item_id: input.item_id, words: transcript.text.split(/\s+/).filter(Boolean).length, segments: transcript.segments.length } };
    },
  };
}

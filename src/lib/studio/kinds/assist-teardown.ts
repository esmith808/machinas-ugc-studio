/**
 * `assist.teardown`: why one scraped video worked. A text model reads the transcript and a
 * handful of frames and returns the structured analysis the Research panel shows:
 * Script & Visual Analysis (hook, beats, pacing, product integration) and Strengths.
 *
 * The analysis is stored on the library item; where the item is saved in a project it is also
 * written as `refs/<id>.teardown.md` and named in that reference's `teardown_file`.
 */
import { JobFailure, type JobKind } from "../jobs.ts";
import { AssistFailure, TEARDOWN_FRAMES, teardownEstimate } from "../providers/assist.ts";
import { sampleFrames } from "../research/download.ts";
import { toWireItem } from "../research/library.ts";
import { ensureMedia } from "../research/media.ts";
import { writeTeardowns } from "../research/references.ts";
import { ensureTranscript } from "../research/transcribe.ts";
import { announceItem, parseItemInput, type ResearchServices } from "./services.ts";

/** Used for the quote when VidLab's price list cannot be read (USD per million tokens). */
const FALLBACK_PRICE = { input: 3, output: 15 };

const roundUsd = (usd: number) => Math.round(usd * 10_000) / 10_000;

export function createAssistTeardownKind(services: ResearchServices): JobKind<{ item_id: string }> {
  const { library, assist } = services;
  return {
    kind: "assist.teardown",
    step: "research",
    lane: services.assist.provider ?? "vidlab",

    parse(input) {
      const parsed = parseItemInput(input);
      if (parsed.item_id.startsWith("pinterest:")) throw new Error("Only videos can be analysed");
      return parsed;
    },

    async quote() {
      const model = await assist.pickModel().catch(() => ({ id: "text model", ...FALLBACK_PRICE }));
      const { estimate_usd, up_to_usd } = teardownEstimate(model);
      return { estimate_usd: roundUsd(estimate_usd), up_to_usd: roundUsd(up_to_usd), breakdown: [{ label: `Teardown by ${model.id}`, usd: roundUsd(estimate_usd) }] };
    },

    async run({ input, signal, progress }) {
      const id = input.item_id;
      if (library.get(id)?.media !== "video") throw new JobFailure("Only videos can be analysed");
      const row = await ensureMedia(library, id, { progress: (f, label) => progress(f * 0.3, label), fetchers: services.fetchers });

      progress(0.35, "Transcribing");
      // A video with no speech (or a machine without whisper) is still worth a visual teardown.
      const transcript = await ensureTranscript(library, id, services.transcriber, { signal }).catch(() => null);

      progress(0.55, "Reading the frames");
      const playable = library.mediaPath(id, "proxy") ?? library.mediaPath(id, "media");
      const frames = playable ? await sampleFrames(playable, row.duration_s ?? 0, TEARDOWN_FRAMES) : [];

      progress(0.65, "Analysing");
      const ad = row.platform === "gethookd" ? toWireItem(row).ad : null;
      let outcome;
      try {
        outcome = await assist.teardown(
          {
            platform: row.platform,
            author: row.author,
            caption: row.caption,
            duration_s: row.duration_s,
            metrics: ad ? { days_active: ad.days_active, used_count: ad.used_count } : { views: row.views, likes: row.likes, comments: row.comments, shares: row.shares, saves: row.saves, followers: row.author_followers, lift: row.creator_lift },
            transcript: transcript?.segments ?? [],
            transcript_text: transcript?.text,
            frames,
          },
          { signal },
        );
      } catch (err) {
        throw new JobFailure(err instanceof Error ? err.message : String(err), true, err instanceof AssistFailure ? err.price_usd : 0);
      }
      library.setAnalysis(id, outcome.analysis);
      announceItem(services, id);
      const projects = await writeTeardowns(services.projectsDir, library, id);
      return { result: { item_id: id, model: outcome.analysis.model, beats: outcome.analysis.beats.length, projects }, cost_usd: outcome.price_usd, units: 1, unit: "teardown" };
    },
  };
}

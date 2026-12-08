/**
 * Every job kind Studio can run. One file per kind.
 *
 * `STUDIO_JOB_KINDS` are the kinds that need nothing but the runner. The research kinds reach
 * for the library and the providers, so they are built from `ResearchServices`; the generate
 * kinds (images, clips, voice, drafts, checks) are built from `GenerateServices`; the finish
 * kinds (voice conversion, music, the montage build) from `FinishServices`.
 */
import type { AnyJobKind } from "../jobs.ts";
import { createAssistDescribeKind } from "./assist-describe.ts";
import { createAssistQaKind } from "./assist-qa.ts";
import { createAssistTeardownKind } from "./assist-teardown.ts";
import { createClipGenerateKind } from "./clip-generate.ts";
import { debugSleep } from "./debug-sleep.ts";
import type { FinishServices } from "./finish.ts";
import type { GenerateServices } from "./generation.ts";
import { createImageEditKind } from "./image-edit.ts";
import { createImageGenerateKind } from "./image-generate.ts";
import { createLibraryDownloadKind } from "./library-download.ts";
import { createLibraryTranscribeKind } from "./library-transcribe.ts";
import { createMontageBuildKind } from "./montage-build.ts";
import { createMontageExportKind } from "./montage-export.ts";
import { createMusicGenerateKind } from "./music-generate.ts";
import { createScrapeKind } from "./scrape.ts";
import type { ResearchServices } from "./services.ts";
import { createVoiceConvertKind } from "./voice-convert.ts";
import { createVoiceExtractKind } from "./voice-extract.ts";

export const STUDIO_JOB_KINDS: readonly AnyJobKind[] = [debugSleep];

export function researchJobKinds(services: ResearchServices): AnyJobKind[] {
  return [createScrapeKind(services), createLibraryDownloadKind(services), createLibraryTranscribeKind(services), createAssistTeardownKind(services)];
}

export function generateJobKinds(services: GenerateServices): AnyJobKind[] {
  return [
    createImageGenerateKind(services),
    createImageEditKind(services),
    createClipGenerateKind(services),
    createVoiceExtractKind(services),
    createAssistDescribeKind(services),
    createAssistQaKind(services),
  ];
}

export function finishJobKinds(services: FinishServices): AnyJobKind[] {
  return [createVoiceConvertKind(services), createMusicGenerateKind(services), createMontageBuildKind(services), createMontageExportKind(services)];
}

/** The three platforms Studio can scrape. A fourth is one more file and one more line here. */
import type { Platform, PlatformAdapter } from "../types.ts";
import { instagram } from "./instagram.ts";
import { pinterest } from "./pinterest.ts";
import { tiktok } from "./tiktok.ts";

export const ADAPTERS: Readonly<Record<Platform, PlatformAdapter>> = { pinterest, tiktok, ig: instagram };

export function adapterFor(platform: string): PlatformAdapter | null {
  return Object.hasOwn(ADAPTERS, platform) ? ADAPTERS[platform as Platform] : null;
}

export { instagram, pinterest, tiktok };

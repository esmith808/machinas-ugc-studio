/** The three platforms Studio can scrape. A fourth is one more file and one more line here. */
import type { OrganicPlatform } from "../../../../../apps/studio/src/lib/contract.ts";
import type { PlatformAdapter } from "../types.ts";
import { instagram } from "./instagram.ts";
import { pinterest } from "./pinterest.ts";
import { tiktok } from "./tiktok.ts";

export const ADAPTERS: Readonly<Record<OrganicPlatform, PlatformAdapter>> = { pinterest, tiktok, ig: instagram };

export function adapterFor(platform: string): PlatformAdapter | null {
  return Object.hasOwn(ADAPTERS, platform) ? ADAPTERS[platform as OrganicPlatform] : null;
}

export { instagram, pinterest, tiktok };

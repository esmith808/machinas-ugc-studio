import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createStudioServer } from "../../../tools/studio/ui.ts";
import { createStudioProject } from "../../studio-project.ts";
import { openStudioDb } from "../db.ts";
import { adRows, getHookdMediaUrl, normalizeGetHookdAd, searchGetHookd } from "./gethookd.ts";

const ad = {
  id: 710, platform: "facebook, instagram", title: "Sample", body: "Example copy",
  days_active: 21, used_count: 3, performance_score_title: "Growing", landing_page: "https://example.com/shop",
  brand: { name: "Example brand" }, media: [{ type: "image", url: "https://app.gethookd.ai/api/v1/media/710/asset" }],
};

test("normalizes connector envelopes and rejects untrusted media without populating organic scores", () => {
  expect(adRows({ content: [{ type: "text", text: JSON.stringify({ data: [ad] }) }] })).toEqual([ad]);
  expect(adRows({ structuredContent: { data: ad } })).toEqual([ad]);
  expect(normalizeGetHookdAd(ad)?.metrics).toBeNull();
  expect(getHookdMediaUrl("https://app.gethookd.ai/api/v1/credits/summary")).toBeNull();
  expect(getHookdMediaUrl("https://cdn.gethookd.ai.evil.example/x")).toBeNull();
  expect(normalizeGetHookdAd({ ...ad, media: [{ type: "image", url: "https://127.0.0.1/invalid" }] })).toBeNull();
});

test("sends a bounded, scoped Explore search and records returned credits", async () => {
  const previous = process.env.GETHOOKD_API_KEY;
  process.env.GETHOOKD_API_KEY = "offline-test";
  try {
    const result = await searchGetHookd({ query: "example", limit: 5, format: "image", platform: "facebook" }, undefined, (async (input, init) => {
      const url = new URL(input.toString());
      expect(url.origin + url.pathname).toBe("https://app.gethookd.ai/api/v1/explore");
      expect(url.searchParams.get("per_page")).toBe("5");
      expect(url.searchParams.get("ad-format")).toBe("image");
      expect(url.searchParams.get("platform")).toBe("facebook");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer offline-test");
      return Response.json({ data: [ad], used_credits: 0.01 });
    }) as typeof fetch);
    expect(result).toEqual({ rows: [ad], credits: 0.01 });
  } finally {
    if (previous === undefined) delete process.env.GETHOOKD_API_KEY;
    else process.env.GETHOOKD_API_KEY = previous;
  }
});

test("imports into the library, deduplicates, saves to a project, and preserves memberships across migration", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gethookd-studio-test-"));
  const dbPath = join(dir, "index.db");
  const projectsDir = join(dir, "projects");
  const { project } = createStudioProject({ projectsDir, slug: "gethookd", format: "ugc-ads" });
  const server = createStudioServer({ port: 0, watch: false, projectsDir, dbPath, libraryDir: join(dir, "library"), services: {
    fetchers: { image: async (_url, dest) => {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest + ".jpg", "fixture image");
      return dest + ".jpg";
    } },
  } });
  const post = async (path: string, payload: unknown) => fetch(server.url + path, {
    method: "POST", headers: { Origin: server.url, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  let scrapeId: string;
  try {
    const payload = { project: project.dirName, query: "Examples", ads: { data: [ad, ad] } };
    const response = await post("/api/library/gethookd/import", payload);
    expect(response.status).toBe(200);
    const receipt = await response.json();
    expect(receipt.ads).toBe(1);
    expect(receipt.credits_used).toBe(0);
    scrapeId = receipt.scrape_id;
    const detail = await (await fetch(server.url + "/api/library/items/gethookd:710")).json();
    expect(detail.item.ad.days_active).toBe(21);
    expect(detail.item.creator_lift).toBeNull();
    expect((await post("/api/projects/" + project.dirName + "/references", { item_id: "gethookd:710", board: "aesthetic" })).status).toBe(201);
    expect(server.app.library.getScrape(scrapeId)?.found).toBe(1);
  } finally {
    await server.stop();
  }
  try {
    const db = openStudioDb(dbPath);
    db.exec("ALTER TABLE scrapes DROP COLUMN credits_used; PRAGMA user_version=3;");
    db.close();
    const upgraded = openStudioDb(dbPath);
    expect(upgraded.query("SELECT rank FROM scrape_items WHERE scrape_id=? AND item_id=?").get(scrapeId!, "gethookd:710")).toEqual({rank: 1});
    expect(upgraded.query("PRAGMA foreign_key_check").all()).toEqual([]);
    upgraded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

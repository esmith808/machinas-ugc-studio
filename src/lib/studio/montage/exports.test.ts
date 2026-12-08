import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioServer, type StudioServerHandle } from "../../../tools/studio/ui.ts";
import { createStudioProject, mutateProject } from "../../studio-project.ts";
import { publishNamedExport } from "./exports.ts";

const sessions: Array<{ dir: string; server: StudioServerHandle }> = [];

async function projectFixture() {
  const dir = mkdtempSync(join(tmpdir(), "studio-exports-test-"));
  const projectsDir = join(dir, "projects");
  const { project, projectDir } = createStudioProject({ projectsDir, slug: "named-cuts", format: "ugc-ads" });
  writeFileSync(join(projectDir, "final", "final.mp4"), "full-cut");
  const key = project.dirName;
  await mutateProject(key, p => { p.final.raw_file = "final/final.mp4"; }, { projectsDir });
  const server = createStudioServer({ port: 0, projectsDir, watch: false });
  sessions.push({ dir, server });
  const url = server.url + "/api/projects/" + key + "/exports";
  const get = async () => (await fetch(url)).json();
  const save = (id: string, title: string) => fetch(url, {
    method: "POST", headers: { Origin: server.url, "Content-Type": "application/json" }, body: JSON.stringify({ id, title }),
  });
  return { dir, projectsDir, projectDir, key, server, url, get, save };
}

afterEach(async () => {
  for (const { dir, server } of sessions.splice(0)) { await server.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("legacy project still streams its master and can save independent immutable snapshots", async () => {
  const { projectDir, key, get, save, server } = await projectFixture();
  expect((await get()).exports).toEqual([]);
  expect(await (await fetch(server.url + "/api/media/" + key + "/final/final.mp4")).text()).toBe("full-cut");
  const added = await Promise.all([save("intro", "Different opening"), save("closing", "Second creative")]);
  expect(added.map(r => r.status)).toEqual([201, 201]);
  writeFileSync(join(projectDir, "final", "final.mp4"), "new-master");
  expect((await save("intro", "Different opening")).status).toBe(201);
  expect((await save("intro", "ID already in use")).status).toBe(409);
  const list = (await get()).exports;
  expect(list.length).toBe(2);
  for (const item of list) {
    expect(await (await fetch(server.url + item.url)).text()).toBe("full-cut");
    const range = await fetch(server.url + item.url, { headers: { Range: "bytes=0-2" } });
    expect(range.status).toBe(206);
    expect(await range.text()).toBe("ful");
  }
});

test("reads project-relative nested files, omits unavailable entries and refuses to overwrite a malformed manifest", async () => {
  const { projectDir, get, save } = await projectFixture();
  const root = join(projectDir, "final");
  mkdirSync(join(root, "variants"));
  writeFileSync(join(root, "variants", "cut one.mp4"), "individual-cut");
  writeFileSync(join(projectDir, "takes", "secret.mp4"), "unrelated");
  symlinkSync(join(projectDir, "takes", "secret.mp4"), join(root, "linked.mp4"));
  const file = join(root, "exports.json");
  const files = ["final/variants/cut one.mp4", "final/../takes/secret.mp4", "final/missing.mp4", "final/linked.mp4"];
  writeFileSync(file, JSON.stringify({ version: 1, exports: files.map((file, i) => ({ file, id: "cut-" + i, title: "Cut " + i, sequence_ids: ["s-" + i] })) }));
  const gallery = await get();
  expect(gallery.exports.map((row: { id: string }) => row.id)).toEqual(["cut-0"]);
  expect(gallery.exports[0].url).toContain("cut%20one.mp4");
  expect(gallery.unavailable).toBe(3);
  writeFileSync(file, "not a manifest");
  expect((await save("keep", "Keep previous cuts")).status).toBe(409);
  expect(readFileSync(file, "utf8")).toBe("not a manifest");
});

test("a verified subset replaces only its own gallery entry and preserves its source sequence order", async () => {
  const { projectDir, projectsDir, key, save, server, get } = await projectFixture();
  await save("other", "Other creative");
  const rendered = join(projectDir, "edit", "selected.mp4");
  mkdirSync(join(projectDir, "edit"), { recursive: true });
  writeFileSync(rendered, "clip-one");
  const first = await publishNamedExport(projectsDir, key, { id: "test", title: "Opening", sequence_ids: ["S3"] }, rendered);
  writeFileSync(rendered, "new-render");
  const second = await publishNamedExport(projectsDir, key, { id: "test", title: "Opening and CTA", sequence_ids: ["S3", "S4"] }, rendered);
  expect(second.file).not.toBe(first.file);
  const entries = (await get()).exports;
  expect(entries.length).toBe(2);
  await mutateProject(key, p => { p.final.raw_file = null; }, { projectsDir });
  const summary = (await (await fetch(server.url + "/api/projects/" + key)).json()).summary;
  expect(summary.steps.montage).toEqual({ state: "done", detail: "2 finished videos" });
  expect(summary.has_final).toBe(true);
  expect(summary.named_export_count).toBe(2);
  expect(summary.preview.url).toBe(entries[0].url);
  const cut = entries.find((row: { id: string }) => row.id === "test");
  expect(cut.sequence_ids).toEqual(["S3", "S4"]);
  expect(await (await fetch(server.url + cut.url)).text()).toBe("new-render");
  expect(readFileSync(join(projectDir, "final", "final.mp4"), "utf8")).toBe("full-cut");
});

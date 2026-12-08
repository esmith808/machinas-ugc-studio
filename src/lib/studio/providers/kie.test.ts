import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { openStudioDb } from "../db.ts";
import { createKie, kieRequest } from "./kie.ts";
import { createStudioProject, mutateProject, readProject } from "../../studio-project.ts";
import { createStudioRuntime } from "../runtime.ts";
import { applyScript } from "../project-edits.ts";
import { localMediaTools } from "../media-tools.ts";
import { clipInput } from "../kinds/clip-generate.ts";

const dirs: string[] = [];
function fixture(handler: (url: string, options: RequestInit) => Response) {
  const dir = mkdtempSync(join(tmpdir(), "studio-kie-test-"));
  dirs.push(dir);
  const db = openStudioDb(join(dir, "db"));
  const mock = async (url: string, options: RequestInit = {}) => handler(url, options);
  const create = () => createKie({ db, apiKey: () => "fixture", fetch: mock });
  return { db, dir, client: create(), create };
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true }); });
const json = (data: unknown) => Response.json({ code: 200, data });
const image = { model: "nano-banana-2", input: { prompt: "Original product photo" }, max_cost_usd: 0.04, idemKey: "test-1" };

describe("Kie.ai studio provider", () => {
  test("maps studio references and audio-only clips to HappyWan reference mode at explicit prices", async () => {
    const { client, db } = fixture(() => { throw new Error("unexpected network call"); });
    const model = (await client.models("video"))[0]!;
    const input = clipInput(model, { prompt: "Keep @Audio1 consistent", duration_s: 6, aspect_ratio: "9:16" }, { images: [], audios: ["https://example.com/voice.wav"] });
    const plan = kieRequest({ model: model.id, input }, "720P");
    expect(plan.estimate).toBe(0.60);
    expect(plan.body.input).toMatchObject({ prompt: "Keep Audio1 consistent", reference_audio_urls: ["https://example.com/voice.wav"], audio: true, duration: 6, resolution: "720P" });
    expect(plan.body.input).not.toHaveProperty("first_frame_url");
    expect((await client.quote(image)).quoted_usd).toBe(0.04);
    expect(() => kieRequest({ model: image.model, input: { ...image.input, images: Array(11).fill("https://example.com/1.png") } }, "720P")).toThrow();
    db.close();
  });

  test("stores accepted tasks across clients, downloads signed outputs without credentials, reports credit balance", async () => {
    let creates = 0;
    const { client, create, dir, db } = fixture((url, init) => {
      if (url.endsWith("/createTask")) {
        creates++;
        expect(JSON.parse(String(init.body)).input).toMatchObject({ resolution: "1K", output_format: "png" });
        return json({ taskId: "task1" });
      }
      if (url.includes("/recordInfo")) return json({ state: "success", model: image.model, creditsConsumed: 6, resultJson: JSON.stringify({ resultUrls: ["https://output.example/pic.png"] }) });
      if (url.endsWith("/chat/credit")) return json(200);
      if (url.startsWith("https://output.example/")) {
        expect(new Headers(init.headers).has("Authorization")).toBe(false);
        return new Response("fixture-image");
      }
      throw new Error("Unexpected URL " + url);
    });
    expect((await client.balance()).usd).toBe(1);
    await client.generate(image);
    const restarted = create();
    const same = await restarted.generate(image);
    expect(same.status).toBe("succeeded");
    expect(creates).toBe(1);
    expect((await restarted.wait("task1")).price_usd).toBe(0.03);
    const out = join(dir, "pic.png");
    await restarted.download("task1", out);
    expect(await Bun.file(out).text()).toBe("fixture-image");
    db.close();
  });

  test("runs a HappyWan clip through the Studio job queue and records a selectable take", async () => {
    let creates = 0;
    let downloaded = false;
    const { client, dir, db } = fixture((url) => {
      if (url.endsWith("/createTask")) { creates++; return json({ taskId: "clip1" }); }
      if (url.includes("/recordInfo")) return json({ state: "success", resultJson: JSON.stringify({ resultUrls: ["https://output.example/clip.mp4"] }) });
      if (!downloaded) {
        downloaded = true;
        return new Response("", { status: 503 });
      }
      return new Response("fixture-video");
    });
    const projectsDir = join(dir, "projects");
    const { projectDir } = createStudioProject({ slug: "sample", format: "ugc-ads", projectsDir });
    const key = basename(projectDir);
    const spec = await mutateProject(key, (p) => {
      applyScript(p, [{ title: "Hook", line: "Watch the demonstration.", visual: "The presenter opens the box.", caption: null, duration_s: 5 }]);
      return { kind: "clip.generate", project_key: key, input: { seq_id: p.sequences[0]!.id } };
    }, { projectsDir });
    const app = createStudioRuntime({ projectsDir, libraryDir: join(dir, "library"), vidlab: client, media: {
      ...localMediaTools, clipProxy: async () => {}, probe: async () => ({ duration_s: 5, fps: 24, width: 720, height: 1280, has_audio: true, video_codec: "h264", audio_codec: "aac", size_bytes: 13 }),
    } });
    try {
      const quote = await app.runner.quote(spec.result);
      expect(quote).toMatchObject({ estimate_usd: 0.5, estimate_only: true });
      const job = await app.runner.enqueue(spec.result);
      expect(await app.runner.wait(job.id)).toMatchObject({ state: "failed", provider: "kie", cost_usd: 0.5 });
      app.runner.retry(job.id);
      expect(await app.runner.wait(job.id)).toMatchObject({ state: "succeeded", provider: "kie", cost_usd: 0.5 });
      expect(app.ledger.summary({ project: key }).usd_actual).toBe(0.5);
      expect(creates).toBe(1);
      const take = readProject(key, { projectsDir }).project.sequences[0]!.takes[0]!;
      expect(take).toMatchObject({ provider: "kie", model: "happywan/video", status: "completed", duration_s: 5, job_id: "clip1" });
      expect(await Bun.file(join(projectDir, take.file!)).text()).toBe("fixture-video");
    } finally {
      app.close();
      db.close();
    }
  });

  test("a missing key or rejected input can be corrected and submitted using the same job ID", async () => {
    const { db } = fixture(() => { throw new Error("unused"); });
    let key = "  ";
    let count = 0;
    const client = createKie({ db, apiKey: () => key, fetch: async () => {
      count++;
      return json({ taskId: "accepted" });
    } });
    await expect(client.generate(image)).rejects.toThrow("KIE_API_KEY");
    key = "mock-key";
    await expect(client.generate({ ...image, max_cost_usd: 0.01 })).rejects.toThrow("approved amount");
    expect(count).toBe(0);
    expect((await client.generate(image)).id).toBe("accepted");
    expect(count).toBe(1);
    db.close();
  });

  test("a lost submit response blocks duplicate submission across restarts", async () => {
    let creates = 0;
    const { client, create, db } = fixture(() => { creates++; throw new TypeError("network"); });
    await expect(client.generate(image)).rejects.toThrow("network");
    await expect(create().generate(image)).rejects.toThrow("unknown outcome");
    expect(creates).toBe(1);
    db.close();
  });

  test("uploads reference images once per content and maps every Suno instrumental track", async () => {
    let uploads = 0;
    const { client, dir, db } = fixture((url, init) => {
      if (url.endsWith("/file-stream-upload")) {
        uploads++;
        expect(init.body instanceof FormData).toBe(true);
        return json({ downloadUrl: "https://example.com/r.png" });
      }
      if (url.endsWith("/createTask")) {
        expect(JSON.parse(String(init.body))).toMatchObject({ model: "ai-music-api/generate", input: { instrumental: true, custom_mode: false, model: "V6" } });
        return json({ taskId: "music1" });
      }
      return json({ state: "success", response: { data: [{ audio_url: "https://example.com/1.mp3" }, { audio_url: "https://example.com/2.mp3" }] } });
    });
    const path = join(dir, "ref.png");
    await Bun.write(path, "image fixture");
    expect((await client.upload(path)).cached).toBe(false);
    expect((await client.upload(path)).cached).toBe(true);
    expect(uploads).toBe(1);
    const music = { ...image, model: "ai-music-api/generate", max_cost_usd: 0.06 };
    expect((await client.quote(music)).quoted_usd).toBe(0.06);
    await client.generate(music);
    expect((await client.wait("music1")).outputs).toHaveLength(2);
    db.close();
  });
});

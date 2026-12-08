import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioServer } from "../../../tools/studio/ui.ts";
import { createStudioProject, mutateProject, readProject, type StudioSequence, type StudioTake } from "../../studio-project.ts";

function run(args: string[]): Buffer {
  const proc = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe", maxBuffer: 8 * 1024 * 1024 });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString().slice(-2000));
  return proc.stdout;
}

function fixture(projectDir: string, id: string, color: string, markerHz: number, line: string, length: number): StudioSequence {
  const relative = "takes/" + id + ".mp4";
  // Speech is produced locally by FFmpeg's flite source. Each take also has a distinctive, sustained tone.
  run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=" + color + ":s=128x192:r=30:d=3",
    "-f", "lavfi", "-i", "flite=text='" + line + "':voice=slt", "-f", "lavfi", "-i", "sine=f=" + markerHz + ":r=48000:d=3",
    "-filter_complex", "[1:a]apad=whole_dur=3[speech];[2:a]volume=0.25[tone];[speech][tone]amix=inputs=2:duration=longest[a]",
    "-map", "0:v", "-map", "[a]", "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", join(projectDir, relative)]);
  const take: StudioTake = {
    take_id: id + "-take", model: "fixture", provider: "kie", job_id: null, prompt: "Offline synthetic test", file: relative, proxy_file: null,
    status: "completed", duration_s: 3, fps: 30, has_audio: true, credits: null, qa_score: null, qa_notes: null, picked: true,
    in_s: 0.2, out_s: 0.2 + length, note: null, created_at: new Date().toISOString(), price_usd: null,
  };
  return { id, title: line, duration_s: 3, beats: [], asset_refs: [], takes: [take], line, caption: null, visual: "", image_refs: [], audio_ref: null };
}

function audioMarker(path: string, t: number, hz: number): number {
  const raw = run(["ffmpeg", "-v", "error", "-ss", String(t), "-i", path, "-t", "0.2", "-map", "0:a", "-ac", "1", "-ar", "12000", "-f", "s16le", "pipe:1"]);
  let re = 0, im = 0;
  const samples = raw.byteLength / 2;
  for (let i = 0; i < samples; i++) {
    const theta = i * 2 * Math.PI * hz / 12000, value = raw.readInt16LE(i * 2);
    re += value * Math.cos(theta); im += value * Math.sin(theta);
  }
  return Math.hypot(re, im) / samples;
}

// Opt in with the Studio Docker image and a preseeded read-only Whisper base model cache.
test.skipIf(process.env.STUDIO_TEST_RENDER !== "1")("selected clips render independent, trimmed, playable videos with their own audio", async () => {
  const parent = mkdtempSync(join(tmpdir(), "studio-real-export-"));
  const { projectDir, project } = createStudioProject({ projectsDir: parent, slug: "integration", format: "ugc-ads" });
  const red = fixture(projectDir, "red", "red", 1000, "Red apple.", 1.6);
  const blue = fixture(projectDir, "blue", "blue", 2000, "Blue ocean.", 2.2);
  blue.takes.unshift({ ...red.takes[0]!, take_id: "rejected", picked: false });
  await mutateProject(project.dirName, p => { p.sequences = [red, blue]; }, { projectsDir: parent });
  const server = createStudioServer({ port: 0, projectsDir: parent, watch: false });
  async function submit(id: string, title: string, ids: string[]) {
    const res = await fetch(server.url + "/api/jobs", { method: "POST",
      headers: { Origin: server.url, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "montage.export", project: project.dirName, input: { id, title, sequence_ids: ids } }),
    });
    expect(res.status).toBe(202);
    return server.app.runner.wait((await res.json()).job.id);
  }
  try {
    const finished = [];
    for (const [seq, duration, isBlue] of [[red, 1.6, false], [blue, 2.2, true]] as const) {
      const job = await submit("cut-" + seq.id, seq.title!, [seq.id]);
      if (job.state !== "succeeded") throw new Error("Named export failed: " + job.error);
      const result = job.result as { file: string; sequence_ids: string[] };
      expect(result.sequence_ids).toEqual([seq.id]);
      const path = join(projectDir, result.file);
      const seconds = Number(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).toString().trim());
      expect(Math.abs(seconds - duration)).toBeLessThan(0.1);
      run(["ffmpeg", "-v", "error", "-xerror", "-i", path, "-f", "null", "-"]);
      const rgb = run(["ffmpeg", "-v", "error", "-ss", "0.25", "-i", path, "-frames:v", "1", "-vf", "crop=32:32:0:0,scale=1:1,format=rgb24", "-f", "rawvideo", "pipe:1"]);
      expect(isBlue ? rgb[2]! - rgb[0]! : rgb[0]! - rgb[2]!).toBeGreaterThan(130);
      const selectedTone = audioMarker(path, duration - 0.4, isBlue ? 2000 : 1000);
      const otherTone = audioMarker(path, duration - 0.4, isBlue ? 1000 : 2000);
      expect(selectedTone).toBeGreaterThan(20 * Math.max(1, otherTone));
      finished.push({ file: path, bytes: readFileSync(path) });
    }
    expect((await submit("cut-blue", "Invalid revision", ["missing"])).state).toBe("failed");
    const gallery = await (await fetch(server.url + "/api/projects/" + project.dirName + "/exports")).json();
    expect(gallery.exports.map((row: { id: string }) => row.id)).toEqual(["cut-red", "cut-blue"]);
    for (const entry of finished) expect(readFileSync(entry.file).equals(entry.bytes)).toBe(true);
    const saved = readProject(project.dirName, { projectsDir: parent }).project;
    expect(saved.final.raw_file).toBeNull();
    expect(saved.sequences.map(s => s.id)).toEqual(["red", "blue"]);
    expect(existsSync(join(projectDir, "edit", "work"))).toBe(false);
    expect(existsSync(join(projectDir, "final", "final.mp4"))).toBe(false);
    expect(readdirSync(join(projectDir, "edit")).some(name => name.startsWith("export-"))).toBe(false);
  } finally { await server.stop(); rmSync(parent, { recursive: true, force: true }); }
}, 240_000);

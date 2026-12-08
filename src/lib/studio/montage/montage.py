#!/usr/bin/env python3
"""Machina Studio montage engine (engine 1): one builder for every UGC project.

Everything it cuts comes from the project's `project.json` (schema v2): the clips in order,
each winner's file and trims, the caption text (`caption ?? line`), `voice.sts`, the picked
music track and `edit.*`. Nothing about a project lives in this file.

Stages (each caches into edit/work/ and records a hash of its inputs in edit/work/build.json;
a stage whose inputs did not change is skipped):
  1. words     local Whisper word timestamps, aligned onto the canonical caption text
  2. cuts      speech onset/offset per take -> frame-snapped in/out points
  3. timeline  caption chunks + overlay events on the final timeline -> work/timeline.json
  4. overlay   headless Chrome renders the overlay template frame by frame -> transparent PNGs
  5. audio     clean voice concat -> Speech-to-Speech voice (when on) -> ducked music bed -> work/mix.wav
  6. video     normalize the winners to 1080x1920/30fps, concat, composite overlay, mux -> final/final.mp4
  7. proxy     720p faststart proxy -> final/final.proxy.mp4
  8. verify    ffprobe + loudness + one keyframe PNG per clip

Usage:
  montage.py --project <dir> [stage ...]   build (default: every stage that is out of date)
      --events       one JSON object per line on stdout: {stage, state, progress, message}
      --plan         print which stages are cached or stale as JSON, build nothing
      --fresh        ignore every cache, the whisper cache included
      --offline      never call ElevenLabs: fail when the converted voice is out of date
      --voice-only   stop the audio stage after the clean voice track (work/voice_clean.wav)
      --adopt        record the current inputs as what the files on disk were built from
      --engine <n>   refuse to run unless this is engine <n> (the per-project shim pins it)

Python standard library, ffmpeg/ffprobe, MLX Whisper or OpenAI Whisper, node + headless Chrome.
"""
from __future__ import annotations

import datetime
import difflib
import hashlib
import json
import math
import os
import re
import shutil
import signal
import struct
import subprocess
import sys
import time
import unicodedata
import wave
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parent
# Project shims execute this engine with runpy, which retains the shim’s import path.
sys.path.insert(0, str(ENGINE_DIR))
from whisper_cli import MLX_MODEL, whisper_command, whisper_settings

ENGINE = "1"
STAGES = ["words", "cuts", "timeline", "overlay", "audio", "video", "proxy", "verify"]

FPS = 30
SIZES = {"9:16": (1080, 1920)}
_, WHISPER_IS_MLX, WHISPER_MODEL = whisper_settings(montage=True)
WHISPER_CACHE_ID = WHISPER_MODEL if WHISPER_IS_MLX else f"cpu:{WHISPER_MODEL}"
STS_MODEL = "eleven_multilingual_sts_v2"
ELEVENLABS_URL = "https://api.elevenlabs.io"
BGM_FADE_IN, BGM_FADE_OUT = 0.6, 1.6
AUDIO_FADE_IN, AUDIO_FADE_OUT = 0.012, 0.012
ONSET_PAD, TAIL_PAD = 0.12, 0.22  # used only for a take without explicit trims

# A caption preset is a chunking feel. Both draw captions natively (no pills, no bounce).
PRESETS = {
    "tiktok-native": dict(max_gap=0.40, target=2 / 3, chunk_cost=45, overflow=False,
                          weak={"my", "so"}),
    "tiktok-highlight": dict(max_gap=0.35, target=0.72, chunk_cost=40, overflow=True, weak=set()),
}
WEAK_WORDS = {"a", "an", "the", "and", "or", "for", "to", "of", "with", "in", "on", "at", "it", "its", "is",
              "that", "this", "your"}

DEFAULT_EDIT = dict(voice_lufs=-14.0, final_lufs=-14.0, final_tp=-2.0,
                    captions=dict(preset="tiktok-native", max_words=4, max_chars=24, font_px=62, y_px=1410,
                                  emphasis=[]),
                    overlay=dict(enabled=False, file="edit/overlay/overlay.html", events=[]))
DEFAULT_STS = dict(enabled=False, voice_id=None, model=STS_MODEL, stability=0.48, similarity=0.8, style=0.18)


class Fail(Exception):
    """A problem the operator can act on. Its message is shown as is."""


# ----------------------------------------------------------------------------- output
class Out:
    """Human lines on stdout, or JSON events with --events. Everything also goes to build.log."""

    def __init__(self) -> None:
        self.events = False
        self.log_file = None
        self.stage: str | None = None

    def open(self, work: Path, events: bool) -> None:
        self.events = events
        work.mkdir(parents=True, exist_ok=True)
        log = work / "build.log"
        if log.exists() and log.stat().st_size > 400_000:  # keep the recent past, not all of it
            log.write_text(log.read_text(encoding="utf-8", errors="replace")[-100_000:], encoding="utf-8")
        self.log_file = open(log, "a", encoding="utf-8")
        self.log(f"--- {now_iso()} montage engine {ENGINE}")

    def log(self, line: str) -> None:
        line = redact(line)
        if self.log_file:
            self.log_file.write(line + "\n")
            self.log_file.flush()
        if not self.events:
            print(line, flush=True)

    def emit(self, stage: str, state: str, progress: float, message: str = "", **extra) -> None:
        if self.events:
            event = dict(stage=stage, state=state, progress=round(max(0.0, min(1.0, progress)), 3),
                         message=redact(message), **extra)
            print(json.dumps(event, ensure_ascii=False), flush=True)
        if self.log_file and state != "running":
            self.log_file.write(f"== {stage}: {state}{' · ' + redact(message) if message else ''}\n")
            self.log_file.flush()
        if not self.events and state != "running":
            print(f"== {stage}: {state}{' · ' + message if message else ''}", flush=True)

    def progress(self, fraction: float, message: str = "") -> None:
        if self.stage:
            self.emit(self.stage, "running", fraction, message)


OUT = Out()
CHILD: subprocess.Popen | None = None


def now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def redact(text: str) -> str:
    """No key ever reaches a log line: the ElevenLabs header and anything shaped like its key."""
    text = re.sub(r"(?i)(xi-api-key:\s*)\S+", r"\1[REDACTED]", text)
    return re.sub(r"\bsk_[A-Za-z0-9]{16,}\b", "[REDACTED]", text)


def _stop(signum, _frame) -> None:
    if CHILD and CHILD.poll() is None:
        CHILD.terminate()
    sys.exit(130)


def run(cmd: list, capture: bool = False, on_line=None, quiet: bool = False) -> str:
    """Run a command, logged with secrets redacted. `on_line` receives stdout lines as they come."""
    global CHILD
    argv = [str(c) for c in cmd]
    if not quiet:
        OUT.log("  $ " + " ".join(argv)[:240])
    CHILD = subprocess.Popen(argv, stdout=subprocess.PIPE if (capture or on_line) else subprocess.DEVNULL,
                             stderr=subprocess.PIPE, text=True)
    out_lines: list[str] = []
    if on_line:
        for line in CHILD.stdout:  # type: ignore[union-attr]
            out_lines.append(line)
            on_line(line.rstrip("\n"))
    stdout, stderr = CHILD.communicate()
    code, CHILD = CHILD.returncode, None
    if code != 0:
        tail = redact((stderr or "").strip()[-600:] or (stdout or "").strip()[-600:])
        raise Fail(f"{Path(argv[0]).name} failed ({code}): {tail}")
    return "".join(out_lines) + (stdout or "")


def tool(name: str, env: str | None = None) -> str:
    path = (os.environ.get(env) if env else None) or shutil.which(name)
    if not path:
        raise Fail(f"{name} not found in PATH")
    return path


def ffprobe_json(path: Path) -> dict:
    return json.loads(run([tool("ffprobe"), "-v", "error", "-show_format", "-show_streams", "-of", "json", path],
                          capture=True))


def media_seconds(path: Path) -> float:
    out = run([tool("ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
              capture=True, quiet=True)
    return float(out.strip() or 0)


def measure_loudness(args: list) -> tuple[float, float]:
    """Integrated LUFS + true peak dBTP of an ffmpeg audio input."""
    global CHILD
    argv = [tool("ffmpeg"), "-hide_banner", "-nostats", *[str(a) for a in args], "-af", "ebur128=peak=true",
            "-f", "null", "-"]
    CHILD = subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    _, stderr = CHILD.communicate()
    code, CHILD = CHILD.returncode, None
    summary = stderr[stderr.rfind("Summary:"):]
    lufs = re.search(r"I:\s+(-?[\d.]+) LUFS", summary)
    peak = re.search(r"Peak:\s+(-?[\d.]+) dBFS", summary)
    if code != 0 or not lufs or not peak:
        raise Fail(f"could not measure loudness: {redact(stderr.strip()[-300:])}")
    return float(lufs.group(1)), float(peak.group(1))


def sha_file(path: Path, cache: dict) -> str:
    """Content hash, remembered by size and mtime so a plan only stats the file."""
    try:
        st = path.stat()
    except OSError:
        return "missing"
    key = str(path)
    hit = cache.get(key)
    if hit and hit.get("size") == st.st_size and hit.get("mtime_ns") == st.st_mtime_ns:
        return hit["sha"]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    cache[key] = dict(size=st.st_size, mtime_ns=st.st_mtime_ns, sha=h.hexdigest())
    return cache[key]["sha"]


def digest(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()[:16]


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp{os.getpid()}")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


# ----------------------------------------------------------------------------- project.json
class Build:
    """One project's edit, read from project.json, and where its files live."""

    def __init__(self, project_dir: Path, export_dir: Path | None = None) -> None:
        self.dir = project_dir
        if export_dir is not None:
            export_dir = export_dir.resolve(strict=True)
            if export_dir.parent != (project_dir / "edit").resolve() or project_dir.resolve() not in export_dir.parents:
                raise Fail("The export workspace must be inside the project's edit directory")
        self.work = (export_dir or project_dir / "edit") / "work"
        self.final = (export_dir or project_dir) / "final"
        path = (export_dir or project_dir) / "project.json"
        if not path.exists():
            raise Fail(f"No project.json in {project_dir}")
        p = json.loads(path.read_text(encoding="utf-8"))
        if p.get("schemaVersion") != 2:
            raise Fail("project.json is not schema v2: run `os studio adopt` (or open it in Studio) first")
        self.key = p.get("dirName") or project_dir.name
        aspect = p.get("aspect_ratio", "9:16")
        if aspect not in SIZES:
            raise Fail(f"The montage engine cuts 9:16 projects (this one is {aspect})")
        self.w, self.h = SIZES[aspect]

        edit = {**DEFAULT_EDIT, **(p.get("edit") or {})}
        self.captions = {**DEFAULT_EDIT["captions"], **(edit.get("captions") or {})}
        self.overlay = {**DEFAULT_EDIT["overlay"], **(edit.get("overlay") or {})}
        if self.captions["preset"] not in PRESETS:
            raise Fail(f"Unknown caption preset: {self.captions['preset']}")
        self.voice_lufs = float(edit["voice_lufs"])
        self.final_lufs = float(edit["final_lufs"])
        self.final_tp = float(edit["final_tp"])
        self.sts = {**DEFAULT_STS, **((p.get("voice") or {}).get("sts") or {})}
        music = p.get("music") or {}
        self.bgm_lufs = float(music.get("bgm_lufs", -22))
        self.duck = bool(music.get("duck", True))
        track = next((t for t in music.get("tracks", []) if t.get("picked")), None)
        self.bgm = self.inside(track["file"]) if track else None
        if self.bgm and not self.bgm.exists():
            raise Fail(f"The picked music track is missing on disk: {track['file']}")

        overrides = self.captions.get("chunks") or {}
        self.clips: list[dict] = []
        self.problem: str | None = None
        for seq in p.get("sequences", []):
            winner = next((t for t in seq.get("takes", []) if t.get("picked")), None)
            if not winner or not winner.get("file"):
                self.problem = self.problem or f"{seq['id']} has no winner yet: lock one in Clips"
                continue
            src = self.inside(winner["file"])
            if not src.exists():
                self.problem = self.problem or f"{seq['id']}: the winning take is missing on disk ({winner['file']})"
                continue
            text = (seq.get("caption") or seq.get("line") or "").strip()
            if not text:
                self.problem = self.problem or f"{seq['id']} has no line to caption"
                continue
            override = overrides.get(seq["id"])
            lines = None
            if isinstance(override, dict) and override.get("from") == text:
                lines = [ln.strip() for ln in override.get("lines", []) if isinstance(ln, str) and ln.strip()] or None
            self.clips.append(dict(id=seq["id"], title=seq.get("title") or seq["id"], src=src, file=winner["file"],
                                   in_=winner.get("in_s"), out=winner.get("out_s"),
                                   fps=float(winner.get("fps") or 24), script=text, lines=lines))
        if not p.get("sequences"):
            self.problem = "This project has no clips yet"

        # build.json is written by builds only. The content-hash cache is its own file, so a
        # plan (which any reader may ask for mid-build) can never overwrite a stage's record.
        self.state_path = self.work / "build.json"
        self.state = read_json(self.state_path, {}) or {}
        self.state.setdefault("stages", {})
        self.state.setdefault("measured", {})
        self.files_path = self.work / "hashes.json"
        self.files = read_json(self.files_path, {}) or {}
        self._files_seen = len(self.files)
        self._hashes: dict | None = None

    def inside(self, rel: str) -> Path:
        """A path project.json names, proven to sit inside the project."""
        path = (self.dir / rel).resolve()
        root = self.dir.resolve()
        if root != path and root not in path.parents:
            # takes/ may be a symlink into another folder (a scratch copy): allow the link itself
            link = self.dir / rel
            if not (Path(os.path.abspath(link)) == link.absolute() and root in Path(os.path.abspath(link)).parents):
                raise Fail(f"{rel} is outside the project")
            return Path(os.path.abspath(link))
        return self.dir / rel

    def sha(self, path: Path | None) -> str:
        if not path:
            return "none"
        before = self.files.get(str(path))
        sha = sha_file(path, self.files)
        if self.files.get(str(path)) != before:
            self._files_seen = -1
        return sha

    def save_hashes(self) -> None:
        """Remember content hashes, so the next plan only stats the files."""
        if self._files_seen == -1 and self.work.exists():
            write_json(self.files_path, self.files)
            self._files_seen = len(self.files)

    def save(self) -> None:
        write_json(self.state_path, self.state)
        self.save_hashes()

    # -- overlay template
    def template(self) -> Path:
        """The project's own overlay file when it has one, else the shared layer for its style."""
        own = self.overlay.get("file")
        if own:
            try:
                path = self.inside(own)
                if path.is_file():
                    return path
            except Fail:
                pass
        return ENGINE_DIR / ("captions-cards.html" if self.overlay.get("enabled") else "captions-native.html")

    def converted(self) -> Path:
        return self.work / "voice_elevenlabs.mp3"

    # -- input hashes
    def hashes(self) -> dict:
        if self._hashes is None:
            cap = self.captions
            h: dict[str, str] = {}
            takes = [(c["id"], self.sha(c["src"])) for c in self.clips]
            h["words"] = digest("words.1", WHISPER_CACHE_ID, takes, [c["lines"] or c["script"] for c in self.clips])
            # Cuts read the takes, never the caption text: rewording a caption must not move a
            # cut, or the voice (and a paid conversion of it) would go stale with it.
            h["cuts"] = digest("cuts.1", WHISPER_CACHE_ID, takes, ONSET_PAD, TAIL_PAD,
                               [(c["in_"], c["out"], c["fps"]) for c in self.clips])
            events = self.overlay.get("events", []) if self.overlay.get("enabled") else []
            h["timeline"] = digest("timeline.1", h["words"], h["cuts"], self.w, self.h, FPS, cap["preset"], cap["max_words"],
                                   cap["max_chars"], cap["font_px"], cap["y_px"], sorted(cap.get("emphasis") or []),
                                   events)
            h["overlay"] = digest("overlay.1", h["timeline"], self.sha(self.template()),
                                  self.sha(ENGINE_DIR / "render.mjs"))
            h["voice"] = digest("voice.1", h["cuts"], self.voice_lufs)
            sts = self.sts
            sts_in = [sts["voice_id"], sts["model"], sts["stability"], sts["similarity"], sts["style"],
                      self.sha(self.converted())] if sts["enabled"] else None
            h["audio"] = digest("audio.1", h["voice"], sts_in, self.sha(self.bgm), self.bgm_lufs, self.duck,
                                self.final_lufs, self.final_tp)
            h["video"] = digest("video.1", h["cuts"], h["overlay"], h["audio"])
            h["proxy"] = digest("proxy.1", h["video"])
            h["verify"] = digest("verify.1", h["video"], h["timeline"])
            self._hashes = h
        return self._hashes

    def outputs(self, stage: str) -> list[Path]:
        w = self.work
        return {
            "words": [w / "aligned.json"],
            "cuts": [w / "cuts.json"],
            "timeline": [w / "timeline.json"],
            "overlay": [w / "overlay_frames" / "00000.png"],
            "voice": [w / "voice_clean.wav"],
            "audio": [w / "mix.wav"],
            "video": [self.final / "final.mp4"],
            "proxy": [self.final / "final.proxy.mp4"],
            "verify": [w / "verify"],
        }[stage]

    def cached(self, stage: str) -> bool:
        rec = self.state["stages"].get(stage)
        return bool(rec) and rec.get("hash") == self.hashes()[stage] and all(o.exists() for o in self.outputs(stage))

    def stamp(self, stage: str, seconds: float | None = None) -> None:
        self._hashes = None  # a stage may have written a file another stage hashes
        self.state["stages"][stage] = dict(hash=self.hashes()[stage], at=now_iso(),
                                           **({} if seconds is None else {"seconds": round(seconds, 2)}))
        self.save()

    # -- converted voice
    def voice_status(self) -> dict:
        """Is the Speech-to-Speech result on disk the one this cut needs?"""
        sts = self.sts
        if not sts["enabled"]:
            return dict(state="off", reason=None)
        mp3, clean = self.converted(), self.work / "voice_clean.wav"
        if not sts["voice_id"]:
            return dict(state="missing", reason="No voice is chosen")
        if not mp3.exists():
            return dict(state="missing", reason="The voice has not been converted yet")
        if not self.cached("voice"):
            return dict(state="stale", reason="The clean voice track changed since it was converted")
        side = read_json(self.work / "voice_elevenlabs.json")
        if not side:
            # Converted before Studio kept a record: Speech-to-Speech keeps timing, so the same
            # length as the clean track is the proof it was made from it.
            if abs(media_seconds(mp3) - media_seconds(clean)) > 0.25:
                return dict(state="stale", reason="The converted voice is not the length of the clean voice track")
            return dict(state="fresh", reason=None)
        if not side.get("legacy"):
            want = dict(voice_id=sts["voice_id"], model=sts["model"], stability=sts["stability"],
                        similarity=sts["similarity"], style=sts["style"])
            for key, value in want.items():
                if side.get(key) != value:
                    return dict(state="stale", reason=f"The {key.replace('_', ' ')} changed since it was converted")
        if side.get("source_sha256") != self.sha(clean):
            return dict(state="stale", reason="The clean voice track changed since it was converted")
        return dict(state="fresh", reason=None)


# ----------------------------------------------------------------------------- 1. words
def extract_wav(src: Path, dst: Path, sr: int = 16000) -> Path:
    dst.parent.mkdir(parents=True, exist_ok=True)
    run([tool("ffmpeg"), "-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", sr, dst])
    return dst


def spoken(path: Path) -> list[dict]:
    """The words whisper heard in one take, with their times."""
    data = json.loads(path.read_text(encoding="utf-8"))
    return [dict(text=w["word"].strip(), start=w["start"], end=w["end"])
            for s in data["segments"] for w in s.get("words", [])]


def transcript_key(b: Build, clip: dict) -> str:
    file_hash = b.sha(clip["src"])
    return file_hash if WHISPER_CACHE_ID == MLX_MODEL else digest(WHISPER_CACHE_ID, file_hash)


def transcribe(b: Build, clip: dict, fresh: bool, index: dict) -> list[dict]:
    """Whisper word timings of one take, cached per take content."""
    out_dir = b.work / "words"
    out = out_dir / f"{clip['id']}.json"
    sha = transcript_key(b, clip)
    known = index.get(clip["id"])
    # A cache from before the index existed belongs to the winner it was made from.
    usable = out.exists() and (known == sha or (known is None and WHISPER_CACHE_ID == MLX_MODEL and not index.get("__indexed__")))
    if fresh or not usable:
        out_dir.mkdir(parents=True, exist_ok=True)
        wav = extract_wav(clip["src"], b.work / "audio" / f"{clip['id']}.wav")
        try:
            run(whisper_command(wav, out_dir, montage=True))
        except FileNotFoundError as exc:
            raise Fail(str(exc)) from exc
        if not out.exists():
            raise Fail(f"whisper wrote no transcript for {clip['id']}")
    index[clip["id"]] = sha
    return spoken(out)


def norm(tok: str) -> str:
    tok = unicodedata.normalize("NFKD", tok).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", tok)


def tokenize_script(script: str) -> list[dict]:
    """Display tokens; an em-dash marks a phrase break instead of being a word."""
    toks: list[dict] = []
    for raw in re.split(r"[ \n\t]+", script.strip()):
        if raw in ("—", "–"):
            if toks:
                toks[-1]["brk"] = True
            continue
        toks.append(dict(text=raw, brk=bool(re.search(r"[,.!?;:]$", raw))))
    return toks


def tokenize_lines(lines: list[str]) -> list[dict]:
    """Hand-set caption chunks: every line is one chunk, shown exactly as written."""
    toks: list[dict] = []
    for i, line in enumerate(lines):
        words = [w for w in re.split(r"[ \n\t]+", line.strip()) if w]
        for k, word in enumerate(words):
            toks.append(dict(text=word, brk=k == len(words) - 1, line=i))
    return toks


def align(disp: list[dict], asr: list[dict]) -> list[dict]:
    """Map whisper timings onto the display tokens (difflib on normalized forms)."""
    a, b = [norm(t["text"]) for t in disp], [norm(w["text"]) for w in asr]
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                disp[i1 + k].update(start=asr[j1 + k]["start"], end=asr[j1 + k]["end"])
        elif tag == "replace":
            s, e = asr[j1]["start"], asr[j2 - 1]["end"]
            n = i2 - i1
            for k in range(n):  # spread the ASR span evenly over the display tokens
                disp[i1 + k].update(start=s + (e - s) * k / n, end=s + (e - s) * (k + 1) / n)
    for i, t in enumerate(disp):
        if "start" not in t:
            prev_end = next((disp[j]["end"] for j in range(i - 1, -1, -1) if "end" in disp[j]), 0.0)
            nxt = next((disp[j]["start"] for j in range(i + 1, len(disp)) if "start" in disp[j]), prev_end + 0.3)
            t.update(start=prev_end, end=max(prev_end + 0.05, nxt))
    return disp


def stage_words(b: Build, fresh: bool) -> None:
    index_path = b.work / "words" / "index.json"
    index = read_json(index_path, {}) or {}
    words = {}
    for i, c in enumerate(b.clips):
        OUT.progress(i / len(b.clips), f"Words of {c['id']}")
        asr = transcribe(b, c, fresh, index)
        if not asr:
            raise Fail(f"{c['id']}: no speech found in {c['file']}")
        disp = tokenize_lines(c["lines"]) if c["lines"] else tokenize_script(c["script"])
        words[c["id"]] = align(disp, asr)
        OUT.log(f"  {c['id']}: " + " ".join(f"{w['text']}@{w['start']:.2f}" for w in words[c["id"]]))
    index["__indexed__"] = True
    write_json(index_path, index)
    write_json(b.work / "aligned.json", words)


# ----------------------------------------------------------------------------- 2. cuts
def envelope_db(wav_path: Path, hop_s: float = 0.02) -> list[float]:
    with wave.open(str(wav_path)) as w:
        sr, n = w.getframerate(), w.getnframes()
        data = struct.unpack("<%dh" % n, w.readframes(n))
    hop = int(sr * hop_s)
    env = []
    for i in range(0, n - hop, hop):
        seg = data[i:i + hop]
        rms = math.sqrt(sum(x * x for x in seg) / hop) + 1e-9
        env.append(20 * math.log10(rms / 32768))
    return env


def stage_cuts(b: Build) -> None:
    """Explicit trims win. Otherwise the in point is the speech onset from a 20ms RMS envelope
    (-38 dBFS gate) and the out point is min(envelope, last spoken word) plus a short tail.
    Everything snaps to the take's own frame grid, so audio and video never drift."""
    cuts = []
    for i, c in enumerate(b.clips):
        OUT.progress(i / len(b.clips), f"Measuring {c['id']}")
        fps = c["fps"]
        dur = float(ffprobe_json(c["src"])["format"]["duration"])
        wav = b.work / "audio" / f"{c['id']}.wav"
        if not wav.exists():
            extract_wav(c["src"], wav)
        env = envelope_db(wav)
        voiced = [k for k, e in enumerate(env) if e > -38]
        onset = voiced[0] * 0.02 if voiced else 0.0
        heard = spoken(b.work / "words" / f"{c['id']}.json")
        last_word = heard[-1]["end"] if heard else dur
        offset = min((voiced[-1] + 1) * 0.02, last_word + TAIL_PAD) if voiced else dur
        t_in = c["in_"] if c["in_"] is not None else max(0.0, onset - ONSET_PAD)
        t_in = round(t_in * fps) / fps
        last = math.floor(dur * fps)
        if c["out"] is not None:  # a chosen out point is a frame: project.json keeps it to the millisecond
            t_out = min(last, round(c["out"] * fps)) / fps
        else:  # a measured one keeps the whole last voiced frame
            t_out = min(last, math.ceil(round(min(dur, offset) * fps, 3))) / fps
        if t_out <= t_in:
            raise Fail(f"{c['id']}: the trim leaves nothing of the take (in {t_in:.2f}s, out {t_out:.2f}s)")
        cuts.append(dict(id=c["id"], file=c["file"], src_dur=dur, onset=onset, offset=offset,
                         t_in=t_in, t_out=t_out, dur=t_out - t_in))
        OUT.log(f"  {c['id']}: speech {onset:.2f}-{offset:.2f}s  cut {t_in:.3f}-{t_out:.3f}s ({t_out - t_in:.2f}s)")
    t = 0.0
    for cut in cuts:
        cut["start"] = t
        t += cut["dur"]
    OUT.log(f"  total {t:.2f}s")
    write_json(b.work / "cuts.json", cuts)


# ----------------------------------------------------------------------------- 3. timeline
def chunk_words(words: list[dict], max_words: int, max_chars: int, preset: dict) -> list[list[dict]]:
    """Split into phrases at punctuation and pauses, then partition each phrase into balanced
    chunks (DP): even line lengths, no chunk ending on a weak word, few one-word orphans."""
    weak = WEAK_WORDS | preset["weak"]
    target = round(max_chars * preset["target"])
    phrases, cur = [], []
    for w in words:
        if cur and (cur[-1]["brk"] or w["start"] - cur[-1]["end"] > preset["max_gap"]):
            phrases.append(cur)
            cur = []
        cur.append(w)
    if cur:
        phrases.append(cur)

    def cost(ch: list[dict]) -> float:
        chars = sum(len(x["text"]) for x in ch) + len(ch) - 1
        too_many = len(ch) > max_words
        if too_many and preset["overflow"] and len(ch) == max_words + 1 and chars <= 14:
            too_many = False  # "in a W motion": one short word over reads better than an orphan
        if len(ch) > 1 and (too_many or chars > max_chars):
            return math.inf
        c = (chars - target) ** 2
        if len(ch) > 1 and norm(ch[-1]["text"]) in weak and not ch[-1]["brk"]:
            c += 200
        if len(ch) == 1 and len(ch[0]["text"].rstrip(",.!?")) < 8:
            c += 300
        return c

    chunks = []
    for ph in phrases:
        n = len(ph)
        best = [0.0] + [math.inf] * n
        back = [0] * (n + 1)
        for j in range(1, n + 1):
            for i in range(max(0, j - max_words - 1), j):
                c = best[i] + cost(ph[i:j]) + preset["chunk_cost"]
                if c < best[j]:
                    best[j], back[j] = c, i
        parts, j = [], n
        while j > 0:
            parts.append(ph[back[j]:j])
            j = back[j]
        chunks += parts[::-1]
    return chunks


def by_line(words: list[dict]) -> list[list[dict]]:
    chunks: list[list[dict]] = []
    for w in words:
        if chunks and chunks[-1][0]["line"] == w["line"]:
            chunks[-1].append(w)
        else:
            chunks.append([w])
    return chunks


def stage_timeline(b: Build) -> None:
    cuts = json.loads((b.work / "cuts.json").read_text(encoding="utf-8"))
    words = json.loads((b.work / "aligned.json").read_text(encoding="utf-8"))
    cut = {c["id"]: c for c in cuts}
    total = cuts[-1]["start"] + cuts[-1]["dur"]
    cap = b.captions
    preset = PRESETS[cap["preset"]]
    emphasis = {str(e).lower() for e in cap.get("emphasis") or []}
    hand_set = {c["id"] for c in b.clips if c["lines"]}

    # Shift every word onto the final timeline; drop anything outside the kept range.
    tl_words: dict[str, list[dict]] = {}
    for cid, ws in words.items():
        if cid not in cut:
            continue
        c = cut[cid]
        kept = []
        for w in ws:
            s = max(w["start"], c["t_in"]) - c["t_in"] + c["start"]
            e = min(w["end"], c["t_out"]) - c["t_in"] + c["start"]
            if e > s:
                kept.append(dict(w, start=round(s, 3), end=round(e, 3), clip=cid))
        tl_words[cid] = kept

    captions = []
    for cid in [c["id"] for c in cuts]:
        c = cut[cid]
        clip_end = c["start"] + c["dur"]
        ws = tl_words.get(cid, [])
        chunks = by_line(ws) if cid in hand_set else chunk_words(ws, int(cap["max_words"]), int(cap["max_chars"]), preset)
        for i, ch in enumerate(chunks):
            start = max(c["start"], ch[0]["start"] - 0.05)
            nxt = chunks[i + 1][0]["start"] - 0.05 if i + 1 < len(chunks) else clip_end
            end = min(nxt, ch[-1]["end"] + 0.45, clip_end)
            shown = []
            for w in ch:
                text = w["text"] if cid in hand_set or w["text"][-1] not in ",." else w["text"].rstrip(",.")
                word = dict(text=text, start=w["start"], end=w["end"])
                if emphasis:
                    word["emph"] = w["text"].lower().strip(",.!?") in emphasis
                shown.append(word)
            captions.append(dict(start=round(start, 3), end=round(end, 3), clip=cid, words=shown))

    def find_word(cid: str, text: str, nth: int) -> dict:
        hits = [w for w in tl_words.get(cid, []) if norm(w["text"]) == norm(text)]
        if nth >= len(hits):
            raise Fail(f"Overlay: the word “{text}” (occurrence {nth + 1}) is not spoken in {cid}")
        return hits[nth]

    def resolve(a: dict) -> float:
        at, offset = a.get("at", "abs"), float(a.get("offset_s") or 0)
        if at == "abs":
            return offset
        cid = a.get("clip")
        if cid not in cut:
            raise Fail(f"Overlay: there is no clip {cid}")
        if at in ("clip_start", "clip_end"):
            c = cut[cid]
            return (c["start"] if at == "clip_start" else c["start"] + c["dur"]) + offset
        w = find_word(cid, a.get("word") or "", int(a.get("nth") or 0))
        return (w["start"] if at == "word_start" else w["end"]) + offset

    overlays = []
    for o in (b.overlay.get("events", []) if b.overlay.get("enabled") else []):
        ev = {k: v for k, v in o.items() if k not in ("start", "end", "marks")}
        ev.update(start=round(resolve(o["start"]), 3), end=round(resolve(o["end"]), 3))
        if o.get("marks"):
            ev["marks"] = {k: round(resolve(v), 3) for k, v in o["marks"].items()}
        overlays.append(ev)

    timeline = dict(width=b.w, height=b.h, fps=FPS, duration=round(total, 3),
                    style=dict(font_px=cap["font_px"], y_px=cap["y_px"], preset=cap["preset"]),
                    clips=[dict(id=c["id"], start=round(c["start"], 3), dur=round(c["dur"], 3)) for c in cuts],
                    captions=captions, overlays=overlays)
    write_json(b.work / "timeline.json", timeline)
    OUT.log(f"  {len(captions)} caption chunks, {len(overlays)} overlay events, {total:.2f}s")
    for o in overlays:
        OUT.log(f"    {o['kind']:8s} {o['start']:6.2f} -> {o['end']:6.2f}  {o.get('marks', '')}")


# ----------------------------------------------------------------------------- 4. overlay
def stage_overlay(b: Build) -> None:
    frames = b.work / "overlay_frames"
    if frames.exists():
        shutil.rmtree(frames)
    frames.mkdir(parents=True, exist_ok=True)
    template = b.template()
    OUT.log(f"  template {template}")

    def on_line(line: str) -> None:
        OUT.log(line)
        m = re.search(r"frame (\d+)/(\d+)", line)
        if m:
            OUT.progress(int(m.group(1)) / max(1, int(m.group(2))), f"Frame {m.group(1)} of {m.group(2)}")

    run([tool("node"), ENGINE_DIR / "render.mjs", template, b.work / "timeline.json", frames], on_line=on_line)


# ----------------------------------------------------------------------------- 5. audio
def clip_audio_chain(i: int, cut: dict, gain_db: float) -> str:
    return (f"[{i}:a]atrim={cut['t_in']:.6f}:{cut['t_out']:.6f},asetpts=PTS-STARTPTS,"
            f"aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume={gain_db:.2f}dB,"
            f"afade=t=in:d={AUDIO_FADE_IN},afade=t=out:st={cut['dur'] - AUDIO_FADE_OUT:.6f}:d={AUDIO_FADE_OUT}[a{i}]")


def elevenlabs_key() -> str:
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    env_path = next((p / ".env" for p in ENGINE_DIR.parents if (p / ".env").exists() and (p / "src").is_dir()), None)
    if not key and env_path:
        for ln in env_path.read_text().splitlines():
            if ln.startswith("ELEVENLABS_API_KEY="):
                key = ln.split("=", 1)[1].strip().strip('"').strip("'")
                break
    if not key:
        raise Fail("ELEVENLABS_API_KEY not found in the environment or .env")
    return key


def elevenlabs_sts(b: Build, src_wav: Path, dst_mp3: Path) -> None:
    """Speech-to-Speech keeps timing, so lip-sync is untouched. The key never reaches a log."""
    sts = b.sts
    settings = json.dumps(dict(stability=sts["stability"], similarity_boost=sts["similarity"], style=sts["style"],
                               use_speaker_boost=True))
    base = os.environ.get("ELEVENLABS_BASE_URL", ELEVENLABS_URL).rstrip("/")
    tmp = dst_mp3.with_name(f".{dst_mp3.name}.tmp")
    run(["curl", "-sS", "--fail-with-body", "-X", "POST",
         f"{base}/v1/speech-to-speech/{sts['voice_id']}?output_format=mp3_44100_192",
         "-H", f"xi-api-key: {elevenlabs_key()}",
         "-F", f"audio=@{src_wav}",
         "-F", f"model_id={sts['model']}",
         "-F", "remove_background_noise=true",
         "-F", f"voice_settings={settings}",
         "-o", tmp])
    tmp.replace(dst_mp3)
    write_json(b.work / "voice_elevenlabs.json",
               dict(source_sha256=b.sha(src_wav), voice_id=sts["voice_id"], model=sts["model"],
                    stability=sts["stability"], similarity=sts["similarity"], style=sts["style"],
                    remove_background_noise=True, credits=None, created_at=now_iso()))


def build_voice(b: Build, cuts: list[dict]) -> Path:
    """The clean, pre-music voice track: each winner trimmed and levelled, end to end."""
    voice_clean = b.work / "voice_clean.wav"
    if b.cached("voice"):
        return voice_clean
    inputs, chains = [], []
    for i, (cut, clip) in enumerate(zip(cuts, b.clips)):
        OUT.progress(0.4 * i / len(cuts), f"Levelling {cut['id']}")
        lufs, _ = measure_loudness(["-ss", f"{cut['t_in']:.6f}", "-t", f"{cut['dur']:.6f}", "-i", clip["src"]])
        gain = b.voice_lufs - lufs
        OUT.log(f"  {cut['id']}: {lufs:.1f} LUFS -> gain {gain:+.1f} dB")
        inputs += ["-i", clip["src"]]
        chains.append(clip_audio_chain(i, cut, gain))
    concat_in = "".join(f"[a{i}]" for i in range(len(cuts)))
    tmp = voice_clean.with_name(".voice_clean.tmp.wav")
    run([tool("ffmpeg"), "-v", "error", "-y", *inputs,
         "-filter_complex", f"{';'.join(chains)};{concat_in}concat=n={len(cuts)}:v=0:a=1[vout]",
         "-map", "[vout]", "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "1", tmp])
    tmp.replace(voice_clean)
    b.stamp("voice")
    return voice_clean


def stage_audio(b: Build, offline: bool, voice_only: bool) -> None:
    cuts = json.loads((b.work / "cuts.json").read_text(encoding="utf-8"))
    total = cuts[-1]["start"] + cuts[-1]["dur"]
    voice_clean = build_voice(b, cuts)
    if voice_only:
        return

    voice_src = voice_clean
    if b.sts["enabled"]:
        status = b.voice_status()
        if status["state"] != "fresh":
            if offline:
                raise Fail(f"{status['reason']}. Press Convert in Voice & Music, or turn Speech-to-Speech off.")
            if not b.sts["voice_id"]:
                raise Fail("Speech-to-Speech is on but no voice is chosen")
            OUT.progress(0.45, "Converting the voice with ElevenLabs")
            OUT.log(f"  running ElevenLabs Speech-to-Speech ({b.sts['voice_id']}) on the clean voice track")
            elevenlabs_sts(b, voice_clean, b.converted())
        elif not (b.work / "voice_elevenlabs.json").exists():
            write_json(b.work / "voice_elevenlabs.json",
                       dict(legacy=True, source_sha256=b.sha(voice_clean), voice_id=b.sts["voice_id"],
                            created_at=now_iso()))
        voice_src = b.converted()

    OUT.progress(0.6, "Mixing")
    v_lufs, _ = measure_loudness(["-i", voice_src])
    v_gain = b.voice_lufs - v_lufs
    OUT.log(f"  voice ({voice_src.name}): {v_lufs:.1f} LUFS -> gain {v_gain:+.1f} dB")
    measured = dict(voice_lufs=round(v_lufs, 1), voice_file=voice_src.name, bgm_lufs=None)

    voice_chain = (f"[0:a]atrim=0:{total:.6f},asetpts=PTS-STARTPTS,aresample=48000,"
                   f"aformat=sample_fmts=fltp:channel_layouts=stereo,volume={v_gain:.2f}dB")
    raw = b.work / "mix_raw.wav"
    if b.bgm:
        bgm_lufs, _ = measure_loudness(["-t", f"{total:.3f}", "-i", b.bgm])
        bgm_gain = b.bgm_lufs - bgm_lufs
        measured["bgm_lufs"] = round(bgm_lufs, 1)
        OUT.log(f"  bgm: {bgm_lufs:.1f} LUFS -> gain {bgm_gain:+.1f} dB (target {b.bgm_lufs} LUFS bed)")
        bed = (f"[1:a]atrim=0:{total:.6f},asetpts=PTS-STARTPTS,aresample=48000,"
               f"aformat=sample_fmts=fltp:channel_layouts=stereo,volume={bgm_gain:.2f}dB,"
               f"afade=t=in:d={BGM_FADE_IN},afade=t=out:st={max(0.0, total - BGM_FADE_OUT):.6f}:d={BGM_FADE_OUT}[bed]")
        if b.duck:
            graph = ";".join([voice_chain + ",asplit=2[voice][sc]", bed,
                              "[bed][sc]sidechaincompress=threshold=0.04:ratio=3:attack=25:release=350:makeup=1[duck]",
                              "[voice][duck]amix=inputs=2:normalize=0:duration=first[mix]"])
        else:
            graph = ";".join([voice_chain + "[voice]", bed, "[voice][bed]amix=inputs=2:normalize=0:duration=first[mix]"])
        run([tool("ffmpeg"), "-v", "error", "-y", "-i", voice_src, "-stream_loop", "-1", "-i", b.bgm,
             "-filter_complex", graph, "-map", "[mix]", "-t", f"{total:.6f}", "-c:a", "pcm_s24le", raw])
    else:
        run([tool("ffmpeg"), "-v", "error", "-y", "-i", voice_src, "-filter_complex", voice_chain + "[mix]",
             "-map", "[mix]", "-c:a", "pcm_s24le", raw])

    OUT.progress(0.85, "Setting the final level")
    lufs, tp = measure_loudness(["-i", raw])
    gain = b.final_lufs - lufs
    OUT.log(f"  mix: {lufs:.1f} LUFS / {tp:.1f} dBTP -> gain {gain:+.2f} dB, limit {b.final_tp} dBTP")
    out = b.work / "mix.wav"
    limit = 10 ** (b.final_tp / 20)
    tmp = out.with_name(".mix.tmp.wav")
    run([tool("ffmpeg"), "-v", "error", "-y", "-i", raw, "-af",
         f"volume={gain:.2f}dB,alimiter=limit={limit:.4f}:attack=2:release=60:level=disabled",
         "-c:a", "pcm_s24le", tmp])
    tmp.replace(out)
    lufs, tp = measure_loudness(["-i", out])
    OUT.log(f"  final mix: {lufs:.1f} LUFS / {tp:.1f} dBTP")
    measured.update(mix=dict(lufs=round(lufs, 1), tp=round(tp, 1), duration=round(total, 3)))
    b.state["measured"].update(measured)


# ----------------------------------------------------------------------------- 6. video
def stage_video(b: Build) -> None:
    cuts = json.loads((b.work / "cuts.json").read_text(encoding="utf-8"))
    total = cuts[-1]["start"] + cuts[-1]["dur"]
    W, H = b.w, b.h
    inputs, chains = [], []
    for i, (cut, clip) in enumerate(zip(cuts, b.clips)):
        inputs += ["-i", clip["src"]]
        chains.append(
            f"[{i}:v]trim={cut['t_in']:.6f}:{cut['t_out']:.6f},setpts=PTS-STARTPTS,"
            f"scale={W}:{H}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd+full_chroma_int,"
            f"crop={W}:{H},setsar=1,format=yuv420p[v{i}]")
    n = len(cuts)
    ov, mix = n, n + 1
    inputs += ["-framerate", str(FPS), "-i", b.work / "overlay_frames" / "%05d.png", "-i", b.work / "mix.wav"]
    graph = ";".join(chains + [
        "".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0,fps={FPS},format=yuv420p[base]",
        f"[{ov}:v]format=rgba[ovl]",
        "[base][ovl]overlay=0:0:format=auto:shortest=0:eof_action=pass,format=yuv420p,setsar=1[out]",
    ])
    b.final.mkdir(exist_ok=True)
    out = b.final / "final.mp4"
    tmp = b.final / ".final.tmp.mp4"  # the master is replaced only by a finished file

    def on_line(line: str) -> None:
        m = re.match(r"out_time_us=(\d+)", line)
        if m:
            done = int(m.group(1)) / 1e6
            OUT.progress(done / total, f"Encoding {done:.0f} of {total:.0f}s")

    try:
        run([tool("ffmpeg"), "-v", "error", "-nostats", "-progress", "pipe:1", "-y", *inputs,
             "-filter_complex", graph, "-map", "[out]", "-map", f"{mix}:a", "-t", f"{total:.3f}",
             "-c:v", "libx264", "-preset", os.environ.get("STUDIO_MONTAGE_X264_PRESET", "slow"), "-crf", "16",
             "-profile:v", "high", "-level", "4.2", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", str(FPS * 2),
             "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
             "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-movflags", "+faststart", tmp], on_line=on_line)
        tmp.replace(out)
    finally:
        tmp.unlink(missing_ok=True)


# ----------------------------------------------------------------------------- 7. proxy
def stage_proxy(b: Build) -> None:
    out = b.final / "final.proxy.mp4"
    tmp = b.final / ".final.proxy.tmp.mp4"
    try:
        run([tool("ffmpeg"), "-v", "error", "-y", "-i", b.final / "final.mp4", "-vf", "scale=720:1280:flags=lanczos",
             "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp])
        tmp.replace(out)
    finally:
        tmp.unlink(missing_ok=True)


# ----------------------------------------------------------------------------- 8. verify
def measure_final(b: Build) -> dict:
    master = b.final / "final.mp4"
    info = ffprobe_json(master)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    num, _, den = v["r_frame_rate"].partition("/")
    lufs, tp = measure_loudness(["-i", master])
    return dict(width=v["width"], height=v["height"], fps=round(float(num) / float(den or 1), 3),
                duration=round(float(info["format"]["duration"]), 3), lufs=round(lufs, 1), tp=round(tp, 1),
                audio=f"{a['codec_name']} {a['sample_rate']}Hz {a['channels']}ch" if a else None,
                size=master.stat().st_size)


def stage_verify(b: Build) -> None:
    timeline = json.loads((b.work / "timeline.json").read_text(encoding="utf-8"))
    final = measure_final(b)
    OUT.log(f"  video {final['width']}x{final['height']} {final['fps']} fps · audio {final['audio']}")
    OUT.log(f"  duration {final['duration']:.2f}s (timeline {timeline['duration']:.2f}s)")
    OUT.log(f"  loudness {final['lufs']:.1f} LUFS / {final['tp']:.1f} dBTP")
    if (final["width"], final["height"]) != (b.w, b.h) or abs(final["fps"] - FPS) > 0.01:
        raise Fail(f"The master is {final['width']}x{final['height']} at {final['fps']} fps, not {b.w}x{b.h} at {FPS}")
    if abs(final["duration"] - timeline["duration"]) >= 0.1:
        raise Fail(f"The master runs {final['duration']:.2f}s but the timeline is {timeline['duration']:.2f}s")
    b.state["measured"]["final"] = final

    scratch = b.work / "verify"
    scratch.mkdir(parents=True, exist_ok=True)
    for old in scratch.glob("beat*.png"):
        old.unlink()
    clips = timeline["clips"]
    for idx, c in enumerate(clips, 1):
        OUT.progress(0.4 + 0.6 * (idx - 1) / len(clips), f"Keyframe {idx} of {len(clips)}")
        # Show the clip's overlay card when it has one, else its middle.
        card = next((o for o in timeline["overlays"] if c["start"] <= o["start"] < c["start"] + c["dur"]), None)
        t = min(card["start"] + 1.0, c["start"] + c["dur"] - 0.1) if card else c["start"] + c["dur"] * 0.5
        run([tool("ffmpeg"), "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", b.final / "final.mp4", "-frames:v", "1",
             scratch / f"beat{idx}.png"])


# ----------------------------------------------------------------------------- main
def plan(b: Build, wanted: list[str]) -> dict:
    stages = []
    for st in STAGES:
        rec = b.state["stages"].get(st) or {}
        cached = b.problem is None and b.cached(st)
        stages.append(dict(id=st, state="cached" if cached else "stale", built_at=rec.get("at"),
                           seconds=rec.get("seconds"), wanted=st in wanted))
    return dict(engine=ENGINE, project=b.key, problem=b.problem, stages=stages,
                voice=b.voice_status() if b.problem is None else dict(state="off", reason=None),
                template=b.template().name if b.template().parent == ENGINE_DIR else "project",
                measured=b.state.get("measured", {}))


def adopt(b: Build) -> None:
    """Trust what is on disk: record the current inputs as what each stage's files were built from."""
    if b.problem:
        raise Fail(b.problem)
    missing = [st for st in STAGES + ["voice"] if not all(o.exists() for o in b.outputs(st))]
    if missing:
        raise Fail(f"Nothing to adopt for: {', '.join(missing)} (build those stages instead)")
    index_path = b.work / "words" / "index.json"
    index = read_json(index_path, {}) or {}
    for c in b.clips:
        if not (b.work / "words" / f"{c['id']}.json").exists():
            raise Fail(f"Nothing to adopt: no transcript for {c['id']}")
        index[c["id"]] = transcript_key(b, c)
    index["__indexed__"] = True
    write_json(index_path, index)
    if b.sts["enabled"] and b.converted().exists() and not (b.work / "voice_elevenlabs.json").exists():
        write_json(b.work / "voice_elevenlabs.json",
                   dict(legacy=True, source_sha256=b.sha(b.work / "voice_clean.wav"), voice_id=b.sts["voice_id"],
                        created_at=now_iso()))
    b.state["measured"]["final"] = measure_final(b)
    for st in ["words", "cuts", "timeline", "overlay", "voice", "audio", "video", "proxy", "verify"]:
        b.stamp(st)
    OUT.log(f"Adopted {b.key}: {len(STAGES)} stages recorded as built from the current project.json")


def main(argv: list[str]) -> int:
    flags = {a for a in argv if a.startswith("--")}
    args = list(argv)
    project_dir = Path.cwd()
    export_dir = None
    positional: list[str] = []
    i = 0
    while i < len(args):
        a = args[i]
        if a in ("--project", "--engine", "--export-dir"):
            if i + 1 >= len(args):
                print(f"{a} needs a value", file=sys.stderr)
                return 2
            if a == "--project":
                project_dir = Path(args[i + 1])
            elif a == "--export-dir":
                export_dir = Path(args[i + 1])
            elif args[i + 1] != ENGINE:
                print(f"This is montage engine {ENGINE}; the project pins engine {args[i + 1]}", file=sys.stderr)
                return 2
            i += 2
            continue
        if not a.startswith("--"):
            positional.append(a)
        i += 1
    known = {"--export-dir", "--project", "--engine", "--events", "--plan", "--fresh", "--offline", "--voice-only", "--adopt", "--help"}
    if "--help" in flags or flags - known or [s for s in positional if s not in STAGES]:
        print(__doc__.strip(), file=sys.stderr if "--help" not in flags else sys.stdout)
        return 0 if "--help" in flags else 2

    wanted = positional or STAGES
    events = "--events" in flags
    try:
        b = Build(project_dir.resolve() if not project_dir.is_symlink() else project_dir.absolute(), export_dir)
        if "--plan" in flags:
            print(json.dumps(plan(b, wanted), ensure_ascii=False))
            b.save_hashes()
            return 0
        OUT.open(b.work, events)
        if "--adopt" in flags:
            adopt(b)
            return 0
        if b.problem:
            raise Fail(b.problem)
    except Fail as err:
        if events:
            print(json.dumps(dict(stage="build", state="failed", progress=0, message=redact(str(err)))), flush=True)
        else:
            print(f"montage: {redact(str(err))}", file=sys.stderr)
        return 1

    fresh = "--fresh" in flags
    ran, skipped = [], []
    current = None
    try:
        for st in STAGES:
            if st not in wanted:
                continue
            current = st
            if not fresh and b.cached(st) and not (st == "audio" and "--voice-only" in flags):
                skipped.append(st)
                OUT.emit(st, "cached", 1.0)
                continue
            OUT.stage = st
            OUT.emit(st, "running", 0.0)
            started = time.time()
            if st == "words":
                stage_words(b, fresh)
            elif st == "cuts":
                stage_cuts(b)
            elif st == "timeline":
                stage_timeline(b)
            elif st == "overlay":
                stage_overlay(b)
            elif st == "audio":
                stage_audio(b, "--offline" in flags, "--voice-only" in flags)
            elif st == "video":
                stage_video(b)
            elif st == "proxy":
                stage_proxy(b)
            elif st == "verify":
                stage_verify(b)
            OUT.stage = None
            if not (st == "audio" and "--voice-only" in flags):
                b.stamp(st, time.time() - started)
            ran.append(st)
            OUT.emit(st, "done", 1.0, f"{time.time() - started:.1f}s")
    except Fail as err:
        b.save()
        OUT.emit(current or "build", "failed", 0.0, str(err))
        if not events:
            print(f"montage: {redact(str(err))}", file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as err:
        b.save()
        OUT.emit(current or "build", "failed", 0.0, f"{type(err).__name__}: {err}")
        if not events:
            print(f"montage: {type(err).__name__}: {redact(str(err))}", file=sys.stderr)
        return 1

    b.save()
    timeline = read_json(b.work / "timeline.json") or {}
    result = dict(ran=ran, cached=skipped, duration=timeline.get("duration"),
                  captions=len(timeline.get("captions", [])), measured=b.state.get("measured", {}))
    OUT.emit("build", "done", 1.0, f"{len(ran)} built, {len(skipped)} cached", result=result)
    return 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    sys.exit(main(sys.argv[1:]))

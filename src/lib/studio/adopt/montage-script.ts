/**
 * Reads the edit decisions a hand-written `edit/build_montage.py` keeps in Python constants:
 * the `CLIPS` list, `OVERLAYS`, `EMPHASIS`, the loudness targets, the caption chunk limits
 * and the ElevenLabs settings.
 *
 * The script is never imported or executed. A small Python helper parses it with `ast` and
 * evaluates only literals (`dict(...)` calls, lists, tuples, numbers, strings, simple
 * arithmetic), so adopting a project cannot run project code.
 */
import { existsSync } from "node:fs";

export interface MontageClip {
  id: string;
  file: string;
  beat: string | null;
  /** Canonical on-screen caption text for the clip. */
  script: string;
}

/** An overlay anchor exactly as the script wrote it: `("word_start", "c2", "Look", 0, -0.15)`. */
export type RawAnchor = Array<string | number>;

export interface RawOverlay {
  kind: string;
  start: RawAnchor;
  end: RawAnchor;
  marks?: Record<string, RawAnchor>;
}

export interface MontageScript {
  clips: MontageClip[];
  overlays: RawOverlay[];
  emphasis: string[];
  voice_lufs: number | null;
  bgm_lufs: number | null;
  final_lufs: number | null;
  final_tp: number | null;
  max_words: number | null;
  max_chars: number | null;
  sts: {
    voice_id: string | null;
    model: string | null;
    stability: number | null;
    similarity: number | null;
    style: number | null;
  } | null;
  /** File name of the music bed the script mixes. */
  bgm_file: string | null;
  /** True when the mix sidechains the bed under the voice. */
  duck: boolean;
}

const HELPER = String.raw`
import ast, json, re, sys

src = open(sys.argv[1], encoding="utf-8").read()
tree = ast.parse(src)
consts = {}

def lit(node):
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, (ast.List, ast.Tuple)):
        return [lit(e) for e in node.elts]
    if isinstance(node, ast.Set):
        return sorted(str(lit(e)) for e in node.elts)
    if isinstance(node, ast.Dict):
        return {str(lit(k)): lit(v) for k, v in zip(node.keys, node.values)}
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "dict" and not node.args:
        return {k.arg: lit(k.value) for k in node.keywords if k.arg}
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        v = lit(node.operand)
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
        a, b = lit(node.left), lit(node.right)
        if not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (a, b)):
            raise ValueError("non-numeric arithmetic")
        if isinstance(node.op, ast.Add): return a + b
        if isinstance(node.op, ast.Sub): return a - b
        if isinstance(node.op, ast.Mult): return a * b
        return a / b
    if isinstance(node, ast.Name) and node.id in consts:
        return consts[node.id]
    raise ValueError("not a literal")

functions = {}
for node in tree.body:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        try:
            consts[node.targets[0].id] = lit(node.value)
        except Exception:
            pass
    elif isinstance(node, ast.FunctionDef):
        args = node.args.args
        defaults = {}
        for arg, default in zip(args[len(args) - len(node.args.defaults):], node.args.defaults):
            try:
                defaults[arg.arg] = lit(default)
            except Exception:
                pass
        dicts, strings = [], []
        for sub in ast.walk(node):
            if isinstance(sub, ast.Dict):
                try:
                    dicts.append(lit(sub))
                except Exception:
                    pass
            elif isinstance(sub, ast.Constant) and isinstance(sub.value, str):
                strings.append(sub.value)
        functions[node.name] = {"defaults": defaults, "dicts": dicts, "strings": strings}

all_strings = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
bgm = next((s for s in all_strings if re.fullmatch(r"bgm[\w.-]*\.(mp3|wav|m4a)", s)), None)

json.dump({"consts": consts, "functions": functions, "bgm_file": bgm, "duck": "sidechaincompress" in src}, sys.stdout)
`;

interface HelperOutput {
  consts: Record<string, unknown>;
  functions: Record<string, { defaults: Record<string, unknown>; dicts: Array<Record<string, unknown>>; strings: string[] }>;
  bgm_file: string | null;
  duck: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function toAnchor(value: unknown): RawAnchor | null {
  if (!Array.isArray(value) || typeof value[0] !== "string") return null;
  return value.filter((v): v is string | number => typeof v === "string" || typeof v === "number");
}

function shape(out: HelperOutput): MontageScript {
  const clips: MontageClip[] = [];
  for (const raw of Array.isArray(out.consts.CLIPS) ? (out.consts.CLIPS as unknown[]) : []) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    const id = text(c.id);
    const file = text(c.file);
    if (!id || !file) continue;
    clips.push({ id, file, beat: text(c.beat), script: text(c.script) ?? "" });
  }

  const overlays: RawOverlay[] = [];
  for (const raw of Array.isArray(out.consts.OVERLAYS) ? (out.consts.OVERLAYS as unknown[]) : []) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const kind = text(o.kind);
    const start = toAnchor(o.start);
    const end = toAnchor(o.end);
    if (!kind || !start || !end) continue;
    const marks: Record<string, RawAnchor> = {};
    if (o.marks && typeof o.marks === "object") {
      for (const [name, value] of Object.entries(o.marks as Record<string, unknown>)) {
        const anchor = toAnchor(value);
        if (anchor) marks[name] = anchor;
      }
    }
    overlays.push({ kind, start, end, ...(Object.keys(marks).length ? { marks } : {}) });
  }

  const chunk = out.functions.chunk_words?.defaults ?? {};
  const stsFn = out.functions.elevenlabs_sts;
  let sts: MontageScript["sts"] = null;
  if (stsFn) {
    const settings = stsFn.dicts.find((d) => "stability" in d) ?? {};
    const model = stsFn.strings.map((s) => /^model_id=(.+)$/.exec(s)?.[1]).find(Boolean) ?? null;
    sts = {
      voice_id: text(stsFn.defaults.voice_id) ?? text(out.consts.ELEVENLABS_VOICE_ID),
      model,
      stability: num(settings.stability),
      similarity: num(settings.similarity_boost),
      style: num(settings.style),
    };
  }

  return {
    clips,
    overlays,
    emphasis: Array.isArray(out.consts.EMPHASIS) ? (out.consts.EMPHASIS as unknown[]).map(String) : [],
    voice_lufs: num(out.consts.VOICE_LUFS),
    bgm_lufs: num(out.consts.BGM_LUFS),
    final_lufs: num(out.consts.FINAL_LUFS),
    final_tp: num(out.consts.FINAL_TP),
    max_words: num(chunk.max_words),
    max_chars: num(chunk.max_chars),
    sts,
    bgm_file: out.bgm_file,
    duck: out.duck,
  };
}

/**
 * Parse a montage script. Returns null when the file is missing; throws when Python is
 * unavailable or the file is not valid Python, so the caller can warn and carry on.
 */
export async function readMontageScript(scriptPath: string): Promise<MontageScript | null> {
  if (!existsSync(scriptPath)) return null;
  const python = Bun.which("python3");
  if (!python) throw new Error("python3 not found in PATH");
  const proc = Bun.spawn([python, "-I", "-c", HELPER, scriptPath], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`could not parse ${scriptPath}: ${stderr.trim().split("\n").pop() ?? `exit ${code}`}`);
  }
  return shape(JSON.parse(stdout) as HelperOutput);
}

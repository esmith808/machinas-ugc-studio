import {
  createStudioProject,
  isStudioAspectRatio,
  isStudioFormat,
  STUDIO_ASPECT_RATIOS,
  STUDIO_FORMATS,
  type StudioAspectRatio,
  type StudioFormat,
} from "../../lib/studio-project.ts";

function formatHelp(): string {
  return [
    "os studio new — Scaffold a new AI video project",
    "",
    "Usage:",
    "  os studio new <slug> --format <ugc-ads|fiction-showcase> [options]",
    "",
    "Options:",
    `  --format <format>      Required: ${STUDIO_FORMATS.join(" | ")}`,
    `  --aspect <ratio>       Aspect ratio: ${STUDIO_ASPECT_RATIOS.join(" | ")} (default: 9:16 for ugc-ads, 16:9 for fiction-showcase)`,
    "  --title <text>         Human-readable project title (default: derived from slug)",
    "  --date <YYYY-MM-DD>    Folder date prefix (default: today)",
    "  --goal <text>          Brief goal",
    "  --audience <text>      Brief target audience",
    "  --hook <text>          Brief opening hook",
    "  --duration <seconds>   Target duration in seconds",
    "  --json                 Output structured JSON",
    "  -h, --help             Show this help message",
  ].join("\n");
}

export async function run(args: string[]): Promise<number> {
  let slug: string | null = null;
  let format: StudioFormat | null = null;
  let aspectRatio: StudioAspectRatio | undefined;
  let title: string | undefined;
  let date: string | undefined;
  let goal: string | undefined;
  let audience: string | undefined;
  let hook: string | undefined;
  let durationTargetS: number | undefined;
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") {
      console.log(formatHelp());
      return 0;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--format") {
      const val = args[++i];
      if (!val || !isStudioFormat(val)) {
        console.error(`--format must be one of: ${STUDIO_FORMATS.join(", ")}`);
        return 1;
      }
      format = val;
      continue;
    }
    if (arg === "--aspect") {
      const val = args[++i];
      if (!val || !isStudioAspectRatio(val)) {
        console.error(`--aspect must be one of: ${STUDIO_ASPECT_RATIOS.join(", ")}`);
        return 1;
      }
      aspectRatio = val;
      continue;
    }
    if (arg === "--title") {
      const val = args[++i];
      if (!val) {
        console.error("--title requires a value");
        return 1;
      }
      title = val;
      continue;
    }
    if (arg === "--date") {
      const val = args[++i];
      if (!val) {
        console.error("--date requires a YYYY-MM-DD value");
        return 1;
      }
      date = val;
      continue;
    }
    if (arg === "--goal") {
      const val = args[++i];
      if (val === undefined) {
        console.error("--goal requires a value");
        return 1;
      }
      goal = val;
      continue;
    }
    if (arg === "--audience") {
      const val = args[++i];
      if (val === undefined) {
        console.error("--audience requires a value");
        return 1;
      }
      audience = val;
      continue;
    }
    if (arg === "--hook") {
      const val = args[++i];
      if (val === undefined) {
        console.error("--hook requires a value");
        return 1;
      }
      hook = val;
      continue;
    }
    if (arg === "--duration") {
      const val = args[++i];
      const parsed = Number(val);
      if (!val || !Number.isFinite(parsed) || parsed <= 0) {
        console.error("--duration requires a positive number of seconds");
        return 1;
      }
      durationTargetS = parsed;
      continue;
    }
    if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}`);
      return 1;
    }
    if (slug !== null) {
      console.error(`Unexpected extra argument: ${arg}`);
      return 1;
    }
    slug = arg;
  }

  if (!slug || !format) {
    console.error(
      "Usage: os studio new <slug> --format <ugc-ads|fiction-showcase> [--aspect 9:16|16:9] [--title \"...\"] [--json]",
    );
    return 1;
  }

  try {
    const created = createStudioProject({
      slug,
      format,
      aspectRatio,
      title,
      date,
      brief: {
        ...(goal !== undefined ? { goal } : {}),
        ...(audience !== undefined ? { audience } : {}),
        ...(hook !== undefined ? { hook } : {}),
        ...(durationTargetS !== undefined ? { duration_target_s: durationTargetS } : {}),
      },
    });

    if (json) {
      console.log(JSON.stringify(created, null, 2));
    } else {
      console.log(
        `Created AI video project "${created.project.title}" (${created.project.dirName})`,
      );
      console.log(`  Path:   ${created.projectDir}`);
      console.log(`  Format: ${created.project.format} (${created.project.aspect_ratio})`);
      console.log(`  Phase:  ${created.phase}`);
    }
    return 0;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

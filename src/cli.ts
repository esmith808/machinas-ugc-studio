import { loadEnv } from "./lib/env.ts";
import { run as runNew } from "./tools/studio/new.ts";
import { run as runUi } from "./tools/studio/ui.ts";

loadEnv();

const [cmd, ...rest] = process.argv.slice(2);

if (!cmd || cmd === "ui" || cmd === "start") {
  process.exit(await runUi(cmd ? rest : []));
}

if (cmd === "new") {
  process.exit(await runNew(rest));
}

if (cmd === "-h" || cmd === "--help" || cmd === "help") {
  console.log(
    [
      "AI UGC Studio — Local Production Pipeline",
      "",
      "Commands:",
      "  bun run start [-- --port 7777 --open]   Launch the local Studio UI + API server",
      "  bun run new <slug> --format ugc-ads     Scaffold a new 9:16 UGC project",
      "  bun run build                           Build the React frontend into apps/studio/dist",
      "  bun run setup                           Install frontend dependencies and build UI",
    ].join("\n"),
  );
  process.exit(0);
}

console.error(`Unknown command: ${cmd}. Run with --help for usage.`);
process.exit(1);

// Start Kie's official stdio server with the same Kie key as this Studio.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const cli = join(homedir(), ".kie", "kie-cli.mjs");
if (!existsSync(cli)) {
  console.error("Install the official Kie CLI at ~/.kie/kie-cli.mjs as described in the Studio README.");
  process.exit(1);
}

const envFile = new URL("../.env", import.meta.url);
if (!process.env.KIE_API_KEY && existsSync(envFile)) {
  const key = parseEnv(readFileSync(envFile, "utf8")).KIE_API_KEY;
  if (key) process.env.KIE_API_KEY = key;
}

const { startMcpStdioServer } = await import(pathToFileURL(cli).href);
await startMcpStdioServer();

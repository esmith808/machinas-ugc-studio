<div align="center">

# Machina's UGC Studio

**Local AI UGC production with GetHookd research and Kie.ai generation.**
Scrape winning ads, tear down what converts, generate original hyper-realistic creators, write direct-response scripts, lock `@audio` clip consistency, and cut organic 9:16 ads — all local-first on your machine.

<p>
  <a href="https://guides.weeklyaiops.com/ai-ugc/"><img src="https://img.shields.io/badge/Companion_Guide-guides.weeklyaiops.com-F93332?style=for-the-badge" alt="Companion Guide" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-444444?style=for-the-badge" alt="MIT License" /></a>
</p>

<br />

<img src="docs/visuals/ugc-pipeline-light.png" alt="Machina's UGC Studio — 6-Stage AI UGC Production Pipeline" width="100%" />

</div>

---

## What's Inside This Repo

Everything from the full walkthrough merged into **one repository**:

1. **The Visual Studio Dashboard** (`apps/studio` + `src/`) — Local-first React 19 + Bun + SQLite + FFmpeg app (`http://127.0.0.1:7777`) covering all 6 production stages: **Research → Script → Images → Clips → Audio → Montage**.
2. **Upstream production skills** (`skills/`) — Drop straight into **Google Antigravity**, **Claude Code**, **Codex**, or any agent that reads `SKILL.md`:
   - [`skills/ugc-teardown`](skills/ugc-teardown/SKILL.md) — Native vision + audio ad teardown cards
   - [`skills/ugc-ref-prompt`](skills/ugc-ref-prompt/SKILL.md) — Reference pins → original hyper-realistic text-only prompts
   - [`skills/ugc-scriptwriter`](skills/ugc-scriptwriter/SKILL.md) — Direct-response UGC hooks, story spines, proof rules & testing matrices
   - [`skills/ugc-montage`](skills/ugc-montage/SKILL.md) — Competitor pacing analysis, dead-air trimming, `-14 LUFS` mastering & native captions

The backend reads provider keys locally. Project media and the database stay on disk. Generation, analysis and research send the selected inputs to their configured providers.

---

## Run the fork

From the folder containing `compose.yaml`, run:

```sh
# First run on a new machine
test -f .env || (umask 077 && cp .env.example .env)
docker compose up --build -d
```

Open [UGC Studio](http://127.0.0.1:7777), click **New project** and open **Research**. Set `KIE_API_KEY` in the local `.env` for generation, and `GETHOOKD_API_KEY` with Explore Read scope for in-app paid-ad searches. Run `docker compose up -d` after editing the file so Docker reloads the environment. To use connected GetHookd MCP results directly, choose **GetHookd** in Research and import the returned ads. Apify and ElevenLabs keys enable their optional features.

`docker compose ps` shows health. `docker compose logs --tail=60 studio` shows startup messages. Stop with `docker compose stop`, then resume with `docker compose start`. Edited projects, SQLite and reference media live in `projects/`, `data/` and `library/` on the host. Whisper downloads its model on first transcription and caches it in a Docker volume. The dashboard binds to your computer's loopback address.

For a native run, install Bun, FFmpeg/ffprobe and Python, then run `bun run setup` and `bun run start`. Using npm, the equivalents are `npx --yes --package=bun -- bun run setup` and `npx --yes --package=bun -- bun run start`. Full captioned montage also uses local Whisper, Node, Chrome/Chromium and Playwright. Use one Studio instance per data directory.

### Make several ads in one project

Keep the campaign brief and research in one project. In **Script**, name a clip for each ad or add several clips for a multi-shot ad. Pick a take for each in **Clips**. In **Montage → Selected clips**, enter the video title, check the clips in that cut, and click **Build named video**. The clips play in script order. Each cut appears under **Finished videos** with its own preview and download. Choosing an existing destination updates that cut. Local exports reuse generated footage and cost no provider credits. Use original audio for partial cuts. **All clips** renders the full project as one master.

### Kie and GetHookd in Codex

The [Studio skill](skills/ugc-studio/SKILL.md) covers GetHookd imports and the choice between a Studio generation job and a standalone Kie MCP job. The browser dashboard calls provider HTTPS APIs directly. Both routes use the same accounts.

For a fresh Codex installation with Node 22+, install Kie's official local MCP server and register the launcher from this checkout:

```sh
mkdir -p ~/.kie
curl -fsSL https://kie.ai/cli/kie-cli.mjs -o ~/.kie/kie-cli.mjs
codex mcp add kie -- "$(command -v node)" "$PWD/scripts/kie-mcp.mjs"
```

The launcher reads `KIE_API_KEY` from the environment or this checkout's `.env`. Public model specifications and pricing work before adding a key. For GetHookd, use the existing connected MCP or follow the [GetHookd setup guide](https://www.gethookd.ai/mcp/setup-guide/). To install the Studio skill on another Mac, run `mkdir -p ~/.codex/skills && ln -s "$PWD/skills/ugc-studio" ~/.codex/skills/ugc-studio` from the checkout. [Kie MCP documentation](https://kie.ai/cli)

## Inside the Studio Dashboard

### 1. Projects Home
Manage every brand campaign, track progress across all 6 pipeline stages, and preview finished 9:16 cuts in one place.

<img src="docs/screenshots/projects.jpg" alt="Machina's UGC Studio — Projects Home" width="100%" />

### 2. Research and discovery
Import paid Meta ads via GetHookd or scrape organic hashtags and profiles via Apify, browse reference videos with sound and engagement metrics, run Gemini vision teardowns, and pin winners to your moodboard dock.

<img src="docs/screenshots/research.jpg" alt="Machina's UGC Studio — Research & Outliers Feed" width="100%" />

### 3. Clips, `@Audio1` Voice Lock & Model Bake-Offs
Generate HappyWan takes through Kie.ai. With the upstream VidLab provider selected, compare takes across `VidLab 1.5`, `Vidra 3.0` (up to 30s 4K), `Seedance 2.5`, and `Kling` — with locked `@Audio1`, character, product, and environment references plus live cost quotes.

<img src="docs/screenshots/clips.jpg" alt="Machina's UGC Studio — Clips & Reference Locking" width="100%" />

---

## The 4 Open-Source Agent Skills

| Skill | What It Does | Included Scripts & References |
|---|---|---|
| [**`ugc-teardown`**](skills/ugc-teardown/SKILL.md) | Watches and listens to scraped TikTok/Reels winners via Gemini 4 Neon to extract verbatim transcripts, hook mechanics, payoff timing, pacing cadence, and visual strengths into reusable JSON + Markdown cards. | [`scripts/teardown.py`](skills/ugc-teardown/scripts/teardown.py) · [`references/schema.md`](skills/ugc-teardown/references/schema.md) |
| [**`ugc-ref-prompt`**](skills/ugc-ref-prompt/SKILL.md) | Synthesizes 1–3 inspiration pins into a dense text-only prompt (`< 2,000` chars) for `VidLab Image 1.5` — creating 100% original hyper-realistic creators, products, and rooms without copying any real person's face. | [`scripts/ref_to_prompt.py`](skills/ugc-ref-prompt/scripts/ref_to_prompt.py) · [`references/prompt-craft.md`](skills/ugc-ref-prompt/references/prompt-craft.md) |
| [**`ugc-scriptwriter`**](skills/ugc-scriptwriter/SKILL.md) | Fuses 10 hook archetypes (`/35` rubric), 8 proven story spines, adjacent proof rules, and spoken word-count calibration with your scraped niche teardowns to output 3 scripts + a `3 Hooks × 1 Body × 2 CTAs` testing matrix. | [`references/hooks.md`](skills/ugc-scriptwriter/references/hooks.md) · [`story-structures.md`](skills/ugc-scriptwriter/references/story-structures.md) · [`ctas-and-proof.md`](skills/ugc-scriptwriter/references/ctas-and-proof.md) · [`spoken-ugc-rules.md`](skills/ugc-scriptwriter/references/spoken-ugc-rules.md) |
| [**`ugc-montage`**](skills/ugc-montage/SKILL.md) | Extracts competitor cut cadence, pause lengths, and caption styling, trims awkward dead air (`<= 0.35s`), masters audio to `-14 LUFS`, ducks music, and burns clean TikTok-native captions with keyframe verification. | [`scripts/analyze_ref.py`](skills/ugc-montage/scripts/analyze_ref.py) · [`scripts/montage.py`](skills/ugc-montage/scripts/montage.py) · [`scripts/render_overlay.mjs`](skills/ugc-montage/scripts/render_overlay.mjs) · [`templates/`](skills/ugc-montage/templates) |

---

## System Architecture

<img src="docs/visuals/ugc-architecture-light.png" alt="Machina's UGC Studio — System Architecture" width="100%" />

---

## Core Stack & Tools

| Tool | Role in the Pipeline | Link |
|---|---|---|
| **Kie.ai** | Images, HappyWan clips, AI analysis and music. | [Kie API](https://docs.kie.ai/) |
| **GetHookd** | Paid Meta ad research and imports. | [API](https://www.gethookd.ai/api/) |
| **VidLab** | Unified API & prepaid balance for `VidLab 1.5`, `Vidra 3.0` (30s 4K), `VidLab Image 1.5`, `MiniMax Speech 2.8`, and `Suno V6`. | [Provider rates](https://vidlab.ai/pricing) |
| **Apify** | Cloud scrapers & MCP server for TikTok hashtags/profiles, Instagram Reels, and Pinterest boards. | [apify.com](https://apify.com) |
| **UGC Formats** | Free searchable library of winning UGC ads, hooks, formats, transcripts, and the Format Finder tool. | [ugcformats.com](https://www.ugcformats.com) |
| **Google Antigravity** | Recommended agent workspace running **Gemini 4 Neon** (native video + audio vision). Works with [Claude Code](https://claude.com/product/claude-code) and Codex too. | [antigravity.google](https://antigravity.google) |
| **Companion Guide** | Full step-by-step tutorial with every prompt, timestamp, and troubleshooting check. | [guides.weeklyaiops.com/ai-ugc](https://guides.weeklyaiops.com/ai-ugc/) |

---

## Remote Access & Hosting

Because the studio runs local SQLite + FFmpeg media processing on disk, the cleanest ways to access it remotely are:

- **Cloudflare Tunnel (fastest, keeps media local):**
  ```bash
  STUDIO_ALLOW_HOST="*.trycloudflare.com" bun run start
  cloudflared tunnel --url http://127.0.0.1:7777
  ```
- **Docker / VPS / Cloudflare Containers:** Build with the included [`Dockerfile`](Dockerfile) and mount persistent volumes for `/app/data`, `/app/projects`, and `/app/library`.
- **Static UI preview on Vercel:** Build `apps/studio` (`cd apps/studio && bun run build`) and rewrite `/api/*` to your running Studio backend.

---

## Repository Layout

```text
machinas-ugc-studio/
├── apps/studio/            # React 19 + Vite visual Studio UI
├── src/                    # Bun + SQLite + FFmpeg backend & CLI
├── skills/
│   ├── ugc-teardown/       # Gemini vision + audio ad teardowns
│   ├── ugc-ref-prompt/     # Reference pins -> text-only creator/product prompts
│   ├── ugc-scriptwriter/   # Direct-response UGC hooks, spines & testing matrices
│   └── ugc-montage/        # Competitor pacing, silence cuts & native captions
├── docs/
│   ├── screenshots/        # Studio UI screenshots
│   └── visuals/            # Light & dark pipeline + architecture diagrams
├── Dockerfile
└── .env.example
```

---

## License

MIT — built and open-sourced by [Machina](https://x.com/EXM7777).

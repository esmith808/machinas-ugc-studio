<div align="center">

# Machina's UGC Studio

**Open-source AI UGC production studio + 4 agent skills.**  
Scrape winning ads, tear down what converts, generate original hyper-realistic creators, write direct-response scripts, lock `@audio` clip consistency, and cut organic 9:16 ads — all local-first on your machine.

<p>
  <a href="https://guides.weeklyaiops.com/ai-ugc/"><img src="https://img.shields.io/badge/Companion_Guide-guides.weeklyaiops.com-F93332?style=for-the-badge" alt="Companion Guide" /></a>
  <a href="https://vidlab.ai/?ref=machina"><img src="https://img.shields.io/badge/VidLab-100_Free_Generations-111111?style=for-the-badge" alt="VidLab 100 Free Generations" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-444444?style=for-the-badge" alt="MIT License" /></a>
</p>

<br />

<img src="docs/visuals/ugc-pipeline-light.png" alt="Machina's UGC Studio — 6-Stage AI UGC Production Pipeline" width="100%" />

</div>

---

## What's Inside This Repo

Everything from the full walkthrough merged into **one repository**:

1. **The Visual Studio Dashboard** (`apps/studio` + `src/`) — Local-first React 19 + Bun + SQLite + FFmpeg app (`http://127.0.0.1:7777`) covering all 6 production stages: **Research → Script → Images → Clips → Audio → Montage**.
2. **4 Open-Source Agent Skills** (`skills/`) — Drop straight into **Google Antigravity**, **Claude Code**, **Codex**, or any agent that reads `SKILL.md`:
   - [`skills/ugc-teardown`](skills/ugc-teardown/SKILL.md) — Native vision + audio ad teardown cards
   - [`skills/ugc-ref-prompt`](skills/ugc-ref-prompt/SKILL.md) — Reference pins → original hyper-realistic text-only prompts
   - [`skills/ugc-scriptwriter`](skills/ugc-scriptwriter/SKILL.md) — Direct-response UGC hooks, story spines, proof rules & testing matrices
   - [`skills/ugc-montage`](skills/ugc-montage/SKILL.md) — Competitor pacing analysis, dead-air trimming, `-14 LUFS` mastering & native captions

Your API keys stay in your own local `.env`. Zero cloud lock-in.

---

## Quick Start

### Option 1 — One-Prompt Agent Setup (Recommended)

Paste this directly into **Google Antigravity (Gemini 4 Neon)**, **Claude Code**, or **Codex**:

```text
Clone https://github.com/machina-exm/machinas-ugc-studio into ./machinas-ugc-studio, install the 4 skills from ./skills/, verify Bun, Python 3, and ffmpeg are installed, copy .env.example to .env, walk me through adding my VIDLAB_API_KEY and APIFY_TOKEN safely (never print secrets in chat), run `bun run setup`, and launch the Studio UI with `bun run dev`.
```

### Option 2 — Install All 4 Skills via CLI

```bash
npx skills@latest add machina-exm/machinas-ugc-studio
```

And install the official VidLab skill:

```bash
npx skills add https://vidlab.ai -g -y
```

### Option 3 — Manual Studio Setup

**Prerequisites:** [Bun](https://bun.sh) `1.2+` · `ffmpeg` & `ffprobe` (`brew install ffmpeg`) · Python `3.9+` *(optional: `mlx_whisper` or `whisper` for word-level caption sync)*

```bash
git clone https://github.com/machina-exm/machinas-ugc-studio.git
cd machinas-ugc-studio
cp .env.example .env
# Add VIDLAB_API_KEY and APIFY_TOKEN to .env
bun run setup
bun run dev
```

Open **http://127.0.0.1:7777**, click **+ New project**, and start scraping inspiration.

---

## Inside the Studio Dashboard

### 1. Projects Home
Manage every brand campaign, track progress across all 6 pipeline stages, and preview finished 9:16 cuts in one place.

<img src="docs/screenshots/projects.jpg" alt="Machina's UGC Studio — Projects Home" width="100%" />

### 2. Research & Outlier Discovery (TikTok, Instagram, Pinterest)
Scrape live niche hashtags and profiles via Apify, browse reference videos with sound and engagement metrics, run Gemini vision teardowns, and pin winners to your moodboard dock.

<img src="docs/screenshots/research.jpg" alt="Machina's UGC Studio — Research & Outliers Feed" width="100%" />

### 3. Clips, `@Audio1` Voice Lock & Model Bake-Offs
Generate and compare video takes across `VidLab 1.5`, `Vidra 3.0` (up to 30s 4K), `Seedance 2.5`, and `Kling` — with locked `@Audio1`, character, product, and environment references plus live cost quotes.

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
| **VidLab** | Unified API & prepaid balance for `VidLab 1.5`, `Vidra 3.0` (30s 4K), `VidLab Image 1.5`, `MiniMax Speech 2.8`, and `Suno V6`. | [Try VidLab (100 free AI UGC generations)](https://vidlab.ai/?ref=machina) |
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

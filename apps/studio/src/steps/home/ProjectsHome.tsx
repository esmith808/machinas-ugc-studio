/** Projects home: one card per project, its cut as the poster and its six steps as pills. */
import { useState, type FormEvent } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Command, Empty, PageHead } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { api, describeError } from "../../lib/api.ts";
import { navigate } from "../../lib/router.ts";
import "../../styles/steps/home.css";
import { ProjectCard } from "./ProjectCard.tsx";

export default function ProjectsHome() {
  const { projects, projectsDir } = useStudio();
  const list = projects ?? [];
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const title = name.trim();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) {
      setErr("Enter a short project name (e.g. matcha-launch).");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const created = await api.createProject({ slug, title, format: "ugc-ads", aspect_ratio: "9:16" });
      setName("");
      setCreating(false);
      navigate(`/p/${encodeURIComponent(created.summary.key)}/research`);
    } catch (error) {
      setErr(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead icon="home" title="Projects" lead={projectsDir ?? "projects"} leadClass="mono">
        {list.length ? (
          <span className="chip num">
            <Icon name="film" />
            {list.length} {list.length === 1 ? "project" : "projects"}
          </span>
        ) : null}
        <button type="button" className="btn is-primary" onClick={() => setCreating((v) => !v)}>
          {creating ? "Cancel" : "+ New project"}
        </button>
      </PageHead>

      {creating ? (
        <form
          onSubmit={onCreate}
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            padding: 16,
            marginBottom: 20,
            border: "1px solid var(--border)",
            borderRadius: 12,
            background: "var(--surface)",
          }}
        >
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g. matcha-launch)"
            autoFocus
            disabled={busy}
            style={{
              flex: "1 1 240px",
              height: 36,
              padding: "0 12px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--canvas)",
              color: "var(--text)",
              font: "inherit",
            }}
          />
          <button type="submit" className="btn is-primary" disabled={busy}>
            {busy ? "Creating…" : "Create 9:16 UGC project"}
          </button>
          {err ? <span style={{ color: "var(--accent)", fontSize: 13, width: "100%" }}>{err}</span> : null}
        </form>
      ) : null}

      {list.length === 0 ? (
        <Empty icon="film" title="No projects yet">
          <p>Click <b>+ New project</b> above, or scaffold one from the terminal:</p>
          <Command cmd="bun run new matcha-launch --format ugc-ads" />
        </Empty>
      ) : (
        <div className="pcards">
          {list.map((p) => (
            <ProjectCard key={p.key} p={p} />
          ))}
        </div>
      )}
    </>
  );
}

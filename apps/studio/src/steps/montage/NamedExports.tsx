import { useCallback, useEffect, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Lightbox } from "../../components/Lightbox.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { api, describeError } from "../../lib/api.ts";
import type { PlayableExport, ProjectDetail, ProjectExports } from "../../lib/contract.ts";
import { bytes } from "../../lib/format.ts";
import { useActiveJobs } from "../../lib/store.ts";

const EXPORT_JOBS = ["montage.export"];
const newId = () => "cut-" + crypto.randomUUID();

export function useProjectExports(key: string, version: string) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; data?: ProjectExports; error?: string }>({ key });
  const active = useActiveJobs(key, EXPORT_JOBS).length;
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    let current = true;
    void api.projectExports(key).then(
      data => { if (current) setState({ key, data }); },
      error => { if (current) setState({ key, error: describeError(error) }); },
    );
    return () => { current = false; };
  }, [key, version, active, revision]);
  return { exports: state.key === key ? state.data?.exports ?? [] : [], unavailable: state.key === key ? state.data?.unavailable ?? 0 : 0,
    error: state.key === key ? state.error : undefined, refresh };
}

export function ExportGallery({ state }: { state: ReturnType<typeof useProjectExports> }) {
  const [selectedId, select] = useState<string | null>(null);
  const selected = state.exports.find(item => item.id === selectedId);
  if (!state.exports.length && !state.unavailable && !state.error) return null;
  return <section className="named-exports box" aria-labelledby="exports-gallery-title">
    <h2 id="exports-gallery-title">Finished videos</h2>
    {state.error && <p role="alert">{state.error}</p>}
    {state.unavailable > 0 && <p role="status">{state.unavailable} {state.unavailable === 1 ? "entry has" : "entries have"} a missing or unavailable MP4 in final/exports.json.</p>}
    <ul className="export-list">{state.exports.map(item => <li key={item.id}>
      <div><strong>{item.title}</strong><small>{[item.sequence_ids.join(" · "), bytes(item.size)].filter(Boolean).join(" · ")}</small></div>
      <button type="button" className="btn-ghost" onClick={() => select(item.id)} aria-label={"Preview " + item.title}><Icon name="play" />Preview</button>
      <a className="btn-plain" href={item.url} download={item.title.replace(/[/\\:*?"<>|]/g, "-") + ".mp4"} aria-label={"Download " + item.title}><Icon name="download" />Download</a>
    </li>)}</ul>
    <Lightbox open={Boolean(selected)} title={selected?.title ?? "Video preview"} onClose={() => select(null)}>
      {selected && <video key={selected.url} className="export-player" src={selected.url} controls playsInline preload="metadata" aria-label={selected.title} />}
    </Lightbox>
  </section>;
}

export function SaveMaster({ projectKey, onSaved }: { projectKey: string; onSaved: () => void }) {
  const [title, setTitle] = useState("");
  const [id, setId] = useState(newId);
  const [saving, setSaving] = useState(false);
  const { notify } = useStudio();
  const save = async () => {
    setSaving(true);
    try {
      await api.saveCurrentExport(projectKey, id, title.trim());
      setTitle(""); setId(newId()); onSaved(); notify("Saved a copy to Finished videos", "ok");
    } catch (err) { notify(describeError(err)); }
    finally { setSaving(false); }
  };
  return <form className="named-export-form" onSubmit={e => { e.preventDefault(); void save(); }}>
    <label>Save a copy of this master<input value={title} maxLength={160} placeholder="Video title" onChange={e => setTitle(e.target.value)} /></label>
    <button type="submit" className="btn-plain" disabled={!title.trim() || saving}>{saving ? "Saving…" : "Save named copy"}</button>
  </form>;
}

export function SelectedClipsBuild({ d, entries, onSaved }: { d: ProjectDetail; entries: PlayableExport[]; onSaved: () => void }) {
  const [id, setId] = useState(newId);
  const [title, setTitle] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const sequences = d.project.sequences;
  const inputIds = sequences.filter(seq => selected.includes(seq.id)).map(seq => seq.id);
  const valid = title.trim() && inputIds.length > 0 && inputIds.every(key => sequences.find(s => s.id === key)?.takes.some(t => t.picked && t.file));
  const specs = valid ? [{ kind: "montage.export", project: d.summary.key, input: { id, title: title.trim(), sequence_ids: inputIds } }] : [];
  const choose = (value: string) => {
    const entry = entries.find(e => e.id === value);
    setEditing(Boolean(entry)); setId(entry?.id ?? newId()); setTitle(entry?.title ?? ""); setSelected(entry?.sequence_ids ?? []);
  };
  return <div className="named-export-form">
    {entries.length > 0 && <label>Destination<select value={editing ? id : ""} onChange={e => choose(e.target.value)}>
      <option value="">New finished video</option>{entries.map(e => <option value={e.id} key={e.id}>Update {e.title}</option>)}
    </select></label>}
    <label>Video title<input maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <fieldset><legend>Clips in project order</legend>
      {sequences.map(seq => {
        const ready = seq.takes.some(t => t.picked && t.file);
        return <label key={seq.id}><input type="checkbox" checked={selected.includes(seq.id)} disabled={!ready && !selected.includes(seq.id)}
          onChange={e => setSelected(prev => e.target.checked ? [...prev, seq.id] : prev.filter(key => key !== seq.id))} />
          {seq.title || seq.id}{ready ? "" : " · choose a take first"}</label>;
      })}
      {!sequences.length && <p>Add clips to the project first.</p>}
    </fieldset>
    <PriceButton specs={specs} disabled={!valid} label={editing ? "Rebuild named video" : "Build named video"} icon="clapper" onDone={jobs => {
      if (jobs.some(j => j.state === "succeeded")) { onSaved(); choose(""); }
    }} />
  </div>;
}

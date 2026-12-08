/**
 * Build and export. The build is eight stages, each cached, stale, running or failed; one
 * button brings the stale ones up to date. Export is the finished master: what was measured,
 * where it is, and Reveal in Finder.
 */
import { useMemo, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Command, CopyButton, Fold, Segmented } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import type { MontageState, PlayableExport, ProjectDetail } from "../../lib/contract.ts";
import { bytes, secs, stamp } from "../../lib/format.ts";
import { levelVerdict, masterLine, STAGE_HINTS, STAGE_NAMES, stagePills, type PillState } from "../../lib/montage.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import { jobsStore, useStore } from "../../lib/store.ts";

import { SaveMaster, SelectedClipsBuild } from "./NamedExports.tsx";

const PILL_TEXT: Record<PillState, string> = { cached: "Cached", stale: "Stale", running: "Running", failed: "Failed" };

export function BuildPanel({ d, montage, entries, onSaved }: { d: ProjectDetail; montage: MontageState | null; entries: PlayableExport[]; onSaved: () => void }) {
  const [scope, setScope] = useState<"all" | "selection">("all");
  const { project, summary } = d;
  const jobs = useStore(jobsStore);
  // The newest build of this project, running or finished: it says which stage is live or failed.
  const job = useMemo(() => jobs.find((j) => j.kind === "montage.build" && j.project_key === summary.key) ?? null, [jobs, summary.key]);
  const pills = stagePills(montage?.stages ?? [], job);
  const stale = montage ? montage.stages.filter((s) => s.state === "stale").length : 0;
  const waitsForVoice = project.voice.sts.enabled && montage !== null && montage.voice.state !== "fresh";
  const blocked = montage?.problem ?? (waitsForVoice ? (montage?.voice.reason ?? "The voice has not been converted yet") : null);
  const audioHref = hrefFor({ key: summary.key, step: waitsForVoice && !montage?.problem ? "audio" : "clips" });
  const failed = job?.state === "failed" ? job.error : null;

  return (
    <section className="build" aria-label="Build">
      <Segmented label="Build scope" value={scope} options={[{ value: "all", label: "All clips" }, { value: "selection", label: "Selected clips" }]} onChange={setScope} />
      {scope === "selection" ? <SelectedClipsBuild d={d} entries={entries} onSaved={onSaved} /> : <>
      <ol className="stages">
        {pills.map((pill) => (
          <li key={pill.id} className={`stage-pill is-${pill.state}`} title={`${STAGE_HINTS[pill.id]}${pill.seconds !== null ? ` · took ${secs(pill.seconds)} last time` : ""}`}>
            <span className="stage-dot" aria-hidden="true" />
            <span className="stage-name">{STAGE_NAMES[pill.id]}</span>
            <span className="stage-state">{pill.state === "running" && pill.message ? pill.message : PILL_TEXT[pill.state]}</span>
          </li>
        ))}
      </ol>

      {blocked ? (
        <div className="notice is-quiet">
          <p>
            <Icon name="clock" /> {blocked}.
          </p>
          <a className="btn-ghost" href={audioHref} onClick={linkClick(audioHref)}>
            {waitsForVoice && !montage?.problem ? "Open Voice & Music" : "Open Clips"}
          </a>
        </div>
      ) : null}
      {failed && !blocked ? (
        <p className="build-failed" role="status">
          The last build stopped: {failed}
        </p>
      ) : null}

      <div className="build-go">
        <PriceButton
          accent={stale > 0 && !blocked}
          icon="wand"
          label={!montage ? "Build" : stale ? `Build ${stale} ${stale === 1 ? "stage" : "stages"}` : "Up to date"}
          disabled={!montage || blocked !== null || stale === 0}
          title={blocked ?? (stale === 0 ? "Nothing the cut is made of changed since the last build" : "Runs only the stale stages, on this machine")}
          specs={montage && !blocked && stale > 0 ? [{ kind: "montage.build", project: summary.key, input: {} }] : []}
        />
        <span className="build-note">Only stale stages run. Cached ones are kept.</span>
      </div>

      {montage?.log ? (
        <Fold summary="Build log" className="fold-inline">
          <pre className="build-log">{montage.log}</pre>
        </Fold>
      ) : null}
      </>}
    </section>
  );
}

export function ExportPanel({ d, montage, onSaved }: { d: ProjectDetail; montage: MontageState | null; onSaved: () => void }) {
  const { file, reveal } = useStudio();
  const { project, summary } = d;
  const fin = project.final;
  const masterFile = fin.upscaled_file ?? fin.raw_file;
  const master = file(masterFile);
  const measured = montage?.measured.final ?? null;
  const verdict = measured ? levelVerdict(measured, project.edit) : null;
  const stale = summary.steps.montage.state === "stale";

  if (!masterFile) return <p className="empty">Nothing to export yet. The master appears here after the first full build.</p>;

  return (
    <div className="export">
      <div className="card-pills">
        {fin.approved ? (
          <span className="badge is-ok">
            <Icon name="check" />
            Approved
          </span>
        ) : (
          <span className="badge">Not approved</span>
        )}
        {stale ? (
          <span className="badge is-wait" title="The clips, trims, voice, music or captions changed after this cut was built">
            <Icon name="clock" />
            Out of date
          </span>
        ) : (
          <span className="badge">Up to date</span>
        )}
        {verdict ? (
          <span className={`badge${verdict.lufs && verdict.tp ? " is-ok" : " is-wait"}`} title="Measured loudness and true peak against the project's targets">
            <Icon name={verdict.lufs && verdict.tp ? "check" : "clock"} />
            {verdict.lufs && verdict.tp ? "On level" : "Off level"}
          </span>
        ) : null}
      </div>

      {measured ? <p className="export-line num">{masterLine(measured)}</p> : null}

      <dl className="kv">
        <div>
          <dt>Length</dt>
          <dd className="num">{secs(fin.duration_s, 2)}</dd>
        </div>
        <div>
          <dt>Built</dt>
          <dd>{stamp(fin.assembled_at)}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd className="num">{bytes(master?.size)}</dd>
        </div>
        <div>
          <dt>File</dt>
          <dd className="mono" title={master?.abs}>
            {masterFile}
          </dd>
        </div>
      </dl>

      {stale ? <p className="cap-note">Something this cut is made of changed after it was built. Build again before posting.</p> : null}

      <div className="row-tools">
        <button type="button" className="btn-plain" disabled={!master?.exists} onClick={() => void reveal(masterFile)}>
          <Icon name="folder" />
          Reveal in Finder
        </button>
        <CopyButton text={master?.abs} label="Copy path" icon="file" />
        {master?.url ? (
          <a className="btn-ghost" href={master.url} target="_blank" rel="noopener" title={master.abs}>
            <Icon name="film" />
            Open file
          </a>
        ) : null}
      </div>

      {master?.url && <SaveMaster projectKey={summary.key} onSaved={onSaved} />}

      {!fin.approved ? (
        <div className="final-approve">
          <p>Approve it from the terminal once it is ready to post:</p>
          <Command cmd={`os studio approve ${project.slug} --final`} />
        </div>
      ) : null}
    </div>
  );
}

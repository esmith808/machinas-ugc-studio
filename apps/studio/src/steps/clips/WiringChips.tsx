/**
 * What a clip is generated from, as chips: `@Image1`, `@Image2` (locked heroes) and `@Audio1`
 * (the voice). Click an image chip to swap it for another locked image; nobody types a path.
 * The server turns the same chips into upload links (`src/lib/studio/handles.ts`).
 */
import { useEffect, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { Asset, Project, Sequence } from "../../lib/contract.ts";
import { KIND_LABEL } from "../../lib/format.ts";
import { clipWiring, heroFile, MAX_IMAGE_REFS, thumbOf, wiredImages, type Wire } from "../../lib/wiring.ts";

function Thumb({ file }: { file: string | null }) {
  const { file: info } = useStudio();
  const url = info(thumbOf(file))?.url ?? info(file)?.url;
  return <span className="wire-thumb">{url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <Icon name="image" />}</span>;
}

export function WiringChips({ seq, project, isVoiceSource }: { seq: Sequence; project: Project; isVoiceSource: boolean }) {
  const { updateSequence } = useStudio();
  /** The open menu: an image slot, or the slot after the last one ("add"). */
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const wires = clipWiring(project, seq);
  const images = wires.filter((w) => w.kind === "image");
  const voice = wires.find((w) => w.kind === "audio") ?? null;
  const ids = wiredImages(seq);
  const locked = project.assets.filter((a) => heroFile(a) !== null);
  const free = locked.filter((a) => !ids.includes(a.id));

  useEffect(() => {
    if (open === null) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, [open]);

  const put = (slot: number, id: string | null) => {
    const next = ids.slice();
    if (id === null) next.splice(slot, 1);
    else next[slot] = id;
    setOpen(null);
    void updateSequence(seq.id, { image_refs: next });
  };

  const menu = (slot: number, current: Wire | null) => (
    <ul className="wire-menu" role="menu" aria-label={current ? `Swap ${current.handle}` : "Add an image"}>
      {free.map((a: Asset) => (
        <li key={a.id} role="none">
          <button type="button" role="menuitem" onClick={() => put(slot, a.id)}>
            <Thumb file={heroFile(a)?.file ?? null} />
            <span className="wire-name">{a.id}</span>
            <span className="muted">{KIND_LABEL[a.kind]}</span>
          </button>
        </li>
      ))}
      {!free.length ? <li className="wire-none">{locked.length ? "Every locked image is already wired" : "Lock a hero in Reference Images first"}</li> : null}
      {current ? (
        <li role="none">
          <button type="button" role="menuitem" onClick={() => put(slot, null)}>
            <Icon name="x" />
            <span className="wire-name">Remove {current.handle}</span>
          </button>
        </li>
      ) : null}
    </ul>
  );

  return (
    <div className="wires" ref={root}>
      <div className="prompt-head">
        <span className="seeds-title">Wiring</span>
        <span className="num">
          {images.length} of {MAX_IMAGE_REFS} images
        </span>
      </div>
      <ul className="wire-list">
        {images.map((w, i) => (
          <li key={w.handle}>
            <button type="button" className={`wire${w.problem ? " is-problem" : ""}`} aria-haspopup="menu" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} title={w.problem ?? `${w.handle} is ${w.role}: ${w.label} v${w.version}. Click to swap.`}>
              <Thumb file={w.file} />
              <span className="mono">{w.handle}</span>
              <span className="wire-name">{w.label}</span>
              <Icon name="down" className="wire-caret" />
            </button>
            {open === i ? menu(i, w) : null}
          </li>
        ))}
        {images.length < MAX_IMAGE_REFS ? (
          <li>
            <button type="button" className="wire is-add" aria-haspopup="menu" aria-expanded={open === images.length} onClick={() => setOpen(open === images.length ? null : images.length)}>
              <Icon name="plus" />
              <span className="wire-name">Image</span>
            </button>
            {open === images.length ? menu(images.length, null) : null}
          </li>
        ) : null}
        <li>
          <button
            type="button"
            className={`wire${voice ? (voice.problem ? " is-problem" : "") : " is-off"}`}
            aria-pressed={Boolean(voice)}
            onClick={() => void updateSequence(seq.id, { audio_ref: voice ? null : "voice" })}
            title={voice ? (voice.problem ?? "Spoken in the voice of Clip 1's winner. Click to let the model use its own voice.") : isVoiceSource ? "This clip sets the voice: the model speaks in its own. Click to wire a voice reference anyway." : "The model uses its own voice. Click to wire @Audio1."}
          >
            <span className="wire-thumb">
              <Icon name={voice ? "mic" : "mute"} />
            </span>
            <span className="mono">@Audio1</span>
            <span className="wire-name">{voice ? "voice-ref" : "off"}</span>
          </button>
        </li>
      </ul>
      {wires.some((w) => w.problem) ? (
        <ul className="wire-problems">
          {wires.flatMap((w) => (w.problem ? [<li key={w.handle}>{w.problem}</li>] : []))}
        </ul>
      ) : null}
    </div>
  );
}

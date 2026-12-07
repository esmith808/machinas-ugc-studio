/** The project's reference images, grouped by kind, with where each one stands. */
import { useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { KIND_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import type { Asset, AssetKind } from "../../lib/contract.ts";
import { KIND_LABEL, KIND_ORDER } from "../../lib/format.ts";
import { thumbOf } from "../../lib/wiring.ts";
import { suggestAssetId } from "./asset.ts";

const KIND_ONE: Record<AssetKind, string> = { character: "Character", product: "Product", environment: "Setting", prop: "Prop", keyframe: "Scene" };

function AddAsset({ taken, onAdded }: { taken: string[]; onAdded: (id: string) => void }) {
  const { createAsset } = useStudio();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<AssetKind>("keyframe");
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const name = id.trim() || suggestAssetId(kind, taken);
  const valid = /^[a-z0-9][a-z0-9-]{0,47}$/.test(name) && !taken.includes(name);

  if (!open) {
    return (
      <button type="button" className="btn-ghost asset-add" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        New image
      </button>
    );
  }
  return (
    <form
      className="asset-new"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        setBusy(true);
        const ok = await createAsset({ id: name, kind });
        setBusy(false);
        if (ok) {
          setOpen(false);
          setId("");
          onAdded(name);
        }
      }}
    >
      <label className="field">
        <span className="field-label">Kind</span>
        <select className="select" value={kind} onChange={(e) => setKind(e.target.value as AssetKind)}>
          {KIND_ORDER.map((k) => (
            <option key={k} value={k}>
              {KIND_ONE[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="field-label">Name</span>
        <input className="input mono" type="text" value={id} placeholder={suggestAssetId(kind, taken)} maxLength={48} autoFocus aria-invalid={!valid || undefined} onChange={(e) => setId(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"))} />
      </label>
      <div className="row-tools">
        <button type="submit" className="btn-plain" disabled={!valid || busy}>
          Add
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function AssetList({ assets, selected, onSelect }: { assets: Asset[]; selected: string | null; onSelect: (id: string) => void }) {
  const { file } = useStudio();
  const groups = KIND_ORDER.map((kind) => ({ kind, items: assets.filter((a) => a.kind === kind) })).filter((g) => g.items.length);
  return (
    <nav className="asset-list" aria-label="Reference images">
      {groups.map((g) => (
        <div key={g.kind} className="asset-group">
          <h2 className="group-label">
            <Icon name={KIND_ICON[g.kind]} />
            {KIND_LABEL[g.kind]}
            <span className="sec-count num">{g.items.length}</span>
          </h2>
          <ul>
            {g.items.map((a) => {
              const state = a.hero_version !== null ? "hero" : a.rejected ? "rejected" : a.versions.length ? "open" : "empty";
              // The row's poster: the hero, else the newest variation.
              const shown = a.versions.find((v) => v.version === a.hero_version) ?? a.versions[a.versions.length - 1];
              const src = shown ? (file(thumbOf(shown.file))?.url ?? file(shown.file)?.url ?? null) : null;
              return (
                <li key={a.id}>
                  <button type="button" className={`asset-row is-${state}${a.id === selected ? " is-on" : ""}`} aria-current={a.id === selected || undefined} onClick={() => onSelect(a.id)}>
                    <span className="asset-thumb">{src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <Icon name={KIND_ICON[a.kind]} />}</span>
                    <span className="asset-name">{a.id}</span>
                    <span className="asset-meta num">
                      <span className="asset-dot" aria-hidden="true" />
                      {state === "hero" ? `Hero v${a.hero_version}` : state === "rejected" ? "Rejected" : a.versions.length ? `${a.versions.length} to pick` : "Empty"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <AddAsset taken={assets.map((a) => a.id)} onAdded={onSelect} />
    </nav>
  );
}

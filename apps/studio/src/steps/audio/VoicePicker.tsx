/**
 * The Speech-to-Speech voice: search the ElevenLabs voices, hear a sample, pick one, and set
 * how closely the conversion follows it. Samples play from Studio's own cache.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Slider } from "../../components/Slider.tsx";
import { useVoices } from "../../lib/catalog.ts";
import type { Voice, VoiceInfo } from "../../lib/contract.ts";

const SHOWN = 40;
const two = (n: number) => n.toFixed(2);

/** A voice's labels in a few words: `american · young · female`. */
export function voiceTags(voice: Pick<VoiceInfo, "labels" | "category">): string {
  const { accent, age, gender, use_case } = voice.labels;
  return [accent, age?.replace(/_/g, " "), gender, use_case].filter(Boolean).join(" · ") || (voice.category ?? "");
}

/** The voices whose name, labels or description contain every typed word; quick picks first. */
export function searchVoices(voices: readonly VoiceInfo[], query: string): VoiceInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (v: VoiceInfo) => `${v.name} ${Object.values(v.labels).join(" ")} ${v.description ?? ""} ${v.category ?? ""}`.toLowerCase();
  return voices.filter((v) => words.every((w) => hay(v).includes(w))).sort((a, b) => Number(b.preset) - Number(a.preset));
}

export function VoicePicker({ sts }: { sts: Voice["sts"] }) {
  const { updateVoice, holdEditing } = useStudio();
  const catalog = useVoices();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sampling, setSampling] = useState<string | null>(null);
  const sample = useRef<HTMLAudioElement | null>(null);
  const release = useRef<(() => void) | null>(null);

  const voices = catalog?.voices ?? [];
  const current = voices.find((v) => v.voice_id === sts.voice_id) ?? null;
  const found = useMemo(() => searchVoices(voices, query), [voices, query]);

  const stop = () => {
    sample.current?.pause();
    sample.current = null;
    setSampling(null);
  };
  useEffect(
    () => () => {
      sample.current?.pause();
      release.current?.();
    },
    [],
  );

  const hear = (voice: VoiceInfo) => {
    if (sampling === voice.voice_id) return stop();
    stop();
    if (!voice.preview_url) return;
    const el = new Audio(voice.preview_url);
    el.onended = stop;
    el.onerror = stop;
    sample.current = el;
    setSampling(voice.voice_id);
    void el.play().catch(stop);
  };

  const name = sts.voice_name ?? current?.name ?? null;
  return (
    <div className="voice">
      <div className="voice-now">
        <button type="button" className="voice-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="voice-name">{name ?? (sts.voice_id ? <span className="mono">{sts.voice_id}</span> : "Choose a voice")}</span>
          {current ? <span className="voice-tags">{voiceTags(current)}</span> : null}
          <Icon name="down" />
        </button>
        {current?.preview_url ? (
          <button type="button" className="btn-ghost" onClick={() => hear(current)} aria-pressed={sampling === current.voice_id}>
            <Icon name={sampling === current.voice_id ? "pause" : "play"} />
            Sample
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="voice-list">
          <label className="voice-search">
            <Icon name="search" />
            <span className="sr-only">Search voices</span>
            <input
              type="search"
              value={query}
              placeholder="Search by name, accent, age, use"
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => {
                release.current?.();
                release.current = holdEditing();
              }}
              onBlur={() => {
                release.current?.();
                release.current = null;
              }}
            />
          </label>
          {catalog === null ? (
            <p className="empty">Loading voices…</p>
          ) : found.length === 0 ? (
            <p className="empty">{catalog.problem ?? (voices.length ? "No voice matches." : "This ElevenLabs account has no voices.")}</p>
          ) : (
            <ul role="radiogroup" aria-label="ElevenLabs voices">
              {found.slice(0, SHOWN).map((voice) => {
                const on = voice.voice_id === sts.voice_id;
                return (
                  <li key={voice.voice_id} className={on ? "is-on" : undefined}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className="voice-row"
                      onClick={() => {
                        if (!on) void updateVoice({ sts: { voice_id: voice.voice_id, voice_name: voice.name } }, `Voice set to ${voice.name}`);
                        setOpen(false);
                      }}
                    >
                      <span className="voice-name">
                        {voice.name}
                        {voice.preset ? <span className="kind">Quick pick</span> : null}
                      </span>
                      <span className="voice-tags">{voiceTags(voice)}</span>
                    </button>
                    <button type="button" className="btn-ghost icon-only" disabled={!voice.preview_url} onClick={() => hear(voice)} aria-label={`${sampling === voice.voice_id ? "Stop" : "Play"} a sample of ${voice.name}`} title={voice.preview_url ? "Play a sample" : "ElevenLabs has no sample of this voice"}>
                      <Icon name={sampling === voice.voice_id ? "pause" : "play"} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {found.length > SHOWN ? <p className="audio-hint num">{found.length - SHOWN} more: keep typing to narrow it down.</p> : null}
          {catalog?.problem && found.length ? <p className="audio-hint">{catalog.problem}</p> : null}
        </div>
      ) : null}

      <div className="sliders">
        <Slider label="Stability" value={sts.stability} min={0} max={1} step={0.01} format={two} hint="Lower follows the performance more closely; higher is steadier" onCommit={(stability) => updateVoice({ sts: { stability } })} />
        <Slider label="Similarity" value={sts.similarity} min={0} max={1} step={0.01} format={two} hint="How closely the result keeps to the chosen voice" onCommit={(similarity) => updateVoice({ sts: { similarity } })} />
        <Slider label="Style" value={sts.style} min={0} max={1} step={0.01} format={two} hint="How much of the voice's own style is pushed onto the performance" onCommit={(style) => updateVoice({ sts: { style } })} />
      </div>
    </div>
  );
}

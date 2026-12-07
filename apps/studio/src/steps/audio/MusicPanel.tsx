/**
 * The music bed: describe it, generate two candidates, pick the one that plays under the
 * voice, and set how loud it sits. "Hear it under the voice" plays both in the browser at
 * roughly the levels the mix will use; the Mix section measures the real thing.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { ModelBadge } from "../../components/bits.tsx";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { Slider } from "../../components/Slider.tsx";
import { WavePlayer } from "../../components/Waveform.tsx";
import { chosenModel, useCatalog } from "../../lib/catalog.ts";
import type { FileInfo, MontageMeasured, MusicTrack, Project } from "../../lib/contract.ts";
import { usd } from "../../lib/format.ts";
import { bedPreviewGain, lufsText } from "../../lib/montage.ts";

const MAX_PROMPT = 400;

/** Voice and bed played together in the browser. The bed's volume follows `gain` live. */
function useBedPreview(voice: FileInfo | null, bed: FileInfo | null, gain: number) {
  const [playing, setPlaying] = useState(false);
  const pair = useRef<{ voice: HTMLAudioElement; bed: HTMLAudioElement } | null>(null);
  const stop = useCallback(() => {
    pair.current?.voice.pause();
    pair.current?.bed.pause();
    pair.current = null;
    setPlaying(false);
  }, []);
  // A different voice or track is a different preview.
  useEffect(() => stop, [stop, voice?.url, bed?.url]);
  useEffect(() => {
    if (pair.current) pair.current.bed.volume = gain;
  }, [gain]);

  const toggle = () => {
    if (pair.current) return stop();
    if (!voice?.url || !bed?.url) return;
    const next = { voice: new Audio(voice.url), bed: new Audio(bed.url) };
    next.bed.volume = gain;
    next.bed.loop = true;
    next.voice.onended = stop;
    pair.current = next;
    setPlaying(true);
    void Promise.all([next.voice.play(), next.bed.play()]).catch(stop);
  };
  return { playing, toggle, ready: Boolean(voice?.url && bed?.url) };
}

function Track({ track, onPick }: { track: MusicTrack; onPick: () => void }) {
  const { file } = useStudio();
  return (
    <li className={`track${track.picked ? " is-picked" : ""}`}>
      <button type="button" role="radio" aria-checked={track.picked} className="track-pick" onClick={onPick} title={track.picked ? "Plays under the voice" : "Use this track"}>
        <span className="track-dot" aria-hidden="true" />
        <span className="sr-only">Use {track.id}</span>
      </button>
      <div className="track-body">
        <WavePlayer info={file(track.file)} label={track.id} meta={track.price_usd !== null ? usd(track.price_usd) : undefined} />
        <div className="track-foot">
          {track.model ? <ModelBadge model={track.model} /> : null}
          {track.prompt ? <span className="track-prompt">{track.prompt}</span> : null}
        </div>
      </div>
    </li>
  );
}

export function MusicPanel({ project, projectKey, measured, voice }: { project: Project; projectKey: string; measured: MontageMeasured; voice: FileInfo | null }) {
  const { file, updateMusic, holdEditing } = useStudio();
  const { music, edit } = project;
  const catalog = useCatalog("audio");
  const [modelId, setModelId] = useState<string | null>(null);
  const model = chosenModel(catalog, modelId);
  const picked = music.tracks.find((t) => t.picked) ?? null;
  const [prompt, setPrompt] = useState(() => music.tracks.at(-1)?.prompt ?? "");
  const [level, setLevel] = useState(music.bgm_lufs);
  const release = useRef<(() => void) | null>(null);
  useEffect(() => setLevel(music.bgm_lufs), [music.bgm_lufs]);
  useEffect(() => () => release.current?.(), []);

  const gain = bedPreviewGain({ voice_lufs: edit.voice_lufs, bgm_lufs: level }, measured);
  const preview = useBedPreview(voice, file(picked?.file), gain);
  const text = prompt.trim();

  return (
    <section className="box audio-box" aria-labelledby="music-title">
      <div className="sec-head">
        <div className="sec-title">
          <span className="tile is-accent" aria-hidden="true">
            <Icon name="music" />
          </span>
          <h2 id="music-title">Music</h2>
          <span className="sec-meta num">{music.tracks.length ? `${music.tracks.length} ${music.tracks.length === 1 ? "track" : "tracks"}` : "None yet"}</span>
        </div>
      </div>

      <div className="music-new">
        <label className="field music-prompt">
          <span className="field-label">Describe the music</span>
          <textarea
            className="textarea"
            rows={2}
            maxLength={MAX_PROMPT}
            value={prompt}
            placeholder="Warm lo-fi morning beat, soft keys, no vocals"
            onChange={(e) => setPrompt(e.target.value)}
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
        <label className="field music-model">
          <span className="field-label">Model</span>
          <select className="select" value={model?.id ?? ""} disabled={!catalog.models.length} onChange={(e) => setModelId(e.target.value)}>
            {catalog.models.length ? null : <option value="">{catalog.error ? "Models unavailable" : "Loading models…"}</option>}
            {catalog.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <PriceButton
          icon="music"
          label="Generate"
          disabled={text.length < 3 || !model}
          title={text.length < 3 ? "Describe the music in a few words first" : "Makes instrumental candidates. The first one is picked when nothing is."}
          specs={text.length >= 3 && model ? [{ kind: "music.generate", project: projectKey, input: { prompt: text, model: model.id } }] : []}
        />
      </div>

      {music.tracks.length ? (
        <ul className="tracks" role="radiogroup" aria-label="Music under the voice">
          {music.tracks.map((track) => (
            <Track key={track.id} track={track} onPick={() => void (track.picked || updateMusic({ picked: track.id }, `${track.id} plays under the voice`))} />
          ))}
          <li className={`track is-none${picked ? "" : " is-picked"}`}>
            <button type="button" role="radio" aria-checked={!picked} className="track-pick" onClick={() => void (picked && updateMusic({ picked: null }, "No music under the voice"))}>
              <span className="track-dot" aria-hidden="true" />
              <span>No music</span>
            </button>
          </li>
        </ul>
      ) : (
        <p className="empty">No music track yet. The cut works without one.</p>
      )}

      <div className="music-level">
        <Slider
          label="Bed level"
          value={music.bgm_lufs}
          min={-40}
          max={-10}
          step={0.5}
          format={lufsText}
          disabled={!picked}
          hint="How loud the music sits in the final mix"
          onPreview={setLevel}
          onCommit={(bgm_lufs) => updateMusic({ bgm_lufs })}
        />
        <label className="check">
          <input type="checkbox" checked={music.duck} disabled={!picked} onChange={(e) => void updateMusic({ duck: e.target.checked })} />
          <span>Duck under the voice</span>
        </label>
        <button type="button" className="btn-ghost" disabled={!preview.ready} aria-pressed={preview.playing} onClick={preview.toggle} title="Plays the voice and the picked track together in the browser, at about the levels of the mix. No ducking.">
          <Icon name={preview.playing ? "pause" : "play"} />
          {preview.playing ? "Stop" : "Hear it under the voice"}
          <span className="kind">approx</span>
        </button>
      </div>
    </section>
  );
}

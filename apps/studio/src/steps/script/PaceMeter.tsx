/** Does a line fit its clip, and does the whole script sit in the natural speaking band? */
import { secs } from "../../lib/format.ts";
import { PACE_BAND, paceFit, type PaceBand, type PaceFit, type ScriptPace } from "../../lib/pace.ts";

const FIT_TEXT: Record<PaceFit, string> = {
  empty: "No line yet",
  sparse: "Dead air",
  fits: "Fits",
  tight: "Tight",
  over: "Too long",
};

/** One clip: spoken seconds at the project's pace against the clip's length. */
export function PaceMeter({ words, estimate, clipS }: { words: number; estimate: number; clipS: number }) {
  const fit = paceFit(estimate, clipS);
  const pct = clipS > 0 ? Math.min(100, Math.round((estimate / clipS) * 100)) : 0;
  return (
    <div className={`pace is-${fit}`}>
      <div className="pace-head">
        <span className="num">
          {words} w · {secs(estimate)} of {secs(clipS, 0)}
        </span>
        <span className="pace-fit">{FIT_TEXT[fit]}</span>
      </div>
      <div className="pace-track" role="meter" aria-label="Line length against clip length" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const BAND_TEXT: Record<PaceBand, string> = {
  none: "Write a line to see the pace",
  slow: "Slow: the creator will drag, or the clips have dead air",
  in_band: "In the natural band",
  fast: "Fast: the model will rush or drop words",
};

/** The scale the band is drawn on, in words per second. */
const SCALE = { min: 2, max: 5 };
const at = (wps: number) => `${Math.round(((Math.min(SCALE.max, Math.max(SCALE.min, wps)) - SCALE.min) / (SCALE.max - SCALE.min)) * 1000) / 10}%`;

/** The whole script: the pace it demands, drawn against the 3.0–4.0 words-per-second band. */
export function ScriptPaceBar({ pace }: { pace: ScriptPace }) {
  return (
    <div className={`band is-${pace.band}`}>
      <div className="band-head">
        <span className="num">
          {pace.band === "none" ? "–" : `${pace.needed_wps} w/s needed`}
          <span className="muted">
            {" "}
            · band {PACE_BAND.min.toFixed(1)}–{PACE_BAND.max.toFixed(1)}
          </span>
        </span>
        <span className="band-word">{BAND_TEXT[pace.band]}</span>
      </div>
      <div
        className="band-track"
        role="meter"
        aria-label="Speaking pace the script needs, in words per second"
        aria-valuemin={SCALE.min}
        aria-valuemax={SCALE.max}
        aria-valuenow={pace.needed_wps || SCALE.min}
        aria-valuetext={pace.band === "none" ? "No pace yet" : `${pace.needed_wps} words per second, ${BAND_TEXT[pace.band]}`}
      >
        <span className="band-zone" style={{ left: at(PACE_BAND.min), right: `calc(100% - ${at(PACE_BAND.max)})` }} />
        {pace.band === "none" ? null : <span className="band-mark" style={{ left: at(pace.needed_wps) }} />}
      </div>
    </div>
  );
}

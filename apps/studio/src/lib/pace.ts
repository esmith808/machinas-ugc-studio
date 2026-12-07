/**
 * Spoken-word maths for the script step. Pure, so it runs in `bun test` with no DOM.
 *
 * A model speaks what is written, so "$8.50" costs three words ("eight dollars fifty"),
 * not one. Counting the written tokens would make every line with a price look short.
 */

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** How many words a whole number is when said aloud: 8 → 1, 21 → 2, 150 → 3, 2026 → 4. */
function wordsInInteger(n: number): number {
  if (n < 20) return ONES[n] ? 1 : 0;
  if (n < 100) return (TENS[Math.floor(n / 10)] ? 1 : 0) + (n % 10 ? 1 : 0);
  if (n < 1000) return 2 + (n % 100 ? wordsInInteger(n % 100) : 0);
  if (n < 1_000_000) return wordsInInteger(Math.floor(n / 1000)) + 1 + (n % 1000 ? wordsInInteger(n % 1000) : 0);
  return String(n).length;
}

function wordsInNumber(token: string): number {
  const [whole = "", fraction] = token.replace(/,/g, "").split(".");
  const base = wordsInInteger(Number(whole || "0"));
  // "8.50" → eight fifty; "0.5" → zero point five.
  return fraction ? base + (fraction.length === 2 ? wordsInInteger(Number(fraction)) || 1 : 1 + fraction.length) : base;
}

/** Words as a voice says them. */
export function countSpokenWords(text: string): number {
  let count = 0;
  for (const raw of text.split(/[\s —–]+/)) {
    const token = raw.replace(/^[^\p{L}\p{N}$€£%]+|[^\p{L}\p{N}%]+$/gu, "");
    if (!token) continue;
    const money = /^[$€£](\d[\d,]*(?:\.\d+)?)$/.exec(token);
    if (money) {
      count += wordsInNumber(money[1]!) + 1; // "dollars"
      continue;
    }
    const percent = /^(\d[\d,]*(?:\.\d+)?)%$/.exec(token);
    if (percent) {
      count += wordsInNumber(percent[1]!) + 1; // "percent"
      continue;
    }
    if (/^\d[\d,]*(?:\.\d+)?$/.test(token)) {
      count += wordsInNumber(token);
      continue;
    }
    // "first-harvest" is two spoken words; "don't" is one.
    count += token.split("-").filter(Boolean).length;
  }
  return count;
}

/** Seconds a line takes at a pace in words per second, to one decimal. */
export function estimateSeconds(words: number, paceWps: number): number {
  if (!(paceWps > 0)) return 0;
  return Math.round((words / paceWps) * 10) / 10;
}

export type PaceFit = "empty" | "sparse" | "fits" | "tight" | "over";

/**
 * Does a line fit its clip? A generated clip needs a breath at each end, so a line that
 * fills more than 95% of the clip is `tight` (the model rushes or cuts it) and one past 100%
 * is `over`. A line that fills less than 60% leaves dead air: `sparse`.
 */
export function paceFit(estimateS: number, clipS: number | null | undefined): PaceFit {
  if (!(estimateS > 0)) return "empty";
  if (!clipS || !(clipS > 0)) return "fits";
  const ratio = estimateS / clipS;
  return ratio > 1 ? "over" : ratio > 0.95 ? "tight" : ratio < 0.6 ? "sparse" : "fits";
}

/**
 * The speaking pace a UGC line sounds natural at, in words per second. Below it the creator
 * drags; above it the model rushes and drops words.
 */
export const PACE_BAND = { min: 3.0, max: 4.0 } as const;

export type PaceBand = "none" | "slow" | "in_band" | "fast";

/** Where a pace sits against the band. */
export function paceBand(wps: number | null | undefined): PaceBand {
  if (!wps || !(wps > 0)) return "none";
  return wps < PACE_BAND.min ? "slow" : wps > PACE_BAND.max ? "fast" : "in_band";
}

/** Words per second actually needed to say `words` in `seconds`, to two decimals. */
export function neededPace(words: number, seconds: number | null | undefined): number {
  if (!seconds || !(seconds > 0) || !(words > 0)) return 0;
  return Math.round((words / seconds) * 100) / 100;
}

export interface ScriptPace {
  /** Spoken words across every clip. */
  words: number;
  /** Seconds of speech at the project's planned pace. */
  estimate_s: number;
  /** Seconds of clips the script is spread over. */
  planned_s: number;
  /** The pace the script demands: its words over its clips' seconds. */
  needed_wps: number;
  band: PaceBand;
}

/** The whole script against its clips: how many words, how long, and how fast it must be said. */
export function scriptPace(clips: ReadonlyArray<{ line: string; duration_s: number }>, paceWps: number): ScriptPace {
  const words = clips.reduce((n, c) => n + countSpokenWords(c.line), 0);
  const planned = Math.round(clips.reduce((n, c) => n + (c.duration_s > 0 ? c.duration_s : 0), 0) * 10) / 10;
  const needed = neededPace(words, planned);
  return { words, estimate_s: estimateSeconds(words, paceWps), planned_s: planned, needed_wps: needed, band: paceBand(needed) };
}

/** Tolerant readers for provider rows: actors rename fields, and some rows arrive wrapped. */

export function asNumber(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function firstString(...vals: unknown[]): string | null {
  for (const v of vals) {
    const s = asString(v);
    if (s) return s;
  }
  return null;
}

export function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function unwrapRow(raw: Record<string, unknown>): Record<string, unknown> {
  if (typeof raw.raw_json === "string") {
    try {
      return JSON.parse(raw.raw_json) as Record<string, unknown>;
    } catch {
      return raw;
    }
  }
  if (raw.raw_json && typeof raw.raw_json === "object") {
    return raw.raw_json as Record<string, unknown>;
  }
  return raw;
}

/** A positive integer, or null. */
export function positive(v: unknown): number | null {
  const n = Math.round(asNumber(v));
  return n > 0 ? n : null;
}

/** An ISO instant from whatever date form a provider used, or null. */
export function isoDate(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  const s = asString(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

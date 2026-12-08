/**
 * One research feed: the query composer, the result tabs, the filters, and the platform's own
 * feed beside the Moodboard dock. The frame owns the filter; the feed below only draws items.
 */
import { useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "../../components/Icon.tsx";
import type { FeedQuery } from "../../lib/api.ts";
import type { LibrarySort, OrganicPlatform, ProjectDetail, Reference } from "../../lib/contract.ts";
import { PLATFORM_LABEL } from "../../lib/format.ts";
import { MoodboardDock } from "./MoodboardDock.tsx";
import { PinterestFeed } from "./pinterest/PinterestFeed.tsx";
import { QueryComposer } from "./QueryComposer.tsx";
import { ResultTabs } from "./ResultTabs.tsx";
import { useFeed, useScrapes } from "./useFeed.ts";
import { VideoFeed } from "./video/VideoFeed.tsx";

type Option<T> = { value: T; label: string };

const VIDEO_SORTS: ReadonlyArray<Option<LibrarySort>> = [
  { value: "outlier", label: "Top outliers" },
  { value: "lift", label: "Creator lift" },
  { value: "views", label: "Views" },
  { value: "engagement", label: "Engagement" },
  { value: "newest", label: "Newest" },
];
const PIN_SORTS: ReadonlyArray<Option<LibrarySort>> = [
  { value: "seen", label: "As found" },
  { value: "newest", label: "Newest" },
];
const MIN_VIEWS: ReadonlyArray<Option<number>> = [
  { value: 0, label: "Any views" },
  { value: 10_000, label: "10K+ views" },
  { value: 100_000, label: "100K+ views" },
  { value: 1_000_000, label: "1M+ views" },
];
const MAX_SECONDS: ReadonlyArray<Option<number>> = [
  { value: 0, label: "Any length" },
  { value: 15, label: "Under 15s" },
  { value: 30, label: "Under 30s" },
  { value: 60, label: "Under 60s" },
];
const MIN_LIFT: ReadonlyArray<Option<number>> = [
  { value: 0, label: "Any lift" },
  { value: 5, label: "5× lift" },
  { value: 20, label: "20× lift" },
  { value: 100, label: "100× lift" },
];

function Choice<T extends string | number>({ label, icon, value, options, onChange }: { label: string; icon: IconName; value: T; options: ReadonlyArray<Option<T>>; onChange: (value: T) => void }) {
  return (
    <label className={`fpick${value === options[0]!.value ? "" : " is-set"}`}>
      <Icon name={icon} />
      <select aria-label={label} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Saved references by the library item they came from. */
export function savedByItem(refs: readonly Reference[]): Map<string, Reference> {
  const map = new Map<string, Reference>();
  for (const r of refs) if (r.item_id) map.set(r.item_id, r);
  return map;
}

export function FeedFrame({ detail, platform }: { detail: ProjectDetail; platform: OrganicPlatform }) {
  const project = detail.summary.key;
  const video = platform !== "pinterest";
  const [scrape, setScrape] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<LibrarySort>(video ? "outlier" : "seen");
  const [minViews, setMinViews] = useState(0);
  const [maxS, setMaxS] = useState(0);
  const [minLift, setMinLift] = useState(0);
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null);

  // The search waits for a pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const query = useMemo<FeedQuery>(
    () => ({ platform, scrape, q: q || null, sort, min_views: minViews || null, max_s: maxS || null, min_lift: minLift || null }),
    [platform, scrape, q, sort, minViews, maxS, minLift],
  );
  const feed = useFeed(query);
  const { scrapes, refresh } = useScrapes(project, platform);
  const saved = useMemo(() => savedByItem(detail.project.references), [detail.project.references]);
  const filtered = Boolean(q || minViews || maxS || minLift);

  // A scrape that is gone (another project's, or a fresh database) falls back to All.
  useEffect(() => {
    if (scrape && scrapes.length && !scrapes.some((s) => s.id === scrape)) setScrape(null);
  }, [scrape, scrapes]);

  return (
    <div className="rfeed">
      <div className="rfeed-main">
        <QueryComposer project={project} brief={detail.project.brief} platform={platform} seed={seed} onQueued={refresh} />
        <ResultTabs scrapes={scrapes} selected={scrape} total={feed.total} onSelect={setScrape} />
        <div className="feed-bar">
          <label className="feed-search">
            <Icon name="search" />
            <input type="search" value={text} placeholder={`Filter ${PLATFORM_LABEL[platform]} results`} aria-label="Filter results" onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="feed-picks">
            {video ? (
              <>
                <Choice label="Minimum views" icon="eye" value={minViews} options={MIN_VIEWS} onChange={setMinViews} />
                <Choice label="Maximum length" icon="clock" value={maxS} options={MAX_SECONDS} onChange={setMaxS} />
                <Choice label="Minimum creator lift" icon="flame" value={minLift} options={MIN_LIFT} onChange={setMinLift} />
              </>
            ) : null}
            <Choice label="Sort" icon="sliders" value={sort} options={video ? VIDEO_SORTS : PIN_SORTS} onChange={setSort} />
          </div>
          <span className="feed-count num" role="status">
            {feed.loading ? "Loading" : `${feed.total} ${feed.total === 1 ? "result" : "results"}`}
            {filtered ? (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setText("");
                  setQ("");
                  setMinViews(0);
                  setMaxS(0);
                  setMinLift(0);
                }}
              >
                Clear
              </button>
            ) : null}
          </span>
        </div>
        {platform === "pinterest" ? (
          <PinterestFeed feed={feed} saved={saved} onMoreLike={(text) => setSeed((prev) => ({ text, n: (prev?.n ?? 0) + 1 }))} />
        ) : (
          <VideoFeed platform={platform} project={project} feed={feed} saved={saved} />
        )}
      </div>
      <MoodboardDock detail={detail} />
    </div>
  );
}

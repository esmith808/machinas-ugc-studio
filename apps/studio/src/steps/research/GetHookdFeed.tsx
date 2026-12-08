import { useEffect, useMemo, useRef, useState } from "react";
import { useStudio } from "../../app/studio.tsx";
import { Icon } from "../../components/Icon.tsx";
import { PriceButton } from "../../components/PriceButton.tsx";
import { api, describeError } from "../../lib/api.ts";
import type { GetHookdImportResult, ItemAnalysis, JobSpecBody, LibraryItem, ProjectDetail } from "../../lib/contract.ts";
import { AnalysisBlock } from "./video/ItemPanel.tsx";
import { MoodboardDock } from "./MoodboardDock.tsx";
import { ResultTabs } from "./ResultTabs.tsx";
import { useFeed, useScrapes } from "./useFeed.ts";

function AdCard({ item, project, saved }: { item: LibraryItem; project: string; saved: boolean }) {
  const { saveReference } = useStudio();
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const ad = item.ad;
  const player = useRef<HTMLVideoElement>(null);
  const [analysis, setAnalysis] = useState<ItemAnalysis | null>(null);
  useEffect(() => {
    if (!expanded || !item.has_analysis) return;
    let active = true;
    void api.libraryItem(item.id).then(detail => { if (active) setAnalysis(detail.analysis); }).catch(() => {});
    return () => { active = false; };
  }, [item.id, expanded, item.has_analysis]);
  const download = useMemo<JobSpecBody[]>(() => [{ kind: "library.download", project, input: { item_id: item.id } }], [project, item.id]);
  const teardown = useMemo<JobSpecBody[]>(() => [{ kind: "assist.teardown", project, input: { item_id: item.id } }], [project, item.id]);
  const save = async (board: "character" | "aesthetic" | "structure") => {
    setSaving(true);
    try { await saveReference(item.id, board); } finally { setSaving(false); }
  };
  return (
    <article className="gh-card">
      {item.media === "video" && item.proxy_url
        ? <video ref={player} controls preload="metadata" poster={item.thumb_url ?? undefined} src={item.proxy_url} />
        : item.thumb_url ? <img loading="lazy" src={item.thumb_url} alt={item.title ?? "Ad creative"} /> : null}
      <div className="gh-body">
        <small>{[item.media, ad?.platforms].filter(Boolean).join(" · ")}</small>
        <strong>{item.author ?? "Unlisted brand"}</strong>
        {item.title && <div>{item.title}</div>}
        <div className="num">{[
          ad?.days_active != null && ad.days_active + " days active",
          ad?.used_count != null && ad.used_count + " uses",
          ad?.performance_tier,
        ].filter(Boolean).join(" · ")}</div>
        <button type="button" className="btn-ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Hide ad details" : "Show ad details"}</button>
        {expanded && <div className="gh-details">
          {ad?.hook && <p><b>Hook</b> {ad.hook}</p>}
          {item.caption && <p>{item.caption}</p>}
          {ad?.cta && <p><b>CTA</b> {ad.cta}</p>}
          {ad?.transcript && <details><summary>Transcript</summary><p>{ad.transcript}</p></details>}
          {ad?.landing_page && <a href={ad.landing_page} target="_blank" rel="noreferrer">Landing page</a>}
          <a href={item.canonical_url} target="_blank" rel="noreferrer">View source ad</a>
          {item.media === "video" && !item.proxy_url && <PriceButton specs={download} label="Download preview" />}
          {analysis ? <AnalysisBlock analysis={analysis} time={-1} onSeek={time => {
            if (player.current) player.current.currentTime = time;
          }} /> : item.media === "video" && <PriceButton specs={teardown} label="Analyze video" />}
        </div>}
        <div className="gh-actions">
          {saved ? <span>Saved to moodboard</span> : item.media === "video"
            ? <button className="btn-plain" disabled={saving} onClick={() => void save("structure")}>Save to Structure</button>
            : (["aesthetic", "character"] as const).map(board => <button key={board} className="btn-plain" disabled={saving} onClick={() => void save(board)}>Save to {board === "aesthetic" ? "Aesthetic" : "Character"}</button>)}
        </div>
      </div>
    </article>
  );
}

export function GetHookdFeed({ detail }: { detail: ProjectDetail }) {
  const project = detail.summary.key;
  const [mode, setMode] = useState<"search" | "import">("search");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(10);
  const [platform, setPlatform] = useState("");
  const [format, setFormat] = useState("");
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [selected, select] = useState<string | null>(null);
  const { scrapes, refresh } = useScrapes(project, "gethookd");
  const filter = useMemo(() => ({ platform: "gethookd" as const, scrape: selected, sort: "seen" as const }), [selected]);
  const feed = useFeed(filter);
  const saved = new Set(detail.project.references.map(ref => ref.item_id));
  const submit = async () => {
    setBusy(true);
    setMessage("");
    try {
      let result: GetHookdImportResult;
      if (mode === "import") {
        result = await api.importGetHookd({ project, query, ads: JSON.parse(paste) });
        setPaste("");
      } else {
        result = await api.searchGetHookd({ project, query, limit, platform: platform || undefined, format: format || undefined });
      }
      select(result.scrape_id);
      refresh();
      setMessage([result.ads + " ads in this result set", result.skipped ? result.skipped + " without supported media" : null,
        result.credits_used != null ? result.credits_used + " GetHookd credits used" : "GetHookd did not return a credit total"].filter(Boolean).join(" · "));
    } catch (err) { setMessage(err instanceof SyntaxError ? "Paste valid JSON from GetHookd." : describeError(err)); }
    finally { setBusy(false); }
  };
  return <div className="rfeed">
    <div className="rfeed-main">
      <form className="composer gh-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <div className="composer-platforms" role="group" aria-label="GetHookd source">
          <button type="button" className="q-platform" aria-pressed={mode === "search"} onClick={() => setMode("search")}>Search active Meta ads</button>
          <button type="button" className="q-platform" aria-pressed={mode === "import"} onClick={() => setMode("import")}>Import connector results</button>
        </div>
        <label>{mode === "search" ? "Search query" : "Import label"}
          <input required maxLength={120} value={query} onChange={e => setQuery(e.target.value)} placeholder={mode === "search" ? "Product, competitor, or angle" : "Name this result set"} />
        </label>
        {mode === "search" ? <div className="gh-fields">
          <label>Placement<select value={platform} onChange={e => setPlatform(e.target.value)}><option value="">Facebook and Instagram</option><option value="facebook">Facebook</option><option value="instagram">Instagram</option></select></label>
          <label>Creative<select value={format} onChange={e => setFormat(e.target.value)}><option value="">All formats</option><option value="image">Image</option><option value="video">Video</option></select></label>
          <label>Results<select value={limit} onChange={e => setLimit(Number(e.target.value))}>{[5, 10, 20, 40, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        </div> : <label>GetHookd JSON<textarea rows={4} required value={paste} onChange={e => setPaste(e.target.value)} placeholder="Paste search_ads or get_ad results with the media field." /></label>}
        <button type="submit" className="btn-plain" disabled={busy || !query.trim() || (mode === "import" && !paste.trim())}>
          <Icon name={mode === "search" ? "search" : "plus"} />{busy ? "Working…" : mode === "search" ? "Search · up to " + (limit * 0.01).toFixed(2) + " credits" : "Import ads"}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
      <ResultTabs scrapes={scrapes} selected={selected} total={feed.total} onSelect={select} />
      {feed.error && <p role="alert">{feed.error}</p>}
      <div className="gh-grid">{feed.items.map(item => <AdCard key={item.id} item={item} project={project} saved={saved.has(item.id)} />)}</div>
      {!feed.loading && !feed.error && !feed.total && <p>No ads in this view.</p>}
      {!feed.done && <button className="btn-plain" disabled={feed.loadingMore} onClick={feed.loadMore}>Load more ads</button>}
    </div>
    <MoodboardDock detail={detail} />
  </div>;
}

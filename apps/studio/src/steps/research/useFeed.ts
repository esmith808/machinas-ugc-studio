/**
 * One open feed: a page of library items for a filter, more pages on demand, and live upkeep.
 * Rows that join a scrape while it runs are appended; an item whose video, transcript or
 * analysis lands is refreshed in place. Each feed owns its own page: there is no global cache.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, describeError, type FeedQuery } from "../../lib/api.ts";
import type { LibraryItem, LibraryScrape, Platform } from "../../lib/contract.ts";
import { onLibrary } from "../../lib/store.ts";

export const PAGE = 60;
const MAX_PAGE = 200;

export interface Feed {
  items: LibraryItem[];
  total: number;
  /** The first page has not arrived yet. */
  loading: boolean;
  loadingMore: boolean;
  /** No further pages. */
  done: boolean;
  error: string | null;
  loadMore: () => void;
}

export function useFeed(query: FeedQuery): Feed {
  const key = useMemo(() => JSON.stringify(query), [query]);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const state = useRef({ query, items, cursor, loadingMore });
  state.current = { query, items, cursor, loadingMore };

  /** Fetch from the top, keeping as many rows as are already shown. */
  const reload = useCallback(async (quiet: boolean) => {
    const mine = ++epoch.current;
    if (!quiet) setLoading(true);
    try {
      const shown = state.current.items.length;
      const page = await api.libraryItems({ ...state.current.query, cursor: null, limit: quiet ? Math.min(MAX_PAGE, Math.max(PAGE, shown)) : PAGE });
      if (mine !== epoch.current) return;
      setItems(page.items);
      setTotal(page.total);
      setCursor(page.next_cursor);
      setError(null);
    } catch (err) {
      if (mine === epoch.current) setError(describeError(err));
    } finally {
      if (mine === epoch.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItems([]);
    setTotal(0);
    setCursor(null);
    void reload(false);
  }, [key, reload]);

  const loadMore = useCallback(async () => {
    const { cursor: from, loadingMore: busy, query: q } = state.current;
    if (!from || busy) return;
    const mine = epoch.current;
    setLoadingMore(true);
    try {
      const page = await api.libraryItems({ ...q, cursor: from, limit: PAGE });
      if (mine !== epoch.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...page.items.filter((i) => !seen.has(i.id))];
      });
      setTotal(page.total);
      setCursor(page.next_cursor);
    } catch (err) {
      if (mine === epoch.current) setError(describeError(err));
    } finally {
      setLoadingMore(false);
    }
  }, []);

  // Live upkeep.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = onLibrary((event) => {
      if (event.item_id) {
        const id = event.item_id;
        if (!state.current.items.some((i) => i.id === id)) return;
        void api
          .libraryItem(id)
          .then(({ item }) => setItems((prev) => prev.map((i) => (i.id === id ? item : i))))
          .catch(() => {});
        return;
      }
      const scrape = state.current.query.scrape;
      if (scrape && event.scrape_id && event.scrape_id !== scrape) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void reload(true), 250);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [reload]);

  return { items, total, loading, loadingMore, done: cursor === null, error, loadMore };
}

/** The queries run for this project on one platform, kept current while scrapes run. */
export function useScrapes(project: string, platform: Platform): { scrapes: LibraryScrape[]; refresh: () => void } {
  const [scrapes, setScrapes] = useState<LibraryScrape[]>([]);
  const refresh = useCallback(() => {
    void api
      .libraryScrapes(project, platform)
      .then((res) => setScrapes(res.scrapes))
      .catch(() => {});
  }, [project, platform]);

  useEffect(() => {
    setScrapes([]);
    refresh();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = onLibrary((event) => {
      if (event.item_id) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 250);
    });
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  return { scrapes, refresh };
}

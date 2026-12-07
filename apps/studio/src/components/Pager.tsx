/** The end of a feed: a sentinel that asks for the next page when it comes within a screen of view. */
import { useEffect, useRef } from "react";

export function Pager({
  onMore,
  busy,
  done,
  root,
}: {
  onMore: () => void;
  busy: boolean;
  /** No more pages: the sentinel stops watching. */
  done: boolean;
  /** The scrolling element, when it is not the page. */
  root?: Element | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;

  useEffect(() => {
    const el = ref.current;
    if (!el || done || busy) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more.current();
      },
      { root: root ?? null, rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [done, busy, root]);

  return <div ref={ref} className={`pager${busy ? " is-busy" : ""}`} aria-hidden="true" />;
}

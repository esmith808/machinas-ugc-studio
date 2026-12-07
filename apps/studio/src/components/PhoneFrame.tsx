/**
 * The 9:16 stage a vertical cut is watched on, with optional guides for the parts of the
 * frame TikTok's own interface covers.
 *
 * Children are laid over each other and fill the stage. `PhoneLayer` is for content drawn at
 * the cut's real pixel size (the overlay template is a 1080×1920 page): it is scaled to the
 * stage, so nothing inside it needs to know how big the stage is on screen.
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Where TikTok draws over a 1080×1920 video, as fractions of the frame: the tabs along the
 * top, the caption and sound line along the bottom, the action rail down the right.
 */
export const SAFE_ZONES = { top: 131 / 1920, bottom: 367 / 1920, right: 140 / 1080 } as const;

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

export function PhoneFrame({
  width = 1080,
  height = 1920,
  guides = false,
  label,
  children,
}: {
  /** The cut's pixel size. */
  width?: number;
  height?: number;
  /** Show what TikTok's interface covers. */
  guides?: boolean;
  label: string;
  children: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => el.style.setProperty("--phone-scale", String(el.clientWidth / width));
    fit();
    const box = new ResizeObserver(fit);
    box.observe(el);
    return () => box.disconnect();
  }, [width]);

  const style = { aspectRatio: `${width} / ${height}`, "--phone-w": `${width}px`, "--phone-h": `${height}px` } as CSSProperties;
  return (
    <div ref={stage} className="phone" style={style} role="group" aria-label={label}>
      {children}
      {guides ? (
        <div className="phone-guides" aria-hidden="true">
          <span className="phone-zone" style={{ inset: `0 0 auto 0`, height: pct(SAFE_ZONES.top) }}>
            <i>Tabs</i>
          </span>
          <span className="phone-zone" style={{ inset: `auto 0 0 0`, height: pct(SAFE_ZONES.bottom) }}>
            <i>Caption and sound</i>
          </span>
          <span className="phone-zone" style={{ inset: `${pct(SAFE_ZONES.top)} 0 ${pct(SAFE_ZONES.bottom)} auto`, width: pct(SAFE_ZONES.right) }}>
            <i>Rail</i>
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Content drawn at the cut's pixel size and scaled to the stage. */
export function PhoneLayer({ children }: { children: ReactNode }) {
  return <div className="phone-layer">{children}</div>;
}

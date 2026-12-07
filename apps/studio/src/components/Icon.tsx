/**
 * Stroke icons on a 24 grid (svg.i: currentColor, 1.75 stroke, round caps; 18px unless a rule says otherwise).
 * Decorative by default. Every glyph is drawn in-house, including the platform ones: a pin, a note
 * and a camera stand for Pinterest, TikTok and Instagram, never their real marks (the icon law in
 * .agents/skills/code-visual). What each one means in Studio is in glyphs.ts.
 */

const PATHS = {
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  left: <path d="M15 6l-6 6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  play: <path d="M8 5.5v13l10.5-6.5Z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  restart: (
    <>
      <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6" />
      <path d="M4 4v4.6h4.6" />
    </>
  ),
  volume: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" />
      <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
    </>
  ),
  mute: (
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" />
      <path d="M16 9.5l5 5M21 9.5l-5 5" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M20.5 16l-5-5-9 8.5" />
    </>
  ),
  film: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M7.5 4.5v15M16.5 4.5v15M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4" />
    </>
  ),
  trophy: (
    <>
      <path d="M8 4.5h8v5a4 4 0 0 1-8 0Z" />
      <path d="M8 6.5H5a3 3 0 0 0 3 4M16 6.5h3a3 3 0 0 1-3 4M12 13.5v3.5M8.5 20h7M10 17h4v3h-4Z" />
    </>
  ),
  scissors: (
    <>
      <circle cx="6.5" cy="7" r="2.5" />
      <circle cx="6.5" cy="17" r="2.5" />
      <path d="M8.6 8.4L20 17M8.6 15.6L20 7" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
    </>
  ),
  file: (
    <>
      <path d="M6.5 3.5h7l4 4v13h-11Z" />
      <path d="M13.5 3.5v4h4" />
    </>
  ),
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  x: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>
  ),
  spark: <path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8ZM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" />,
  layers: (
    <>
      <path d="M12 4l8.5 4.5L12 13 3.5 8.5Z" />
      <path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 13.5l2.5-8h11l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5Z" />
      <path d="M4 13.5h4.5l1 2h5l1-2H20" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
    </>
  ),
  music: (
    <>
      <path d="M9 17.5V6l10-2v11.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
    </>
  ),
  text: <path d="M5 7V5.5h14V7M12 5.5v13M9 18.5h6" />,
  bookmark: <path d="M6.5 4.5h11v15.5L12 16l-5.5 4Z" />,
  heart: <path d="M12 19.5s-7.5-4.4-7.5-9.6A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.5 2.3c0 5.2-7.5 9.6-7.5 9.6Z" />,
  comment: <path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2Z" />,
  share: <path d="M13.5 5.5l6 5.5-6 5.5v-3.4c-4.2 0-7 1.2-9 4.4.6-5.2 3.6-8.4 9-8.9Z" />,
  grid: (
    <>
      <rect x="4.5" y="4.5" width="6" height="6" rx="1.5" />
      <rect x="13.5" y="4.5" width="6" height="6" rx="1.5" />
      <rect x="4.5" y="13.5" width="6" height="6" rx="1.5" />
      <rect x="13.5" y="13.5" width="6" height="6" rx="1.5" />
    </>
  ),
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  trash: <path d="M5 7.5h14M9.5 7.5V5h5v2.5M7 7.5l.8 11.5h8.4L17 7.5M10.5 11v5M13.5 11v5" />,
  home: (
    <>
      <path d="M3.5 11.5L12 4.5l8.5 7" />
      <path d="M6 10v9.5h12V10M10 19.5v-5.5h4v5.5" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M15.5 8.5l-2 5-5 2 2-5Z" />
    </>
  ),
  script: (
    <>
      <path d="M6.5 3.5h7l4 4v13h-11Z" />
      <path d="M13.5 3.5v4h4M9.5 12h5M9.5 15.5h5" />
    </>
  ),
  clapper: (
    <>
      <path d="M4 10.5h16v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5Z" />
      <path d="M4 10.5l-.8-3.3 15.4-3.7.8 3.3ZM7.9 6.1l2.6 2.8M12.8 4.9l2.6 2.8" />
    </>
  ),
  wave: <path d="M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10v4" />,
  playSquare: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="M10 8.5v7l5.5-3.5Z" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
    </>
  ),
  flame: <path d="M12 3.5c.6 3.2 4.7 5 4.7 9.6a4.7 4.7 0 0 1-9.4 0c0-1.9.8-3.2 1.9-4.2.3 1.5 1 2.3 1.8 2.7-.5-3-.2-5.7 1-8.1Z" />,
  trending: (
    <>
      <path d="M3.5 16.5L9 11l4 4 7.5-7.5" />
      <path d="M15.5 7.5h5v5" />
    </>
  ),
  zap: <path d="M13 3.5L5.5 13.5H11l-1 7 7.5-10H12Z" />,
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.2l2.4 2.4 4.8-5" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 18.5V6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h7.5A1.5 1.5 0 0 1 20 9v1.5" />
      <path d="M3.5 18.5l2.2-7a1.5 1.5 0 0 1 1.4-1h13.4l-2.3 7a1.5 1.5 0 0 1-1.4 1Z" />
    </>
  ),
  wand: (
    <>
      <path d="M4.5 19.5L15 9M13 7l4 4" />
      <path d="M18 3.5v3M16.5 5h3M19.5 13.2v2.6M18.2 14.5h2.6M8 3.8v2.4M6.8 5h2.4" />
    </>
  ),
  coins: (
    <>
      <circle cx="9" cy="9" r="5.5" />
      <path d="M15.4 8.7a5.5 5.5 0 1 1-6.7 6.7M9 6.8v4.4" />
    </>
  ),
  lines: <path d="M4.5 6.5h15M4.5 10.5h9M4.5 14.5h15M4.5 18.5h11" />,
  pin: (
    <>
      <path d="M9 3.5h6l-1 5.5 3 3.5H7l3-3.5Z" />
      <path d="M12 12.5v8" />
    </>
  ),
  note: (
    <>
      <path d="M13.5 3.5v11.2a3.8 3.8 0 1 1-3.8-3.8" />
      <path d="M13.5 3.5c.4 2.8 2.2 4.6 5 5" />
    </>
  ),
  camera: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <path d="M17 7h.01" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.6-3.8 3.4-6 7-6s6.4 2.2 7 6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19.5c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5M15.5 5.8a3 3 0 0 1 0 5.4M17 14.8c1.9.6 3.1 2.2 3.5 4.7" />
    </>
  ),
  box: (
    <>
      <path d="M12 3.5l7.5 4v9l-7.5 4-7.5-4v-9Z" />
      <path d="M4.5 7.5l7.5 4 7.5-4M12 11.5v9" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12h.01" />
    </>
  ),
  gauge: (
    <>
      <path d="M4.5 16.5a7.5 7.5 0 1 1 15 0" />
      <path d="M12 16.5l3.5-5.5" />
    </>
  ),
  bulb: <path d="M9.5 18.5h5M10.5 21h3M7 10.5a5 5 0 1 1 8 4c-.7.6-1 1.2-1 2h-4c0-.8-.3-1.4-1-2a5 5 0 0 1-2-4Z" />,
  download: <path d="M12 4.5v10M7.5 10.5L12 15l4.5-4.5M5 19.5h14" />,
  upload: <path d="M12 15V4.5M7.5 9L12 4.5 16.5 9M5 19.5h14" />,
  sliders: (
    <>
      <path d="M4.5 7h9M17.5 7h2M4.5 17h2M10.5 17h9" />
      <circle cx="15.5" cy="7" r="2" />
      <circle cx="8.5" cy="17" r="2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.4 2.5 3.5 5.3 3.5 8.5s-1.1 6-3.5 8.5c-2.4-2.5-3.5-5.3-3.5-8.5s1.1-6 3.5-8.5Z" />
    </>
  ),
  arrow: <path d="M5 12h14M13.5 6.5L19 12l-5.5 5.5" />,
  captions: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="M7 14.5h4M13.5 14.5H17M7 11h10" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, label, className }: { name: IconName; label?: string; className?: string }) {
  return (
    <svg
      className={className ? `i ${className}` : "i"}
      viewBox="0 0 24 24"
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

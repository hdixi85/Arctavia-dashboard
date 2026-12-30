/**
 * Vonalas ikonok (24 × 24, currentColor) – az arctavia-ui minta ikonkészlete alapján, hogy mindenhol egységesek legyenek.
 * Az ikon díszítés: a gombnak mindig legyen szöveges felirata vagy aria-label-je.
 */
const GLYPHS = {
  bell: <path d="M5 10c0-4 2.6-7 7-7s7 3 7 7c0 3.5.6 4.5 2 6q.4 1.6-1.6 1.6H4.6Q2.6 17.6 3 16c1.4-1.5 2-2.5 2-6ZM9.7 21q2.3 2 4.6 0" />,
  settings: <><path d="m9.5 3 .6-1h3.8l1 2.6 2 .9 2.6-.9 2 3.4-1.8 2.2v3.6l1.8 2.2-2 3.4-2.6-.9-2 .9-1 2.6h-3.8l-1-2.6-2-.9-2.6.9-2-3.4 1.8-2.2v-3.6L2.5 8l2-3.4 2.6.9 2-.9Z" /><circle cx="12" cy="12" r="3.5" /></>,
  day: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M7 3v4m10-4v4" /><path d="M8 14h2v2H8z" fill="currentColor" /></>,
  mail: <><rect x="2" y="4.3" width="20" height="15.4" rx="3" /><path d="m3.3 6.2 7.3 5.9q1.4 1.2 2.8 0l7.3-5.9" /></>,
  folder: <><path d="M2 7q0-3 3-3h4l3 3h7q3 0 3 3v7q0 3-3 3H5q-3 0-3-3z" /><path d="M2 10h20" /></>,
  games: <><path d="M7 6q-3 0-4 5L2 17c0 3 2 3 4 1l2.5-3h7l2.5 3c2 2 4 2 4-1l-1-6q-1-5-4-5zM6 10.5h4M8 8.5v4" /><circle cx="15.3" cy="11.4" r="1" stroke="none" fill="currentColor" /><circle cx="17.8" cy="9.4" r="1" stroke="none" fill="currentColor" /></>,
  people: <><circle cx="9" cy="8" r="4" /><path d="M2 20v-1a7 5 0 0 1 14 0v1M16 4q6 3.6 0 8m2 3q4 1 4 5" /></>,
  check: <path d="m4 12 5 5L20 6" />,
  back: <path d="m15 5-7 7 7 7" />,
  next: <path d="m9 5 7 7-7 7" />,
  down: <path d="M6 9l6 6 6-6" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  refresh: <path d="M20 5v5h-5M4 19v-5h5M4.6 9a8 8 0 0 1 14.8-1L20 10M4 14l.6 2a8 8 0 0 0 14.8-1" />,
  reply: <path d="M10 5 3 11l7 6v-4q7 0 11 6c0-8-4-11-11-11z" />,
  miss: <><circle cx="12" cy="12" r="9" /><path d="M8.5 16.2q3.5-3 7 0M9 9.6v.6m6-.6v.6" /></>,
  more: <g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></g>,
  trash: <path d="M3 6h18M9 6V3h6v3m-10 0 1.1 14q0 1 2 1h7.8q2 0 2-1L19 6M10 10v7m4-7v7" />,
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4" />,
  external: <path d="M14 4h6v6m0-6L9 15M10 5H5v14h14v-5" />,
  flag: <path d="M5 21V4q4-2 7 0t7 0v10q-4 2-7 0t-7 0" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  batch: <><rect x="7" y="3" width="14" height="14" rx="2.5" /><path d="M3 7v11q0 3 3 3h11M11 8h6m-6 4h4" /></>,
  filter: <path d="M3 5h18M6.5 12h11M10 19h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: <><path d="M12 5H6q-3 0-3 3v10q0 3 3 3h10q3 0 3-3v-6" /><path d="m10 11 8.5-8.5a2.1 2.1 0 0 1 3 3L13 14l-4 1Z" /></>,
} as const;
export type IconName = keyof typeof GLYPHS;

export function Icon({ name, size = 22, stroke = 1.75, className }: { name: IconName; size?: number; stroke?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{GLYPHS[name]}</svg>
  );
}

/** Az eredeti Arctavia „A” logó (ugyanaz a rajz, mint eddig); a belső háromszög átlátszó, hogy a háttéren is jól mutasson. */
export function ArctaviaLogo({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={Math.round(size * 1.1)} viewBox="20 60 150 165" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" fill="#FF8046" d="M82 64H107L167 212H141L123.6 169H68L52 212H27ZM94.5 94 74.3 147H115.5Z" />
      <polygon points="157,169 88,194 97,222 166,197" fill="#2A3340" />
    </svg>
  );
}

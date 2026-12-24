/*
 * One 24×24 grid, round caps and joins, the stroke width set once in <Icon>. The header set (search,
 * bag, heart, user, menu, close, chevronDown, globe) is drawn to the same optical footprint as before
 * (about 16–17 units), so the rendered size, alignment and spacing do not change. The heart stays a
 * single closed shape: wishlisted states fill it.
 */
const paths: Record<string, JSX.Element> = {
  search: (
    <>
      <circle cx="10.75" cy="10.75" r="6.25" />
      <path d="m15.5 15.5 4.25 4.25" />
    </>
  ),
  bag: (
    <>
      <path d="M5.4 8.25h13.2l-.86 10.4a1.9 1.9 0 0 1-1.9 1.75H8.16a1.9 1.9 0 0 1-1.9-1.75L5.4 8.25Z" />
      <path d="M8.75 11V7.25a3.25 3.25 0 0 1 6.5 0V11" />
    </>
  ),
  heart: <path d="M12 19.75s-7.75-4.6-7.75-10.05A4.2 4.2 0 0 1 8.45 5.5c1.5 0 2.8.78 3.55 2 .75-1.22 2.05-2 3.55-2a4.2 4.2 0 0 1 4.2 4.2c0 5.45-7.75 10.05-7.75 10.05Z" />,
  user: (
    <>
      <circle cx="12" cy="8.25" r="3.75" />
      <path d="M4.75 19.75a7.25 7.25 0 0 1 14.5 0" />
    </>
  ),
  menu: <path d="M4.25 7.25h15.5M4.25 12h15.5M4.25 16.75h15.5" />,
  close: <path d="m6.5 6.5 11 11m0-11-11 11" />,
  truck: (
    <>
      <path d="M2 7h11v9H2zM13 10h4l3 3v3h-7" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="17" cy="18" r="2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>
  ),
  chat: <path d="M4 20l1.5-4A8 8 0 1 1 9 19.3L4 20Z" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  play: <path d="M8.5 5.75v12.5a.6.6 0 0 0 .9.52l10.1-6.25a.6.6 0 0 0 0-1.04L9.4 5.23a.6.6 0 0 0-.9.52Z" fill="currentColor" />,
  chevronDown: <path d="m6.75 9.5 5.25 5.25 5.25-5.25" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  box: (
    <>
      <path d="M3 7l9-4 9 4-9 4-9-4Z" />
      <path d="M3 7v10l9 4 9-4V7M12 11v10" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M3.5 12h17M12 3.25c2.25 2.4 3.4 5.3 3.4 8.75s-1.15 6.35-3.4 8.75c-2.25-2.4-3.4-5.3-3.4-8.75s1.15-6.35 3.4-8.75Z" />
    </>
  ),
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
  arrow: <path d="M4.5 12h15M13.5 6l6 6-6 6" />,
  arrowBack: <path d="M19.5 12h-15M10.5 6l-6 6 6 6" />,
  external: <path d="M8 6h10v10M18 6 6 18" />,
  star: <path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17.1 6.6 20l1.1-6.1-4.5-4.3 6.1-.8L12 3.2Z" fill="currentColor" stroke="none" />,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.25 8.5-6.25" />
    </>
  ),
  phone: <path d="M6.6 3.5h2.6l1.5 4-2 1.3a11 11 0 0 0 6.5 6.5l1.3-2 4 1.5v2.6a2 2 0 0 1-2.1 2A16.5 16.5 0 0 1 4.6 5.6a2 2 0 0 1 2-2.1Z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  cash: (
    <>
      <rect x="2.75" y="6" width="18.5" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5v5M18 9.5v5" />
    </>
  ),
  return: <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  alert: (
    <>
      <path d="M12 3 2 21h20L12 3Z" />
      <path d="M12 10v4M12 17.5v.5" />
    </>
  ),
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  logout: <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
};

export function Icon({ name, className = 'icon', label }: { name: keyof typeof paths | string; className?: string; label?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      {paths[name] ?? null}
    </svg>
  );
}

/** Text-sized arrow for links and buttons (replaces the → / ← characters). Mirroring for Arabic comes
 *  from the wrapping .cx-arrow / .arrow span, exactly as it did for the characters. */
export function InlineArrow({ back = false }: { back?: boolean }) {
  return <Icon name={back ? 'arrowBack' : 'arrow'} className="icon icon--inline" />;
}

/** Direction-aware chevron (points "forward" in both RTL and LTR). */
export function Chevron() {
  return <Icon name="chevron" className="icon chevron-fwd" />;
}

/** The WhatsApp mark (speech bubble with the handset). One source for every WhatsApp link. */
export function WhatsAppGlyph({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

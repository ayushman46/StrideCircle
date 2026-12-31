// Every small picture in the site. All are decoration: the words beside them say the same thing.
// Colours come from classes or from currentColor, never from a style attribute.

const svg = { 'aria-hidden': true, focusable: 'false' }

/** The mark beside the name: a lap that is nearly closed, and the sun. */
export const Mark = () => (
  <svg viewBox="0 0 32 32" {...svg}>
    <path className="mark-arc" d="M26.42 20.86A11.5 11.5 0 1 1 22.09 6.25" />
    <circle className="mark-sun" cx="26.9" cy="12.6" r="3" />
  </svg>
)

// The line icons of the tab bar, the header and the rows of More: 24 px, drawn with the colour of the text around them.
const Line = ({ children }) => (
  <svg className="icon" viewBox="0 0 24 24" {...svg}>
    {children}
  </svg>
)

export const IconToday = () => (
  <Line>
    <circle cx="12" cy="12" r="3.75" />
    <path d="M12 3.5v1.75M12 18.75v1.75M3.5 12h1.75M18.75 12h1.75M6 6l1.25 1.25M16.75 16.75 18 18M18 6l-1.25 1.25M7.25 16.75 6 18" />
  </Line>
)

export const IconRuns = () => (
  <Line>
    <circle cx="6" cy="18.5" r="2" />
    <circle cx="18" cy="5.5" r="2" />
    <path d="M8 18.5h6.5a3.25 3.25 0 0 0 0-6.5h-5a3.25 3.25 0 0 1 0-6.5H16" />
  </Line>
)

export const IconRace = () => (
  <Line>
    <path d="M6 21V4M6 5h11.5l-2.5 4 2.5 4H6" />
  </Line>
)

export const IconRecords = () => (
  <Line>
    <circle cx="12" cy="13.5" r="7" />
    <path d="M12 13.5V10M10 3h4M12 3v3.5" />
  </Line>
)

export const IconMore = () => (
  <Line>
    <circle cx="5.5" cy="12" r="1.25" />
    <circle cx="12" cy="12" r="1.25" />
    <circle cx="18.5" cy="12" r="1.25" />
  </Line>
)

export const IconSettings = () => (
  <Line>
    <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
    <circle cx="15" cy="8" r="2" />
    <circle cx="9" cy="16" r="2" />
  </Line>
)

export const IconCheckIn = () => (
  <Line>
    <path d="M12 19.75s-7.25-4.3-7.25-9.5A4 4 0 0 1 12 7.9a4 4 0 0 1 7.25 2.35c0 5.2-7.25 9.5-7.25 9.5z" />
  </Line>
)

export const IconPlan = () => (
  <Line>
    <rect x="4" y="5.5" width="16" height="14.5" rx="3" />
    <path d="M4 10.25h16M8.5 3.5v3.5M15.5 3.5v3.5M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01" />
  </Line>
)

export const IconAccuracy = () => (
  <Line>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5" />
  </Line>
)

export const IconPrivacy = () => (
  <Line>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.25v2" />
  </Line>
)

export const IconTerms = () => (
  <Line>
    <path d="M7.5 3.5h6L18.5 8.5v10a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
    <path d="M13.5 3.5v5h5M9 13h6M9 16.5h4" />
  </Line>
)

/** The round arrow at the end of a drawer's row. It turns over when the drawer opens. */
export const Chevron = () => (
  <span className="chev" aria-hidden="true">
    <svg viewBox="0 0 16 16" focusable="false">
      <path d="m4 6 4 4 4-4" />
    </svg>
  </span>
)

/** The small arrow after a link that leads to another page. Styled by `.text-link svg` and `.run-row .dist svg`. */
export const Arrow = () => (
  <svg viewBox="0 0 18 18" {...svg}>
    <path d="m7 4.5 4.5 4.5L7 13.5" />
  </svg>
)

/** The way back: the same arrow, pointing left. */
export const ArrowBack = () => (
  <svg viewBox="0 0 18 18" {...svg}>
    <path d="M11 4.5 6.5 9l4.5 4.5" />
  </svg>
)

// Glyphs sit inside a `.glyph` tile and take its colour.

/** A plan inside the limit: the dot before the line. */
export const GlyphInside = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path d="M17 4v16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="9" cy="12" r="3.5" fill="currentColor" />
  </svg>
)

/** A plan past the limit: the dot beyond the line. */
export const GlyphOver = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path d="M9 4v16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M3 12h14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="0.1 5" />
    <circle cx="18" cy="12" r="3.5" fill="currentColor" />
  </svg>
)

export const GlyphHeart = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path d="M12 20s-7-4.4-7-9.6A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.4C19 15.6 12 20 12 20z" fill="currentColor" />
  </svg>
)

export const GlyphTick = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path d="m6.5 12.5 3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const GlyphSun = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <circle cx="12" cy="12" r="5.5" fill="currentColor" />
    <path
      d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
)

/** A night, a day off. */
export const GlyphMoon = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z" fill="currentColor" />
  </svg>
)

export const GlyphHills = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <path
      d="M3 18.5 9 8l3.5 5.5 2.5-3.5 6 8.5z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/** An ordinary run: the route, as in the tab bar. */
export const GlyphRun = () => (
  <svg viewBox="0 0 24 24" {...svg}>
    <circle cx="6" cy="18.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.75" />
    <circle cx="18" cy="5.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.75" />
    <path
      d="M8 18.5h6.5a3.25 3.25 0 0 0 0-6.5h-5a3.25 3.25 0 0 1 0-6.5H16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
  </svg>
)

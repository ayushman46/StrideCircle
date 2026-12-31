import { Link } from 'react-router-dom'
import { Arrow, IconSettings } from '../components/icons.jsx'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/more.css'

// Line pictures for the rows of this page, drawn like the icons of the tab bar. Decoration: the words say it all.
const Line = ({ children }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {children}
  </svg>
)

const IconCheckIn = () => (
  <Line>
    <path d="M12 19.75s-7.25-4.3-7.25-9.5A4 4 0 0 1 12 7.9a4 4 0 0 1 7.25 2.35c0 5.2-7.25 9.5-7.25 9.5z" />
  </Line>
)

const IconPlan = () => (
  <Line>
    <rect x="4" y="5.5" width="16" height="14.5" rx="3" />
    <path d="M4 10.25h16M8.5 3.5v3.5M15.5 3.5v3.5M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01" />
  </Line>
)

const IconAccuracy = () => (
  <Line>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5" />
  </Line>
)

const IconPrivacy = () => (
  <Line>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.25v2" />
  </Line>
)

const IconTerms = () => (
  <Line>
    <path d="M7.5 3.5h6L18.5 8.5v10a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
    <path d="M13.5 3.5v5h5M9 13h6M9 16.5h4" />
  </Line>
)

const GROUPS = [
  [
    'For you',
    [
      ['/check-in', 'Check in', 'Tell us how your body feels', IconCheckIn],
      ['/plan', 'Simple 7-day plan', 'For weeks with no other plan', IconPlan],
      ['/settings', 'Settings', 'Watches, your answers, AI, your data', IconSettings],
    ],
  ],
  [
    'About Stride Circle',
    [
      ['/accuracy', 'Our accuracy', 'How often race ranges were right', IconAccuracy],
      ['/privacy', 'Privacy', 'What is stored and what is thrown away', IconPrivacy],
      ['/terms', 'Terms', 'What this site is and is not', IconTerms],
    ],
  ],
]

const More = () => {
  useTitle('More')
  return (
    <div className="page two-up more-page">
      <div className="page-intro span">
        <h1>More</h1>
      </div>
      {GROUPS.map(([name, links]) => (
        <section className="card" key={name}>
          <h2 className="eyebrow">{name}</h2>
          <ul className="more-links">
            {links.map(([to, title, sub, Icon]) => (
              <li key={to}>
                <Link className="run-row" to={to}>
                  <span className="glyph">
                    <Icon />
                  </span>
                  <span className="when">
                    <b>{title}</b>
                    <span>{sub}</span>
                  </span>
                  <span className="dist">
                    <Arrow />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default More

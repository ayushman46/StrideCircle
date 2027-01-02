import { Link } from 'react-router-dom'
import {
  Arrow,
  IconAccuracy,
  IconCheckIn,
  IconPlan,
  IconPrivacy,
  IconRuns,
  IconSettings,
  IconTerms,
} from '../components/icons.jsx'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/more.css'

const GROUPS = [
  [
    'For you',
    [
      ['/check-in', 'Check in', 'Tell us how your body feels', IconCheckIn],
      ['/plan', 'Simple 7-day plan', 'For weeks with no other plan', IconPlan],
      ['/plan-check', 'Plan check', 'Check a plan from any app before you run it', IconPlan],
      ['/my-runs', 'Your own runs', 'Answers from files of your watch', IconRuns],
      ['/settings', 'Settings', 'Watches, your answers, your data', IconSettings],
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
        <section className="more-group" key={name}>
          <h2 className="title">{name}</h2>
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

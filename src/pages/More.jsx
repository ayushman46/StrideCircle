import { Link } from 'react-router-dom'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/more.css'

const LINKS = [
  ['/check-in', 'Check in', 'Tell us how your body feels'],
  ['/plan', 'Simple 7-day plan', 'For weeks with no other plan'],
  ['/settings', 'Settings', 'Watches, your answers, AI, your data'],
  ['/accuracy', 'Our accuracy', 'How often race ranges were right'],
  ['/privacy', 'Privacy', 'What is stored and what is thrown away'],
  ['/terms', 'Terms', 'What this site is and is not'],
]

const More = () => {
  useTitle('More')
  return (
    <div className="page more-page">
      <h1>More</h1>
      <ul className="rows lead">
        {LINKS.map(([to, title, sub]) => (
          <li className="linked" key={to}>
            <Link className="row-link" to={to}>
              <span className="row-main">{title}</span>
              <span className="row-sub">{sub}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default More

import { Children } from 'react'
import { Link } from 'react-router-dom'
import { useHashTarget } from '../lib/hooks.js'
import DraftNote from './DraftNote.jsx'
import Drawer from './Drawer.jsx'
import '../styles/pages/words.css'

const NAME = 'On this page'

/** One part of a long page of words. `Words` reads `id` and `title` for its list of parts, and draws the heading. */
export const Part = ({ id, title, children }) => (
  <section className="part" id={id}>
    <h2 tabIndex={-1}>{title}</h2>
    {children}
  </section>
)

const Contents = ({ parts }) => (
  <ol className="contents">
    {parts.map(({ id, title }) => (
      <li key={id}>
        <Link to={`#${id}`}>{title}</Link>
      </li>
    ))}
  </ol>
)

/**
 * A long page of words (privacy, terms): the draft banner, the title and what the page comes to, then every `Part`
 * under its own heading, at a width that is comfortable to read.
 *
 * The list of parts is in the page twice and shown once: folded away above the words on a phone, standing beside
 * them on a desk. The stylesheet hides the other one, so nobody meets both.
 */
const Words = ({ title, lead, children }) => {
  useHashTarget()
  const parts = Children.toArray(children).map((part) => part.props)
  return (
    <div className="page wide words-page">
      <DraftNote />
      <div className="page-intro span">
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
      </div>
      <nav className="card contents-fold" aria-label={NAME}>
        <Drawer label={NAME}>
          <Contents parts={parts} />
        </Drawer>
      </nav>
      <nav className="contents-side" aria-label={NAME}>
        <p className="eyebrow" aria-hidden="true">
          {NAME}
        </p>
        <Contents parts={parts} />
      </nav>
      <div className="column words">{children}</div>
    </div>
  )
}

export default Words

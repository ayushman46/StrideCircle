import { Children } from 'react'
import DraftNote from './DraftNote.jsx'
import Drawer from './Drawer.jsx'

const NAME = 'On this page'

/** One part of a long page of words. `Words` reads `id` and `title` for its list of parts, and draws the heading. */
export const Part = ({ id, title, children }) => (
  <section className="part" id={id}>
    <h2>{title}</h2>
    {children}
  </section>
)

const Contents = ({ parts }) => (
  <ol className="contents">
    {parts.map(({ id, title }) => (
      <li key={id}>
        <a href={`#${id}`}>{title}</a>
      </li>
    ))}
  </ol>
)

/**
 * A long page of words (privacy, terms): the draft banner, the title and what the page comes to, then every `Part`
 * under its own heading, at a width that is comfortable to read. `page` is the page's root class.
 *
 * The list of parts is in the page twice and shown once: folded away above the words on a phone, standing beside
 * them on a desk. The page's stylesheet hides the other one, so nobody meets both.
 */
const Words = ({ page, title, lead, children }) => {
  const parts = Children.toArray(children).map((part) => part.props)
  return (
    <div className={`page wide ${page}`}>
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

import { Link } from 'react-router-dom'
import { useStop } from '../lib/queries.js'
import { Arrow, GlyphHeart } from './icons.jsx'
import RunAgain from './RunAgain.jsx'

/**
 * The words under "Stop running and get medical help now." The engine puts what to do on a line of its own, first:
 * it is shown alone and in bold, so nobody has to read past anything to find it.
 */
export const StopWords = ({ detail }) => {
  const [first, ...more] = (detail ?? '').split('\n').filter(Boolean)
  return (
    <>
      {first && (
        <p className="urgent">
          <strong>{first}</strong>
        </p>
      )}
      {more.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </>
  )
}

/**
 * The stop, as a notice. `brief` is for a page that has no running advice of its own (Runs, Records, More,
 * Settings): what to do, and where the rest is. Without it, the whole text and the way back.
 * `level={null}` is for above the page's own h1, where a lower heading would come out of order.
 */
const StopNotice = ({ stop, level = 2, brief = false }) => {
  if (!stop) return null
  const Line = level ? `h${level}` : 'p'
  const [first] = (stop.detail ?? '').split('\n')
  return (
    <section className="notice care stop-notice" aria-label="Medical help">
      <div className="notice-head">
        <span className="glyph">
          <GlyphHeart />
        </span>
        <Line className="notice-title">{level ? stop.headline : <strong>{stop.headline}</strong>}</Line>
      </div>
      {brief ? (
        <>
          <p className="urgent">
            <strong>{first}</strong>
          </p>
          <Link className="text-link" to="/today">
            Read more on Today
            <Arrow />
          </Link>
        </>
      ) : (
        <>
          <StopWords detail={stop.detail} />
          <RunAgain ids={stop.checkInIds} />
        </>
      )}
    </section>
  )
}

/** For the top of a page with no running advice of its own. Nothing for a runner who is not stopped. */
export const StopBanner = () => <StopNotice stop={useStop()} level={null} brief />

export default StopNotice

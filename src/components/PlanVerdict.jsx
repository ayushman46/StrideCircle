import { changeLine, FIT_NOTE, GUIDE_IS, KNOCK_ON, OWN_NUMBER } from '../lib/plancheck.js'
import { glue } from '../lib/words.js'
import Drawer from './Drawer.jsx'

// The answer of Plan check in three parts: the run to look at first, the other runs by size, and what the changed plan
// costs. Every sentence comes from src/lib/plancheck.js, so the copied text says the same.

const List = ({ lines }) => (
  <ul className="plain-list">
    {lines.map((line) => (
      <li key={line}>{glue(line)}</li>
    ))}
  </ul>
)

/** Under the headline, which names the run: how large the jump is, what the guide is, what else there is to know before reading on, and that the plan is not wrong for it. */
export const Verdict = ({ verdict }) => (
  <div className="first-jump">
    <p className={`jump-size ${verdict.lead.near ? 'near' : verdict.lead.level}`}>{glue(verdict.line)}</p>
    <p className="muted small">{glue(GUIDE_IS)}</p>
    {verdict.also.map((line) => (
      <p key={line}>{glue(line)}</p>
    ))}
    <p>{OWN_NUMBER}</p>
  </div>
)

/**
 * The runs past the guide after the first one, the largest jump on top. Only the larger bands stand on clay. They are one line until it is opened:
 * the drawing above shades every one of them, and the words under the headline say how many there are and name a larger jump.
 */
export const OtherRuns = ({ groups, about }) => {
  const count = groups.reduce((sum, { lines }) => sum + lines.length, 0)
  return count > 0 && (
    <Drawer className="drawer bands" label={count === 1 ? '1 other run past the guide' : `${count} other runs past the guide, by size`}>
      {groups.map(({ key, title, note, lines }) => (
        <div className={`band ${key}`} key={key}>
          <h4>{glue(title)}</h4>
          <List lines={lines} />
          {note && <p className="muted small">{glue(note)}</p>}
        </div>
      ))}
      {about && <p className="caution-note">{about}</p>}
    </Drawer>
  )
}

// More changes than this stand in a drawer. One or two over it would save no room.
const SHOWN = 3

/** What the changes cost stands first, then the changes. The button to take them away comes after this card. */
export const Cost = ({ cost, result }) => {
  const lines = result.fit.changes.map((run) => changeLine(run, result.unit))
  // Where smaller runs do not make the race fit, they are no answer, so their list is not either.
  const shown = lines.length <= SHOWN + 1 ? lines.length : cost.open ? 0 : SHOWN
  const knockOn = lines.length > result.flags.length && <p>{KNOCK_ON}</p>
  return (
    <section className="card plan-cost">
      <p className="eyebrow">{cost.past ? 'If you change the plan' : 'What would fit'}</p>
      <h2 className="title">{cost.title}</h2>
      {cost.lines.map((line) => (
        <p key={line}>{glue(line)}</p>
      ))}
      {cost.choices && (
        <section className="found choices-open">
          <h3 className="title">{cost.choices.title}</h3>
          <List lines={cost.choices.lines} />
          <p className="muted small">{glue(cost.choices.note)}</p>
        </section>
      )}
      {shown > 0 && (
        <section className="found changes">
          <h3 className="title">The runs that would change</h3>
          <List lines={lines.slice(0, shown)} />
        </section>
      )}
      {shown < lines.length ? (
        <Drawer className="drawer changes" label={shown ? `${lines.length - shown} more runs that would change` : `The ${lines.length} runs that would change`}>
          <List lines={lines.slice(shown)} />
          {knockOn}
        </Drawer>
      ) : (
        knockOn
      )}
      <p className="caution-note">{FIT_NOTE}</p>
    </section>
  )
}

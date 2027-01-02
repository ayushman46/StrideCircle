import { useId, useMemo, useState } from 'react'
import { buildAhead, KINDS, missable, waitsWords, weekOptions } from '../lib/planahead.js'
import { glue } from '../lib/words.js'
import Choices from './Choices.jsx'
import Drawer from './Drawer.jsx'

/**
 * A change further ahead: weeks away, or a race on another day. One closed line until the runner opens it. It is there only
 * with an answer for the rest of the plan (`rest.given`), so never for a runner who is ill, hurt or just back from a break.
 * `copyButton(label, text, done)` draws the page's own copy button, and `onUse(text)` puts the new plan in the box.
 */
const PlanAhead = ({ check, rest, started, copyButton, onUse }) => {
  const weekId = useId()
  const [kind, setKind] = useState(null)
  const [count, setCount] = useState(null)
  const [gone, setGone] = useState(null)
  const weeks = missable(rest)
  const week = weeks.includes(gone) ? gone : null
  const answer = useMemo(() => buildAhead(check, rest, { kind, weeks: count, week }, { started }), [check, rest, kind, count, week, started])
  const waits = waitsWords(rest)
  if (waits) return <p className="muted small">{glue(waits)}</p>
  if (!rest.given) return null
  return (
    <Drawer label="Away for a while, or a new race day?">
      <div className="plan-ahead">
        <Choices
          legend="What will change?"
          columns="three wordy"
          options={weeks.length ? KINDS : KINDS.filter((item) => item.value !== 'away')}
          value={kind}
          onChange={(value) => {
            setKind(value)
            setCount(null)
          }}
        />
        {kind === 'away' && (
          <div className="field">
            <label htmlFor={weekId}>First week away</label>
            <select id={weekId} className="input" value={week ?? ''} onChange={(event) => setGone(Number(event.target.value) || null)}>
              <option value="">Choose a week</option>
              {weeks.map((item) => (
                <option value={item} key={item}>
                  Week {item}
                </option>
              ))}
            </select>
          </div>
        )}
        {kind && (
          <Choices
            legend={kind === 'away' ? 'For how long?' : kind === 'later' ? 'How much later?' : 'How much sooner?'}
            hint={kind === 'away' ? 'Whole weeks of your plan with no run.' : 'For more than 4 weeks, look for a plan made for the new day.'}
            columns={kind === 'away' ? 'three' : 'four'}
            options={weekOptions(kind)}
            value={count}
            onChange={setCount}
          />
        )}
        <div className="ahead-answer" aria-live="polite">
          {answer && <h3 className="title">{glue(answer.headline)}</h3>}
          {answer?.lines.map((line) => <p key={line}>{glue(line)}</p>)}
        </div>
        {answer?.fits && (
          <>
            <p className="caution-note">{glue(answer.rule)}</p>
            <section className="found">
              <h4 className="title">What changes</h4>
              <ul className="plain-list">
                {answer.changes.map((line) => (
                  <li key={line}>{glue(line)}</li>
                ))}
              </ul>
            </section>
            {answer.notes.map((note) => (
              <section className={note.far ? 'found clay' : 'found'} key={note.id}>
                <h4 className="title">{note.title}</h4>
                {note.lines.map((line) => (
                  <p key={line}>{glue(line)}</p>
                ))}
              </section>
            ))}
            {answer.words.map((line) => (
              <p key={line}>{glue(line)}</p>
            ))}
            {answer.weeks.length > 0 && (
              <section className="found">
                <h4 className="title">{answer.back ? 'Before you go' : 'Your weeks from here'}</h4>
                <ul className="ahead-weeks">
                  {answer.weeks.map((item) => (
                    <li className="ahead-week" key={item.week}>
                      <b>{item.title}</b>
                      <p>
                        {item.runs.map((run, i) => (
                          <span className={run.changed ? 'changed' : undefined} key={run.id}>
                            {i > 0 && '; '}
                            {glue(run.text)}
                          </span>
                        ))}
                        {item.runs.length === 0 && 'No distance that we could read.'}
                      </p>
                      {item.other.map((line, i) => (
                        <p className="muted small" key={`${i} ${line}`}>
                          {line}
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {answer.text && copyButton('Copy the new plan', answer.text, 'Copied. It has only the weeks and the distances.')}
            {answer.canUse && (
              <>
                <p className="muted small">
                  Nothing in your plan has changed yet. With the next button the new plan takes the place of the one in the box. Only weeks,
                  days and distances go with it, not other words.{answer.isWhole ? '' : ' Some lines with no distance are not in it, so keep your own plan too.'}
                </p>
                <button type="button" className="button tonal compact" onClick={() => onUse(answer.text)}>
                  Use this plan
                </button>
              </>
            )}
            {copyButton('Copy this answer', answer.copied, 'Copied. Paste it into a message to your coach.')}
          </>
        )}
      </div>
    </Drawer>
  )
}

export default PlanAhead

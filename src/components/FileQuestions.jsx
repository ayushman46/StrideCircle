import { formatRunDate } from '../lib/format.js'

const MOST = 10
const dayOf = ({ startAt, utcOffsetMin }) => formatRunDate({ startAt, utcOffsetMin: utcOffsetMin ?? -new Date(startAt).getTimezoneOffset() })

/**
 * What some files do not say, for the runner to say: the unit of a list of activities, and whether a recording was a run. Until
 * then nothing in them counts. Buttons and not radios: an arrow key must not answer. `onAnswer` gets the asks and the answer.
 */
const FileQuestions = ({ asks = [], onAnswer }) => {
  const units = asks.filter(({ kind }) => kind === 'unit')
  const unnamed = asks.filter(({ kind }) => kind === 'sport')
  return (
    <>
      {units.map((ask) => (
        <div className="file-question" role="group" aria-label={`The distances in ${ask.name}`} key={ask.id}>
          <p>
            <b>Are the distances in {ask.name} in kilometres or miles?</b>
          </p>
          <p className="muted small">
            The list does not say. The longest run in it says {ask.longest.said}, on {dayOf(ask.longest)}. Until you choose, no run in it
            counts.
          </p>
          <div className="file-answers">
            <button type="button" className="button tonal compact" onClick={() => onAnswer([ask], 'km')}>
              Kilometres
            </button>
            <button type="button" className="button tonal compact" onClick={() => onAnswer([ask], 'mi')}>
              Miles
            </button>
          </div>
        </div>
      ))}
      {unnamed.length > 0 && (
        <div className="file-question" role="group" aria-label="Files that name no sport">
          <p>
            <b>{unnamed.length === 1 ? 'Was this a run?' : 'Were these runs?'}</b>
          </p>
          <p className="muted small">
            {unnamed.length === 1 ? 'This file does' : `These ${unnamed.length} files do`} not say which sport it was. Until you say that it was a
            run, it is left out.
          </p>
          <ul className="plain-list">
            {unnamed.slice(0, MOST).map((ask) => (
              <li key={ask.id}>
                <span>
                  {ask.name}, {dayOf(ask.answers.run.runs[0])}
                </span>{' '}
                <button type="button" className="button tonal compact" onClick={() => onAnswer([ask], 'run')}>
                  It was a run
                  <span className="visually-hidden">: {ask.name}</span>
                </button>
              </li>
            ))}
          </ul>
          {unnamed.length > MOST && <p className="muted small">And {unnamed.length - MOST} more.</p>}
          {unnamed.length > 1 && (
            <button type="button" className="button tonal compact" onClick={() => onAnswer(unnamed, 'run')}>
              All {unnamed.length} were runs
            </button>
          )}
        </div>
      )}
    </>
  )
}

export default FileQuestions

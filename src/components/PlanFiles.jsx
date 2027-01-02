import { useId, useRef, useState } from 'react'
import { useHeldPlace } from '../lib/hooks.js'
import { readWords, skippedCount, skippedLines } from '../lib/planfill.js'
import { runsFromFiles } from '../lib/runfiles.js'
import FileQuestions from './FileQuestions.jsx'

/**
 * Fills in the past weeks from run files. `files` is what was read so far, or null, `counted` the runs in it that look like the runner's
 * own (counted.js), and `found` what it gives for the
 * weeks that are asked about. `needed` opens it, because the day in it has to be looked at. The files stay in the browser, and only what was read from them stays in the page.
 */
const PlanFiles = ({ needed, first, files, counted, found, started, fromPlan, problem, today, onStarted, onRead, onAnswer, onClear }) => {
  const id = useId()
  const input = useRef(null)
  const button = useRef(null)
  const [chosenOpen, setOpen] = useState(null)
  // Once it was opened for the day it stays open: somebody is still typing in it when the day fits.
  const [wasNeeded, setWasNeeded] = useState(needed)
  if (needed && !wasNeeded) setWasNeeded(true)
  const open = chosenOpen ?? (files !== null || needed || wasNeeded)
  const [reading, setReading] = useState(0)
  const [failed, setFailed] = useState(false)
  const box = useRef(null)
  const mark = useHeldPlace(reading > 0, box)
  const choose = async (event) => {
    const chosen = Array.from(event.target.files ?? [])
    // The same files can be chosen again.
    event.target.value = ''
    if (!chosen.length) return
    setFailed(false)
    setReading(chosen.length)
    // Whole, so that each recording is judged as on the page for a runner's own runs.
    const read = await runsFromFiles(chosen, { whole: true }).catch(() => null)
    mark()
    if (read) onRead(read)
    else setFailed(true)
    setReading(0)
  }
  const words = files && !reading ? readWords({ ...files, counted }, found, first) : null
  const skipped = words ? skippedLines(files.skipped) : []
  return (
    <div className="from-files" ref={box}>
      <button type="button" className="button tonal compact" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        Fill in from run files
      </button>
      <div className="files-panel" id={id} hidden={!open}>
        <p className="muted small">
          Choose files that your watch or running app exported:
          .fit, .tcx, .gpx, a .zip with these in it, the Activities.csv of Garmin Connect, or the activities.csv of a full export. They are read in your browser and never sent.
        </p>
        <div className="field">
          <label htmlFor={`${id}-day`}>The day week {first} started</label>
          <p className="hint" id={`${id}-hint`}>
            {fromPlan ? 'From your plan. Change it if you began on another day.' : 'Often a Monday. Each week is seven days from there.'}
          </p>
          <input
            id={`${id}-day`}
            className="input"
            type="date"
            max={today}
            value={started}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-hint${problem ? ` ${id}-error` : ''}`}
            onChange={(event) => onStarted(event.target.value)}
          />
          {problem && (
            <p className="field-error" id={`${id}-error`} role="alert">
              {problem}
            </p>
          )}
        </div>
        <div className="entry-actions">
          <button type="button" ref={button} className="button tonal compact" aria-disabled={reading > 0 || undefined} onClick={() => !reading && input.current.click()}>
            {files?.runs.length ? 'Add more files' : 'Choose files'}
          </button>
          {/* No `accept`: a phone that does not know an ending would not let the runner choose the file. */}
          <input ref={input} type="file" multiple aria-label="Run files" hidden onChange={choose} />
          {files && !reading && (
            <button type="button" className="link-button" onClick={() => {
                onClear()
                button.current.focus()
              }}>
              Remove the files
            </button>
          )}
        </div>
        <div className="files-read" role="status">
          {reading > 0 && <p>Reading {reading === 1 ? '1 file' : `${reading} files`}…</p>}
          {words?.lines.map((line, i) => (
            <p className={words.bad && !i ? 'files-none' : undefined} key={line}>
              {line}
            </p>
          ))}
          {skipped.length > 0 && <p>{skippedCount(files.skipped)}</p>}
        </div>
        {failed && (
          <p className="field-error" role="alert">
            We could not load the part of this site that reads run files. Check your connection and try again.
          </p>
        )}
        <FileQuestions
          asks={files && !reading ? files.asks : []}
          onAnswer={(...answer) => {
            onAnswer(...answer)
            button.current.focus()
          }}
        />
        {skipped.length > 0 && (
          <div className="files-skipped">
            <p>
              <b>Left out</b>
            </p>
            <ul className="plain-list small">
              {skipped.map(({ why, names }) => (
                <li key={why}>
                  <b>{names}:</b> {why}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

export default PlanFiles

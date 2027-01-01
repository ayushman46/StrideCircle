import { useId, useState } from 'react'
import { DAY_NAMES } from '../../shared/engine/plan-read.js'
import { formatDay } from '../lib/format.js'
import { FILE_NAME, lastDay, newReminderId, REMIND_HOUR, reminderDays, reminderFile } from '../lib/planremind.js'

const dayWords = (iso) => formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long' })

/** Hands a text to the browser as a file. It is made here, so nothing is asked of the server. */
function download(text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = FILE_NAME
  link.click()
  // Safari still reads it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** A weekly reminder for the runner's own calendar, for a plan that this browser keeps. `id` is null until the first one was made. */
const PlanReminder = ({ check, from, started, today, id, onId }) => {
  const dayId = useId()
  const aboutId = useId()
  const [weekday, setWeekday] = useState(6)
  // The days of the file that was made. With other days it is another file.
  const [made, setMade] = useState(null)
  const days = reminderDays({ check, from, started, today, weekday })
  if (!days) return null
  const { first, count, known } = days
  const which = `${first} ${count}`
  const make = () => {
    const own = id ?? newReminderId()
    if (!id) onId(own)
    download(reminderFile(days, { id: own, origin: window.location.origin }))
    setMade(which)
  }
  return (
    <section className="found reminder">
      <h3 className="title">A reminder in your calendar</h3>
      {!known && (
        <div className="field">
          <label htmlFor={dayId}>Your week ends on</label>
          <select id={dayId} className="input" value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
            {DAY_NAMES.map((name, pos) => (
              <option value={pos} key={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
      <p id={aboutId}>
        {count === 1
          ? `One reminder, on ${dayWords(first)} at ${REMIND_HOUR}:00.`
          : `${count} reminders, one a week at ${REMIND_HOUR}:00, from ${dayWords(first)} to ${dayWords(lastDay(days))}.`}{' '}
        There is none after the last week, when nothing is left to check.
      </p>
      <p className="muted small" id={`${aboutId}-where`}>
        Your plan is kept only in this browser. Open the reminder’s link here, on this device: anywhere else the page is
        empty. The reminder has no distances in it. To stop it, delete it in your calendar.
      </p>
      <div className="entry-actions">
        <button type="button" className="button tonal compact" aria-describedby={`${aboutId} ${aboutId}-where`} onClick={make}>
          Download the calendar file
        </button>
        <p className="saved" role="status">
          {made === which ? 'File made. Open it to add it to your calendar.' : ''}
        </p>
      </div>
    </section>
  )
}

export default PlanReminder

import { useId, useState } from 'react'
import { DAY_NAMES } from '../../shared/engine/plan-read.js'
import { formatDay } from '../lib/format.js'
import { newEventId, saveCalendar } from '../lib/icsfile.js'
import { FILE_NAME, lastDay, REMIND_HOUR, reminderDays, reminderFile } from '../lib/planremind.js'

const dayWords = (iso) => formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long' })

/** A weekly reminder for the runner's own calendar, for a plan that this browser keeps. `id` is null until the first one was made. `Title` is its heading, or null where the place has one. */
const PlanReminder = ({ check, from, started, today, id, onId, Title = 'h3' }) => {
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
    const own = id ?? newEventId()
    if (!id) onId(own)
    saveCalendar(reminderFile(days, { id: own, origin: window.location.origin }), FILE_NAME)
    setMade(which)
  }
  return (
    <section className={Title ? 'found reminder' : 'reminder'}>
      {Title && <Title className="title">A reminder each week</Title>}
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
        Your plan is kept only in this browser. Open the reminder’s link here, on this device: nowhere else does the front
        page know your plan. The reminder itself has no distances in it. To stop it, delete it in your calendar.
      </p>
      <div className="entry-actions">
        <button type="button" className="button tonal compact" aria-describedby={`${aboutId} ${aboutId}-where`} onClick={make}>
          Download the reminder
        </button>
        <p className="saved" role="status">
          {made === which ? 'File made. Open it to add it to your calendar.' : ''}
        </p>
      </div>
    </section>
  )
}

export default PlanReminder

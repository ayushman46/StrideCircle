import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import AiFacts from '../components/AiFacts.jsx'
import Choices from '../components/Choices.jsx'
import FormError from '../components/FormError.jsx'
import InjuriesForm from '../components/InjuriesForm.jsx'
import LongestForm from '../components/LongestForm.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import { areaName, brandName, raceName, RACES } from '../lib/constants.js'
import { formatAgo, formatClock, formatDay } from '../lib/format.js'
import { useNow, useTitle } from '../lib/hooks.js'
import {
  useDeleteEverything,
  useLogOut,
  useMe,
  useSaveAiChoice,
  useSaveProfile,
  useUnlink,
} from '../lib/queries.js'

const KEEP = [
  { value: 'keep', label: 'Keep my runs' },
  { value: 'delete', label: 'Delete its runs' },
]

const Watch = ({ connection }) => {
  const [runs, setRuns] = useState('keep')
  const now = useNow()
  const unlink = useUnlink()
  const name = brandName(connection.provider)

  return (
    <li>
      <div className="row-head">
        <h3>{name}</h3>
        <span className="muted small">
          {connection.needsReconnect
            ? 'Needs linking again'
            : connection.lastSyncAt
              ? `Last checked ${formatAgo(connection.lastSyncAt, now)}`
              : 'No runs received yet'}
        </span>
      </div>
      {connection.needsReconnect && (
        <Link className="text-link" to="/connect">
          Link {name} again
        </Link>
      )}
      <details className="drawer">
        <summary>Unlink {name}</summary>
        <div className="stack">
          <Choices
            legend={`What should happen to the runs from ${name}?`}
            options={KEEP}
            value={runs}
            onChange={setRuns}
            columns="two"
          />
          <FormError error={unlink.error} />
          <button
            type="button"
            className="button danger"
            disabled={unlink.isPending}
            onClick={() => unlink.mutate({ id: connection.id, runs })}
          >
            {runs === 'delete' ? `Unlink ${name} and delete its runs` : `Unlink ${name}`}
          </button>
        </div>
      </details>
    </li>
  )
}

/** One saved answer: what it says now, and the form that changes it. */
const Saved = ({ title, now, action, children }) => {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <div className="row-head">
        <h3>{title}</h3>
        <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Cancel' : action}
        </button>
      </div>
      {open ? children(() => setOpen(false)) : <p>{now}</p>}
    </li>
  )
}

const GOALS = [...RACES, { value: null, label: 'No race' }]

const Goal = ({ initial, onSaved }) => {
  const [goal, setGoal] = useState(initial ?? null)
  const save = useSaveProfile()
  return (
    <div className="stack">
      <Choices legend="Race you are aiming for" options={GOALS} value={goal} onChange={setGoal} />
      <FormError error={save.error} />
      <button
        type="button"
        className="button"
        disabled={save.isPending}
        onClick={() => save.mutate({ goalDistanceM: goal }, { onSuccess: onSaved })}
      >
        Save race goal
      </button>
    </div>
  )
}

const Answers = ({ profile }) => (
  <section className="section">
    <h2>Your answers</h2>
    <ul className="rows">
      <Saved
        title="Longest recent run"
        action="Change longest run"
        now={
          profile.declaredLongestKm
            ? `${profile.declaredLongestKm} km, around ${formatDay(profile.declaredLongestAt)}`
            : 'Not given'
        }
      >
        {(close) => <LongestForm initialKm={profile.declaredLongestKm ?? ''} onSaved={close} />}
      </Saved>
      <Saved
        title="Recent race"
        action="Change race time"
        now={
          profile.declaredRace
            ? `${raceName(profile.declaredRace.distanceM)} in ${formatClock(profile.declaredRace.timeSec)}, ${formatDay(profile.declaredRace.date)}`
            : 'Not given'
        }
      >
        {(close) => <RaceTimeForm initial={profile.declaredRace} onSaved={close} />}
      </Saved>
      <Saved
        title="Race goal"
        action="Change race goal"
        now={profile.goalDistanceM ? raceName(profile.goalDistanceM) : 'No race'}
      >
        {(close) => <Goal initial={profile.goalDistanceM} onSaved={close} />}
      </Saved>
      <Saved
        title="Past injuries"
        action="Change past injuries"
        now={profile.pastInjuries?.length ? profile.pastInjuries.map(areaName).join(', ') : 'None given'}
      >
        {(close) => <InjuriesForm initial={profile.pastInjuries ?? []} onSaved={close} />}
      </Saved>
    </ul>
  </section>
)

const AiChoice = ({ on }) => {
  const save = useSaveAiChoice()
  return (
    <section className="section">
      <h2>AI wording is {on ? 'on' : 'off'}</h2>
      <AiFacts />
      <FormError error={save.error} />
      <button type="button" className="button plain" disabled={save.isPending} onClick={() => save.mutate(!on)}>
        {on ? 'Turn off AI wording' : 'Turn on AI wording'}
      </button>
    </section>
  )
}

const DeleteEverything = () => {
  const id = useId()
  const [typed, setTyped] = useState('')
  const remove = useDeleteEverything()
  const armed = typed.trim() === 'DELETE'

  const submit = (event) => {
    event.preventDefault()
    if (!armed) return
    remove.mutate()
  }

  return (
    <details className="drawer">
      <summary>Delete everything</summary>
      <form className="stack" onSubmit={submit}>
        <p>
          This unlinks your watches and deletes your runs, check-ins, answers and past race ranges. It cannot be undone.
          Your runs stay in your watch brand’s own app.
        </p>
        <div className="field">
          <label htmlFor={id}>Type DELETE to confirm</label>
          <input
            id={id}
            className="input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck="false"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <FormError error={remove.error} />
        <button type="submit" className="button danger" disabled={!armed || remove.isPending}>
          Delete everything
        </button>
      </form>
    </details>
  )
}

const Settings = () => {
  useTitle('Settings')
  const { data: me } = useMe()
  const logOut = useLogOut()
  const profile = me.user?.profile ?? {}

  return (
    <div className="page">
      <h1>Settings</h1>
      <section className="section">
        <h2>Linked watches</h2>
        {me.connections.length > 0 ? (
          <ul className="rows">
            {me.connections.map((connection) => (
              <Watch key={connection.id} connection={connection} />
            ))}
          </ul>
        ) : (
          <p>{me.user?.isDemo ? 'This is a sample runner, so no watch is linked.' : 'No watch is linked.'}</p>
        )}
        <Link className="button plain" to="/connect">
          {me.connections.length ? 'Link another watch' : 'Link your watch'}
        </Link>
      </section>
      <Answers profile={profile} />
      <AiChoice on={Boolean(me.consents?.ai)} />
      <section className="section">
        <h2>Your data</h2>
        <p>The download is one file with everything we hold about you.</p>
        <a className="button plain" href="/api/export" download="stride-circle-data.json">
          Download my data
        </a>
        <DeleteEverything />
      </section>
      <section className="section">
        <h2>{me.user?.isDemo ? 'Leave the sample' : 'Log out'}</h2>
        <p>
          {me.user?.isDemo
            ? 'This closes the sample runner on this device.'
            : 'Your runs stay saved. To come back, link the same watch account again.'}
        </p>
        <FormError error={logOut.error} />
        <button
          type="button"
          className="button plain"
          disabled={logOut.isPending}
          onClick={() => logOut.mutate()}
        >
          {me.user?.isDemo ? 'Leave the sample' : 'Log out'}
        </button>
      </section>
    </div>
  )
}

export default Settings

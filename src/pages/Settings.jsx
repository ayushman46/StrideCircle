import { useId, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import AiFacts from '../components/AiFacts.jsx'
import Choices from '../components/Choices.jsx'
import Drawer from '../components/Drawer.jsx'
import FormError from '../components/FormError.jsx'
import InjuriesForm from '../components/InjuriesForm.jsx'
import LongestForm from '../components/LongestForm.jsx'
import HealthData from '../components/HealthData.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import Unconfirmed from '../components/Unconfirmed.jsx'
import { renewals } from '../lib/account.js'
import { waysIn } from '../lib/access.js'
import { areaName, brandName, raceName, RACES } from '../lib/constants.js'
import { formatAgo, formatClock, formatDay } from '../lib/format.js'
import { useFocusOnChange, useNow, useTitle } from '../lib/hooks.js'
import {
  useAgree,
  useDeleteEverything,
  useLogOut,
  useMe,
  useSaveAiChoice,
  useSaveProfile,
  useUnlink,
} from '../lib/queries.js'
import '../styles/pages/settings.css'

const KEEP = [
  { value: 'keep', label: 'Keep my runs' },
  { value: 'delete', label: 'Delete its runs' },
]

const Watch = ({ connection, onUnlinked }) => {
  const [runs, setRuns] = useState('keep')
  const now = useNow()
  const unlink = useUnlink({ onDone: onUnlinked })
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
              : 'Nothing received yet'}
        </span>
      </div>
      {connection.needsReconnect && (
        <Link className="text-link" to="/connect">
          Link {name} again
        </Link>
      )}
      <Drawer label={`Unlink ${name}`}>
        <div className="stack">
          <Choices
            legend={`What should happen to the runs from ${name}?`}
            options={KEEP}
            value={runs}
            onChange={setRuns}
            columns="two"
          />
          <p>
            {runs === 'keep'
              ? `Your ${name} runs stay here. We also keep a record of the watch account they came from, so you can sign back in later by linking it again.`
              : `Every ${name} run stored here is deleted, with the sleep it sent and the race ranges worked out from those runs. This cannot be undone. Your check-ins stay, and the runs stay in the ${name} app. We keep a record of the watch account only if it is your last way to sign back in.`}
          </p>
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
      </Drawer>
    </li>
  )
}

/** One saved answer: what it says now, and the form that changes it. */
const Saved = ({ title, now, action, children }) => {
  const [open, setOpen] = useState(false)
  const toggle = useFocusOnChange(open)
  return (
    <li>
      <div className="row-head">
        <h3>{title}</h3>
        <button ref={toggle} type="button" className="link-button" onClick={() => setOpen(!open)}>
          {open ? 'Cancel' : action}
          {open && <span className="visually-hidden">: {action.toLowerCase()}</span>}
        </button>
      </div>
      {open ? children(() => setOpen(false)) : <p>{now}</p>}
    </li>
  )
}

/** Takes back a saved answer, for one typed in by mistake. */
const Forget = ({ patch, label, onSaved }) => {
  const save = useSaveProfile()
  return (
    <>
      <button
        type="button"
        className="link-button"
        disabled={save.isPending}
        onClick={() => save.mutate(patch, { onSuccess: onSaved })}
      >
        {label}
      </button>
      <FormError error={save.error} />
    </>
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
        {(close) => (
          <LongestForm initialKm={profile.declaredLongestKm} initialAt={profile.declaredLongestAt} onSaved={close}>
            {profile.declaredLongestKm && (
              <Forget patch={{ declaredLongestKm: null }} label="Remove this answer" onSaved={close} />
            )}
          </LongestForm>
        )}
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
        {(close) => (
          <RaceTimeForm initial={profile.declaredRace} onSaved={close}>
            {profile.declaredRace && (
              <Forget patch={{ declaredRace: null }} label="Remove this race" onSaved={close} />
            )}
          </RaceTimeForm>
        )}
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

const StorageRenewal = () => {
  const agree = useAgree()
  return (
    <section className="section">
      <h2>We changed what you agree to</h2>
      <p>
        Stride Circle stores your runs, heart rate, sleep and what you say about pain and injuries. This is health data. It
        is used only to work out your answers. We fetch no new runs until you agree.
      </p>
      <HealthData />
      <FormError error={agree.error} />
      <button type="button" className="button" disabled={agree.isPending} onClick={() => agree.mutate()}>
        I agree
      </button>
    </section>
  )
}

const AiChoice = ({ on, changed }) => {
  const save = useSaveAiChoice()
  return (
    <section className="section">
      <h2>AI wording is {on ? 'on' : 'off'}</h2>
      {changed && <p>You had it on. This text has changed since, so please choose again.</p>}
      <AiFacts />
      <FormError error={save.error} />
      <div className="actions">
        <button type="button" className="button plain" disabled={save.isPending} onClick={() => save.mutate(!on)}>
          {on ? 'Turn off AI wording' : 'Turn on AI wording'}
        </button>
        {changed && (
          <button type="button" className="link-button" disabled={save.isPending} onClick={() => save.mutate(false)}>
            Leave it off
          </button>
        )}
      </div>
    </section>
  )
}

const DeleteEverything = () => {
  const id = useId()
  const [typed, setTyped] = useState('')
  const remove = useDeleteEverything()
  const open = useLocation().hash === '#delete'
  const armed = typed.trim() === 'DELETE'

  const submit = (event) => {
    event.preventDefault()
    if (!armed) return
    remove.mutate()
  }

  return (
    <Drawer label="Delete everything" id="delete" open={open}>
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
    </Drawer>
  )
}

const Settings = () => {
  useTitle('Settings')
  const { data: me } = useMe()
  const logOut = useLogOut()
  const profile = me.user?.profile ?? {}
  const linked = me.connections.length
  const watches = useFocusOnChange(linked)
  const [unconfirmed, setUnconfirmed] = useState([])
  const asked = renewals(me)
  const leaving = me.user?.isDemo
    ? 'This closes the sample runner on this device. You cannot come back to it, but you can open a new one.'
    : linked
      ? 'Your runs stay saved. To come back, link the same watch account again.'
      : 'Your answers and any runs you kept stay saved. To come back, link again a watch whose runs you kept. If you kept none, link the last watch you unlinked.'

  return (
    <div className="page settings-page">
      <h1>Settings</h1>
      {asked.includes('storage') && <StorageRenewal />}
      <section className="section">
        <h2 ref={watches} tabIndex={-1}>
          Linked watches
        </h2>
        <div role="status">
          <Unconfirmed brands={unconfirmed} />
        </div>
        {linked > 0 ? (
          <ul className="rows">
            {me.connections.map((connection) => (
              <Watch
                key={connection.id}
                connection={connection}
                onUnlinked={(result) => setUnconfirmed(result.unconfirmed ?? [])}
              />
            ))}
          </ul>
        ) : (
          <p>{me.user?.isDemo ? 'This is a sample runner, so no watch is linked.' : 'No watch is linked.'}</p>
        )}
        {waysIn(me).linkingOpen && (
          <Link className="button plain" to="/connect">
            {linked ? 'Link another watch' : 'Link your watch'}
          </Link>
        )}
      </section>
      <Answers profile={profile} />
      <AiChoice on={Boolean(me.consents?.ai)} changed={asked.includes('ai')} />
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
        <p>{leaving}</p>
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

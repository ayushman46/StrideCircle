import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AiFacts from '../components/AiFacts.jsx'
import FormError from '../components/FormError.jsx'
import InjuriesForm from '../components/InjuriesForm.jsx'
import LongestForm from '../components/LongestForm.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import { useTitle } from '../lib/hooks.js'
import { useMe, useSaveAiChoice, useSaveProfile } from '../lib/queries.js'
import '../styles/pages/welcome.css'

const STEPS = [
  { title: 'How far have you run lately?', why: 'This sets how far is safe today. Your watch may not send older runs.' },
  { title: 'Any recent race?', why: 'A finish time from the past 90 days lets us give you an honest range.' },
  { title: 'Any past injuries?', why: 'If you had one, we remind you to leave some room below the limit. It does not change any number.' },
  { title: 'Would you like AI wording?', why: 'This is off unless you turn it on. Everything works without it.' },
]

const AiStep = ({ on, onDone }) => {
  const save = useSaveAiChoice()
  return (
    <div className="stack">
      <AiFacts />
      <FormError error={save.error} />
      <div className="actions">
        <button
          type="button"
          className="button plain"
          disabled={save.isPending}
          onClick={() => save.mutate(!on, { onSuccess: onDone })}
        >
          {on ? 'Turn off AI wording' : 'Turn on AI wording'}
        </button>
        <button type="button" className="button" disabled={save.isPending} onClick={onDone}>
          {on ? 'Leave it on and finish' : 'Leave it off and finish'}
        </button>
      </div>
    </div>
  )
}

const Welcome = () => {
  useTitle('Welcome')
  const [step, setStep] = useState(0)
  const heading = useRef(null)
  const moved = useRef(false)
  const navigate = useNavigate()
  const { data: me } = useMe()
  const saveProfile = useSaveProfile()
  const profile = me?.user?.profile ?? {}
  const { title, why } = STEPS[step]

  useEffect(() => {
    if (!moved.current) return
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [step])

  // Saving one answer unchanged records that these questions were seen, so they are not asked again. An empty save
  // carries only the time zone, and the server does not count that.
  const finish = () => {
    if (!me?.onboarded) saveProfile.mutate({ planWanted: profile.planWanted ?? false })
    navigate('/today')
  }
  const next = () => {
    moved.current = true
    if (step === STEPS.length - 1) finish()
    else setStep(step + 1)
  }
  const skip = (
    <button type="button" className="link-button" onClick={next}>
      Skip
    </button>
  )

  return (
    <div className="page welcome-page">
      {step === 0 && <p className="notice">{me?.connections?.length ? 'Your watch is linked. ' : ''}Four short questions, and you can skip any of them.</p>}
      <p className="step-count">
        Question {step + 1} of {STEPS.length}
      </p>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      <p className="lead">{why}</p>
      <div className="section quiet">
        {step === 0 && (
          <LongestForm
            initialKm={profile.declaredLongestKm}
            initialAt={profile.declaredLongestAt}
            submitLabel="Save and continue"
            onSaved={next}
          >
            {skip}
          </LongestForm>
        )}
        {step === 1 && (
          <RaceTimeForm initial={profile.declaredRace} submitLabel="Save and continue" onSaved={next}>
            {skip}
          </RaceTimeForm>
        )}
        {step === 2 && (
          <InjuriesForm initial={profile.pastInjuries} submitLabel="Save and continue" onSaved={next}>
            {skip}
          </InjuriesForm>
        )}
        {step === 3 && <AiStep on={Boolean(me?.consents?.ai)} onDone={next} />}
      </div>
      <p>
        <button type="button" className="link-button" onClick={finish}>
          Skip the rest and open Today
        </button>
      </p>
    </div>
  )
}

export default Welcome

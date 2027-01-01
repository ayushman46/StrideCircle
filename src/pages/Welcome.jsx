import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Arrow, GlyphTick } from '../components/icons.jsx'
import InjuriesForm from '../components/InjuriesForm.jsx'
import LongestForm from '../components/LongestForm.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import { useTitle } from '../lib/hooks.js'
import { useMe, useSaveProfile } from '../lib/queries.js'
import '../styles/pages/welcome.css'

const STEPS = [
  { title: 'How far have you run lately?', why: 'This sets your limit for today. Your watch may not send older runs.' },
  { title: 'Any recent race?', why: 'A finish time from the past 90 days lets us give you an honest range.' },
  { title: 'Any past injuries?', why: 'If you had one, we remind you to leave some room below the limit. It does not change any number.' },
]

const LEFT = ['Two more after this one.', 'One more after this one.', 'This is the last one.']

/** Where this question is among the three, for the eye. The words beside it say the same. */
const Progress = ({ step }) => (
  <span className="progress" aria-hidden="true">
    {STEPS.map((item, index) => (
      <span key={item.title} className={index <= step ? 'done' : undefined} />
    ))}
  </span>
)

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

  const linked = Boolean(me?.connections?.length)

  return (
    <div className="page welcome-page">
      <div className="question-side">
        {step === 0 && (
          <p className="hello">
            {linked && (
              <span className="glyph small">
                <GlyphTick />
              </span>
            )}
            <span>{linked ? 'Your watch is linked. ' : ''}Three short questions, and you can skip any of them.</span>
          </p>
        )}
        <p className="eyebrow step-label">
          <Progress step={step} />
          Question {step + 1} of {STEPS.length}
        </p>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p className="lead">{why}</p>
        <p className="left small muted">{LEFT[step]}</p>
      </div>
      <div className="card" key={step}>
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
          <InjuriesForm initial={profile.pastInjuries} submitLabel="Save and finish" onSaved={next}>
            {skip}
          </InjuriesForm>
        )}
      </div>
      <p className="skip-rest">
        <button type="button" className="link-button" onClick={finish}>
          Skip the rest and open Today
          <Arrow />
        </button>
      </p>
    </div>
  )
}

export default Welcome

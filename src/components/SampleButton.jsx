import { useNavigate } from 'react-router-dom'
import { useStartSample } from '../lib/queries.js'
import FormError from './FormError.jsx'

const SampleButton = () => {
  const navigate = useNavigate()
  const start = useStartSample({ onReady: () => navigate('/today') })
  return (
    <>
      <button type="button" className="button plain" disabled={start.isPending} onClick={() => start.mutate()}>
        Try a sample runner
      </button>
      <FormError error={start.error} />
    </>
  )
}

export default SampleButton

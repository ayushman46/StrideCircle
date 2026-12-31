import { useNavigate } from 'react-router-dom'
import { useStartSample } from '../lib/queries.js'
import FormError from './FormError.jsx'

/** `look` is the button's class: the main button, the tonal second choice, or one of the pair on the pine panel. */
const SampleButton = ({ look = 'button tonal' }) => {
  const navigate = useNavigate()
  const start = useStartSample({ onReady: () => navigate('/today') })
  return (
    <>
      <button type="button" className={look} disabled={start.isPending} onClick={() => start.mutate()}>
        {start.isPending ? 'Opening the sample runner' : 'Try a sample runner'}
      </button>
      <FormError error={start.error} />
    </>
  )
}

export default SampleButton

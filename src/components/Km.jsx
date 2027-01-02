import { formatKm } from '../lib/format.js'

/** "6.5 km" with the figure strong and the unit smaller and quieter. The words are those of formatKm. */
const Km = ({ m, className = 'km' }) => {
  const [figure, unit] = formatKm(m).split(' ')
  return (
    <span className={className}>
      {figure} <span className="unit">{unit}</span>
    </span>
  )
}

export default Km

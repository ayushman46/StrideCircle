import { sourcesOf } from '../lib/sources.js'

/** Who the data behind a run comes from, where their terms ask us to say so. */
const Sources = ({ run, weather = true }) => {
  const { brand, openMeteo } = sourcesOf(run)
  if (!brand && !(openMeteo && weather)) return null
  return (
    <p className="sources small muted">
      {brand && <span>Run data by {brand}</span>}
      {openMeteo && weather && (
        <span>
          Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a>
        </span>
      )}
    </p>
  )
}

export default Sources

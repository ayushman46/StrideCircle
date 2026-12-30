// Small landscapes. Decoration only: the words beside them carry everything they show.

/** Night over the hills, across the top of an answer card when the answer is to rest. */
export const RestScene = () => (
  <div className="scene night rest-scene" aria-hidden="true">
    <span className="moon" />
    <span className="hill far" />
    <span className="hill near" />
  </div>
)

// A sun's width in px for a temperature in °C: 15 °C is a small sun, 31 °C a big one, and it never disappears.
const sunRadius = (degrees) => Math.min(52, Math.max(5, degrees * 1.31))
const degreesIn = (value) => {
  const found = /-?\d+(?:\.\d+)?/.exec(String(value))
  return found ? Number(found[0]) : null
}

/**
 * Heat: two suns over the hills, each drawn to its temperature, with the two figures under them. `numbers` are the
 * heat reason's own two figures, as the engine labels them: this run first, the usual second.
 */
export const HeatScene = ({ numbers }) => {
  const [now, usual] = numbers ?? []
  const hot = degreesIn(now?.value)
  const mild = degreesIn(usual?.value)
  if (hot === null || mild === null) return null
  return (
    <div className="heat">
      <div className="scene heat-scene" aria-hidden="true">
        <svg focusable="false">
          <circle className="sun-disc" cx="25%" cy={114 - sunRadius(hot)} r={sunRadius(hot)} />
          <circle className="sun-disc pale" cx="75%" cy={114 - sunRadius(mild)} r={sunRadius(mild)} />
        </svg>
        <span className="hill far" />
        <span className="hill near" />
      </div>
      <dl className="pair">
        {[now, usual].map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

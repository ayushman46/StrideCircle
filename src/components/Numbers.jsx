import { Chevron } from './icons.jsx'

/** The numbers behind an answer: the full-width row at the foot of an answer card. */
const Numbers = ({ numbers, label = 'Show the numbers', children }) => {
  if (!numbers?.length) return null
  return (
    <details className="numbers">
      <summary>
        {label}
        <Chevron />
      </summary>
      <div className="numbers-body">
        <dl className="figures">
          {numbers.map(({ label: name, value }, index) => (
            <div key={`${name}-${index}`}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {children}
      </div>
    </details>
  )
}

export default Numbers

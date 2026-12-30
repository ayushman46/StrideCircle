const Numbers = ({ numbers, label = 'Show the numbers', children }) => {
  if (!numbers?.length) return null
  return (
    <details className="drawer">
      <summary>{label}</summary>
      <dl className="numbers">
        {numbers.map(({ label: name, value }, index) => (
          <div key={`${name}-${index}`}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </details>
  )
}

export default Numbers

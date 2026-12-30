import { brandList } from '../lib/account.js'

/** For a brand that did not answer when we ended our access. Our key is gone either way. */
const Unconfirmed = ({ brands }) => {
  const names = brandList(brands)
  if (!names) return null
  const many = names.includes(' and ')
  return (
    <p>
      <strong>One more step:</strong> {names} did not confirm that our access has ended. We have deleted our{' '}
      {many ? 'keys' : 'key'}, so we cannot fetch runs any more. To be sure, open the {names} {many ? 'apps' : 'app'} and
      remove Stride Circle from the connected apps.
    </p>
  )
}

export default Unconfirmed

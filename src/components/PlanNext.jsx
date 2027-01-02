import { GUIDE_IS } from '../lib/plancheck.js'
import { glue } from '../lib/words.js'

/**
 * The next long run of a shared plan, and what to do about it. Every sentence is from src/lib/plannext.js. `children` are the ways to all the
 * rest of the check, which is never far from a line that says "It fits".
 */
const PlanNext = ({ next, Title = 'h2', headRef, children }) => (
  <div className={`plan-next ${next.state}`}>
    <Title className="voice second" ref={headRef} tabIndex={headRef ? -1 : undefined}>
      {glue(next.headline)}
    </Title>
    {next.first.map((line) => <p key={line}>{glue(line)}</p>)}
    {next.numbers && <p className="next-numbers">{glue(next.numbers)}</p>}
    {next.ill && <p>{next.ill}</p>}
    <p><b>{glue(next.act)}</b></p>
    {next.lines.map((line) => <p key={line}>{glue(line)}</p>)}
    {next.later && <p className="next-later">{glue(next.later)}</p>}
    <p className="muted small">{next.numbers && `${next.against} ${glue(GUIDE_IS)}`}{!next.ill && ' If something hurts, do not go by this page.'}</p>
    {next.assumed && <p>{next.assumed}</p>}
    {children}
  </div>
)

export default PlanNext

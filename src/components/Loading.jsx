/**
 * Holds the space of an answer while it loads, so nothing jumps when it arrives.
 * With a `question` it is the card of that answer, already in place (`lane` adds room for its drawing, `wide` puts
 * it where a page with an aside will put it, `head` is whatever the page shows above its first card). Without one,
 * nothing is known about the page yet: it stays blank unless the wait is long enough to notice.
 */
const Loading = ({ lane = false, wide = false, head = null, question }) => {
  const card = (
    <div className={question ? 'card answer' : 'card answer hold-late'} aria-hidden="true">
      <div className="answer-head">
        <p className="eyebrow">{question ?? '\u00a0'}</p>
        <p className="voice hold">
          <span>Working out your answer now</span>
        </p>
      </div>
      {lane && <div className="hold-lane" />}
      <p className="hold">
        <span>The reason goes here, in a sentence or two, with the numbers underneath it.</span>
      </p>
    </div>
  )
  return (
    <div className={wide ? 'page wide' : 'page'} aria-busy="true">
      <p className="visually-hidden" role="status">
        Loading
      </p>
      {head}
      {wide ? <div className="column">{card}</div> : card}
    </div>
  )
}

export default Loading

// Holds the space of an answer while it loads, so nothing jumps when it arrives.
const Loading = ({ lane = false, question }) => (
  <div className="page" aria-busy="true">
    <p className="visually-hidden" role="status">
      Loading
    </p>
    <div aria-hidden="true">
      <p className="question">{question ?? '\u00a0'}</p>
      <p className="answer-line hold">
        <span>Working out your answer now</span>
      </p>
      {lane && <div className="hold-lane" />}
      <p className="answer-detail hold">
        <span>The reason goes here, in a sentence or two, with the numbers underneath it.</span>
      </p>
    </div>
  </div>
)

export default Loading

const AiFacts = () => (
  <>
    <p>
      Code works out every number and writes every answer. If you turn this on, an AI model can reword the
      explanation of a run when you ask for it. The numbers stay the same.
    </p>
    <ul className="plain-list">
      <li>
        <strong>Sent to Groq, the AI provider:</strong> our finished explanation of that run: its distance, how far its
        pace was from your usual, and the reasons our code found, such as heat, hills, effort or sleep. The
        reasons can include your average heart rate, how long you slept and how hard you said the run felt.
      </li>
      <li>
        <strong>Not sent:</strong> your name, your account, your location, your notes, your route or the date.
      </li>
      <li>
        <strong>Garmin runs:</strong> AI wording is not available for them yet. An explanation that uses a Garmin run is not sent.
      </li>
    </ul>
  </>
)

export default AiFacts

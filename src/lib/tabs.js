// Tells the other open tabs of this browser to ask for their answers again. The message says only that: not what
// changed, and nothing about the runner. A browser without BroadcastChannel has the timer and the look on return.
const NAME = 'stride-circle'
const AGAIN = 'ask again'
let channel = null

export const tellTabs = () => channel?.postMessage(AGAIN)

/** Calls `askAgain` when another tab said so. Not while this page lies in the browser's memory: then `pageshow` asks. */
export function hearTabs(askAgain) {
  if (typeof BroadcastChannel !== 'function') return
  const open = () => {
    channel = new BroadcastChannel(NAME)
    channel.onmessage = ({ data }) => data === AGAIN && askAgain()
  }
  open()
  // An open channel can keep a browser from holding the page for Back and Forward.
  window.addEventListener('pagehide', () => {
    channel?.close()
    channel = null
  })
  window.addEventListener('pageshow', () => {
    if (!channel) open()
  })
}

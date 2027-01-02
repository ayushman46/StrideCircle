// Reads run files beside the page (see runfiles.js). Nothing here asks the network for anything but this site's own readers.
import { LIMITS, readRunFiles } from './read.js'

self.onmessage = async ({ data: { chosen, whole } }) => {
  self.postMessage(await readRunFiles(chosen, LIMITS, whole).catch(() => null))
}

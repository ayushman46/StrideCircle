// Reads runs from files that a watch or a running site exported. It happens here, in the browser: no file, and nothing
// read from one, is sent or kept. The readers are fetched only when a runner has chosen files.

/** The endings these files have. A phone may not know them, so the file input of Plan check has no `accept`. */
export const RUN_FILE_TYPES = '.fit,.tcx,.gpx,.csv,.gz,.zip'

/**
 * `files` is a FileList or a list of File objects. Gives
 *   runs     [{ startAt, utcOffsetMin or null, distanceM, movingSec or null, source }], the earliest first. `source` is the
 *            name of the file. `fromPoints` is there and true when the distance was worked out from the points of a GPX file. A run that is in two files is there once, and is not listed under `skipped`.
 *   skipped  [{ name, why }], `why` being a sentence for the runner. A file can be read in part and still be listed here.
 * It never throws because of what is in a file, only when the site's own scripts could not be fetched (offline).
 */
export async function runsFromFiles(files) {
  const chosen = Array.from(files ?? []) // before any waiting: a form that is cleared empties its FileList
  if (!chosen.length) return { runs: [], skipped: [] }
  const { readRunFiles } = await import('./runfiles/read.js')
  return readRunFiles(chosen)
}

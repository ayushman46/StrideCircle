import { test } from './fixtures.js'

/**
 * Marks a bug that is not fixed yet. Call it right before the check that shows the bug: anything that goes wrong
 * earlier still fails the test. Once the bug is fixed the test turns red, until this call is taken out.
 */
export const knownBug = (reason) => test.fail(true, reason)

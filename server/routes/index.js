import { accountRoutes } from './account.js'
import { answerRoutes } from './answers.js'
import { checkInRoutes } from './checkins.js'
import { connectRoutes } from './connect.js'
import { demoRoutes } from './demo.js'
import { runRoutes } from './runs.js'
import { statusRoutes } from './status.js'
import { systemRoutes } from './system.js'

/**
 * [method, path, handler, options]
 * auth: 'required' (default), 'optional' or 'none'. anyOrigin: skip the same-origin check.
 * head: false when a GET does something and must not answer HEAD. bodyLimit: bytes.
 */
export const routes = [
  ...accountRoutes, ...connectRoutes, ...demoRoutes, ...runRoutes, ...answerRoutes, ...checkInRoutes, ...systemRoutes, ...statusRoutes,
]

import { UNNAMED_HOST } from '../../shared/host.js'

/** Who runs the website. Known when the pages are built: see vite.config.js. */
export const HOST = import.meta.env.HOSTED_BY || UNNAMED_HOST

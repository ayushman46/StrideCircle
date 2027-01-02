const RUNNING = new Set([
  'run', 'running', 'trailrun', 'trailrunning', 'virtualrun', 'virtualrunning', 'treadmillrun', 'treadmillrunning', 'treadmill',
  'trackrun', 'trackrunning', 'streetrunning', 'roadrunning', 'indoorrun', 'indoorrunning', 'ultrarun', 'ultrarunning',
])

/** Whether the name of a sport, such as "Trail Run" or "trail_running", is a kind of running. */
export const isRunning = (name) => RUNNING.has(name.toLowerCase().replace(/[\s_-]/g, ''))

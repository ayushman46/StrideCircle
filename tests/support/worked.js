/** Milliseconds of work this process has done. Not the clock: that also counts the time another program had the processor. */
export const worked = () => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
}

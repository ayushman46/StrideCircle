/**
 * What a visitor can do from here. `sampleOnly` is a site that is online before watches can be linked: the sample
 * runner is all there is, so it leads. Without that flag linking leads and the sample is the second choice.
 */
export function waysIn(me) {
  const linkingOpen = me?.sampleOnly !== true
  if (me?.user) return { linkingOpen, main: 'today', other: null }
  if (!linkingOpen) return { linkingOpen, main: 'sample', other: 'link' }
  return { linkingOpen, main: 'link', other: me?.demoAvailable ? 'sample' : null }
}

import { lazy } from 'react'

const load = () => import('../pages/Landing.jsx')

/** The front page as App.jsx draws it: fetched when it is needed, like every page, unless it was made ready before. */
export const landing = { Page: lazy(load) }

/**
 * For a front page that already stands in the HTML: its script is fetched before React takes the page over. A page that
 * is still loading at that moment is thrown away and drawn anew as soon as anything around it changes, such as the
 * account's answer, and a number the visitor has typed by then goes with it. When the script cannot be fetched, the
 * page is drawn as any other, which says so.
 */
export const readyLanding = async () => {
  try {
    landing.Page = (await load()).default
  } catch {
    // The page's own boundary tells the visitor.
  }
}

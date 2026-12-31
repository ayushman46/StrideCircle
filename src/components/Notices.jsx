import { unreadNotices } from '../lib/account.js'
import { formatDay } from '../lib/format.js'
import { useMe, useReadNotice } from '../lib/queries.js'
import Button from './Button.jsx'
import Drawer from './Drawer.jsx'
import FormError from './FormError.jsx'

/** What a message says and the button that marks it as read. The title stands above this, or is the row that opens it. */
const NoticeBody = ({ notice, onRead }) => {
  const read = useReadNotice({ onRead })
  return (
    <>
      {notice.at && <p className="muted small">{formatDay(notice.at)}</p>}
      {String(notice.body ?? '').split(/\n+/).filter(Boolean).map((line, index) => (
        <p key={index}>{line}</p>
      ))}
      <FormError error={read.error} />
      <Button className="button tonal" busy={read.isPending} onClick={() => read.mutate(notice.id)}>
        I have read this
      </Button>
    </>
  )
}

/**
 * Messages the runner must see, above every page until each one is marked as read. The first is shown whole. Any
 * others wait under it as one row each, their titles in view, so that the answer of the page stays on the first
 * screen of a phone. What a page says about pain or rest is part of that page and is never one of these.
 */
const Notices = ({ onRead }) => {
  const { data: me } = useMe()
  const [first, ...rest] = unreadNotices(me)
  return (
    <div className="notices" role="alert">
      {first && (
        <div className="notice warn" key={first.id}>
          <p className="notice-title">
            <strong>{first.title}</strong>
          </p>
          <NoticeBody notice={first} onRead={onRead} />
        </div>
      )}
      {rest.length > 0 && (
        <div className="notice warn folded">
          {rest.map((notice) => (
            <Drawer label={notice.title} key={notice.id}>
              <NoticeBody notice={notice} onRead={onRead} />
            </Drawer>
          ))}
        </div>
      )}
    </div>
  )
}

export default Notices

import { unreadNotices } from '../lib/account.js'
import { formatDay } from '../lib/format.js'
import { useMe, useReadNotice } from '../lib/queries.js'
import Button from './Button.jsx'
import FormError from './FormError.jsx'

const Notice = ({ notice, onRead }) => {
  const read = useReadNotice({ onRead })
  return (
    <div className="notice warn">
      <p className="notice-title">
        <strong>{notice.title}</strong>
      </p>
      {notice.at && <p className="muted small">{formatDay(notice.at)}</p>}
      {String(notice.body ?? '').split(/\n+/).filter(Boolean).map((line, index) => (
        <p key={index}>{line}</p>
      ))}
      <FormError error={read.error} />
      <Button className="button tonal" busy={read.isPending} onClick={() => read.mutate(notice.id)}>
        I have read this
      </Button>
    </div>
  )
}

/** Messages the runner must see, above every page until each one is marked as read. */
const Notices = ({ onRead }) => {
  const { data: me } = useMe()
  const notices = unreadNotices(me)
  return (
    <div className="notices" role="alert">
      {notices.map((notice) => (
        <Notice key={notice.id} notice={notice} onRead={onRead} />
      ))}
    </div>
  )
}

export default Notices

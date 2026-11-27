import { useMemo, useState } from 'react'
import {
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { formatNotificationTime } from '../../services/firebase/notificationService.js'

export default function NotificationModal({
  notifications = [],
  onClose,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onNavigate,
}) {
  const [currentTime] = useState(() => Date.now())
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [readFilter, setReadFilter] = useState('all')

  const filtered = useMemo(() => {
    return notifications.filter((item) => {
      const isUnread = !item.read && !item.isRead
      if (readFilter === 'unread' && !isUnread) return false
      if (readFilter === 'read' && isUnread) return false
      if (typeFilter !== 'all' && item.type !== typeFilter) return false

      if (search.trim()) {
        const query = search.toLowerCase()
        const titleMatch = (item.title || '').toLowerCase().includes(query)
        const msgMatch = (item.message || item.text || '').toLowerCase().includes(query)
        return titleMatch || msgMatch
      }
      return true
    })
  }, [notifications, search, typeFilter, readFilter])

  const unreadCount = useMemo(() => {
    return notifications.filter((n) => !n.read && !n.isRead).length
  }, [notifications])

  return (
    <div className="notification-modal-overlay" onClick={onClose}>
      <div className="notification-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="notification-modal__header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: 'rgba(41, 72, 59, 0.1)',
                display: 'grid',
                placeItems: 'center',
                color: 'var(--forest)',
              }}
            >
              <Bell size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700 }}>Notification Center</h2>
              <small style={{ color: 'var(--text-muted)' }}>
                {notifications.length} total alert{notifications.length === 1 ? '' : 's'} · {unreadCount} unread
              </small>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {unreadCount > 0 && (
              <button
                type="button"
                className="secondary-button"
                style={{ padding: '6px 12px', fontSize: '12.5px', gap: '6px' }}
                onClick={onMarkAllRead}
              >
                <CheckCheck size={15} /> Mark all as read
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Close notifications modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="notification-modal__toolbar">
          <div style={{ position: 'relative', flex: 1, maxWidth: '280px' }}>
            <Search
              size={15}
              style={{ position: 'absolute', left: '10px', top: '10px', color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              placeholder="Filter by keyword…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                width: '100%',
                padding: '6px 10px 6px 32px',
                borderRadius: '8px',
                border: '1px solid var(--border-line)',
                background: 'var(--surface)',
                color: 'var(--text-main)',
                fontSize: '13px',
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-line)',
                background: 'var(--surface)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
              }}
            >
              <option value="all">All Types</option>
              <option value="assignment">Assignments</option>
              <option value="survey_submitted">Surveys</option>
              <option value="survey_approved">Approvals</option>
              <option value="project">Projects</option>
              <option value="department">Departments</option>
              <option value="alert">Alerts</option>
              <option value="system">System</option>
            </select>

            <select
              value={readFilter}
              onChange={(e) => setReadFilter(e.target.value)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border-line)',
                background: 'var(--surface)',
                color: 'var(--text-main)',
                fontSize: '12.5px',
              }}
            >
              <option value="all">All Status</option>
              <option value="unread">Unread Only</option>
              <option value="read">Read Only</option>
            </select>
          </div>
        </div>

        {/* Body List */}
        <div className="notification-modal__body">
          {filtered.length === 0 ? (
            <div className="notification-popover__empty" style={{ padding: '48px 16px' }}>
              <CheckCircle2 size={36} />
              <p style={{ marginTop: '10px', fontSize: '15px' }}>No notifications found</p>
              <small style={{ color: 'var(--text-muted)' }}>
                {search || typeFilter !== 'all' || readFilter !== 'all'
                  ? 'No notifications match the active filter criteria.'
                  : 'You have no persistent notifications at this time.'}
              </small>
            </div>
          ) : (
            filtered.map((item) => {
              const isUnread = !item.read && !item.isRead
              const dotColor =
                item.type === 'asset_alert' || item.type === 'alert'
                  ? '#dc2626'
                  : item.type === 'survey_approved' || item.type === 'project'
                    ? '#16a34a'
                    : '#d97706'

              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '14px',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    background: isUnread ? 'rgba(41, 72, 59, 0.05)' : 'var(--surface)',
                    border: '1px solid',
                    borderColor: isUnread ? 'rgba(41, 72, 59, 0.2)' : 'var(--border-line)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div
                    style={{
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      background: dotColor,
                      marginTop: '5px',
                      flexShrink: 0,
                    }}
                  />

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'baseline',
                        gap: '8px',
                        marginBottom: '4px',
                      }}
                    >
                      <strong
                        style={{
                          fontSize: '14px',
                          color: 'var(--text-main)',
                          fontWeight: isUnread ? 700 : 600,
                        }}
                      >
                        {item.title}
                      </strong>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <Clock size={12} />
                        {formatNotificationTime(item.createdAt, currentTime)}
                      </span>
                    </div>

                    <p
                      style={{
                        margin: '0 0 8px 0',
                        fontSize: '13px',
                        color: isUnread ? 'var(--text-main)' : 'var(--text-muted)',
                        lineHeight: 1.5,
                      }}
                    >
                      {item.message || item.text}
                    </p>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          background: 'rgba(0, 0, 0, 0.04)',
                          color: 'var(--text-muted)',
                          textTransform: 'capitalize',
                        }}
                      >
                        {item.type ? item.type.replace('_', ' ') : 'General'}
                      </span>

                      {isUnread ? (
                        <button
                          type="button"
                          onClick={() => onMarkRead?.(item.id)}
                          style={{
                            border: 0,
                            background: 'none',
                            color: 'var(--forest)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Check size={14} /> Mark as read
                        </button>
                      ) : (
                        <span
                          style={{
                            fontSize: '11.5px',
                            color: 'var(--text-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <Check size={13} /> Read
                        </span>
                      )}

                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isUnread) onMarkRead?.(item.id)
                            onClose?.()
                            onNavigate(item)
                          }}
                          style={{
                            border: 0,
                            background: 'none',
                            color: 'var(--forest)',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            marginLeft: 'auto',
                          }}
                        >
                          Open record <ExternalLink size={13} />
                        </button>
                      )}

                      {onDelete && (
                        <button
                          type="button"
                          onClick={() => onDelete?.(item.id)}
                          aria-label="Delete notification"
                          style={{
                            border: 0,
                            background: 'none',
                            color: 'var(--text-muted)',
                            cursor: 'pointer',
                            padding: '2px',
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

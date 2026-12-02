import { useStore } from '../store'
import { notices } from '../engine'
import { dateShort } from '../money'
import { Empty, PageHead } from '../ui'

const KIND = { budget: 'Budget', due: 'Échéance', overdue: 'Échéance passée', goal: 'Objectif', entry: 'Rappel' } as const

export function Notifications() {
  const { user, admin, run } = useStore()
  const list = notices(user, admin.config.thresholds)
  const unread = list.filter((n) => !user.readNotifications.includes(n.id))
  const markAll = () => run((s) => ({ ...s, readNotifications: [...new Set([...s.readNotifications, ...list.map((n) => n.id)])] }), 'Tout est marqué comme lu.')
  const mark = (id: string) => run((s) => ({ ...s, readNotifications: [...s.readNotifications, id] }))

  return (
    <>
      <PageHead title="Notifications" lead={unread.length ? `${unread.length} non lue${unread.length > 1 ? 's' : ''}` : 'Tout est lu.'} actions={unread.length > 0 && <button type="button" className="btn btn--quiet" onClick={markAll}>Tout marquer comme lu</button>} />
      {list.length === 0 ? (
        <Empty title="Rien à signaler" text="Les alertes de budget, les échéances et les objectifs atteints apparaîtront ici." />
      ) : (
        <ul className="notices">
          {list.map((n) => {
            const isRead = user.readNotifications.includes(n.id)
            return (
              <li key={n.id} className={`notice${isRead ? '' : ' is-unread'}`}>
                <div>
                  <p className="notice__kind">{KIND[n.kind]}{n.kind !== 'budget' && n.kind !== 'goal' && n.kind !== 'entry' && `, ${dateShort(n.date)}`}</p>
                  <h2 className="notice__title">{n.title}</h2>
                  <p>{n.text}</p>
                </div>
                <div className="notice__actions">
                  <a className="btn btn--quiet btn--sm" href={n.link} onClick={() => mark(n.id)}>Voir</a>
                  {!isRead && <button type="button" className="btn btn--ghost btn--sm" onClick={() => mark(n.id)}>Marquer comme lu</button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

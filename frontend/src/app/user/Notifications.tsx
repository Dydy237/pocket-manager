import { useStore } from '../store'
import { cmd } from '../commands'
import { notices } from '../engine'
import { dateShort } from '../money'
import { Empty, PageHead } from '../ui'
import { PushPanel } from './PushPanel'

const KIND = { budget: 'Budget', due: 'Échéance', overdue: 'Échéance passée', goal: 'Objectif', entry: 'Rappel' } as const

export function Notifications() {
  const { user, act } = useStore()
  const list = notices(user, user.config.thresholds)
  const unread = list.filter((n) => !user.readNotifications.includes(n.id))
  const markAll = () => void act(() => cmd.markRead(list.map((n) => n.id)), 'Tout est marqué comme lu.')
  const mark = (id: string) => void act(() => cmd.markRead([id]))

  return (
    <>
      <PageHead title="Notifications" lead={unread.length ? `${unread.length} non lue${unread.length > 1 ? 's' : ''}` : 'Tout est lu.'} actions={unread.length > 0 && <button type="button" className="btn btn--quiet" onClick={markAll}>Tout marquer comme lu</button>} />
      <PushPanel invite />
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

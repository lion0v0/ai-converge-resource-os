import { ArrowUpRight, CircleAlert, Clock3, ShieldAlert } from 'lucide-react'
import type { WorkItemView } from '../../lib/schemas'
import { workItemActionLabel, workItemBlockerLabel } from '../../lib/workbenchPresentation'

type RecoveryQueueProps = {
  items: WorkItemView[]
  selectedTaskId?: string
  onSelect: (item: WorkItemView) => void
}

export function RecoveryQueue({ items, selectedTaskId, onSelect }: RecoveryQueueProps) {
  return (
    <section className="v15-recovery-queue" aria-label={'恢复队列，共 ' + items.length + ' 项'}>
      <div className="v15-recovery-head">
        <div>
          <span>RECOVERY QUEUE</span>
          <h2>优先处理需要你介入的工作项</h2>
        </div>
        <strong aria-label={'共 ' + items.length + ' 项待恢复工作'}>{items.length}</strong>
      </div>
      <div className="v15-recovery-rows">
        {items.length ? items.map((item) => {
          const blocker = item.blockers[0]
          const selected = item.task.task_id === selectedTaskId
          return (
            <button
              type="button"
              key={item.task.task_id}
              className={selected ? 'v15-recovery-row selected' : 'v15-recovery-row'}
              aria-pressed={selected}
              onClick={() => onSelect(item)}
            >
              {blocker?.severity === 'blocked' ? <ShieldAlert size={17} /> : <Clock3 size={17} />}
              <span>
                <strong>{item.task.title}</strong>
                <small>{blocker ? workItemBlockerLabel(blocker) : item.task.current_stage}</small>
              </span>
              <em>{workItemActionLabel(item.next_action)}</em>
              <ArrowUpRight size={16} />
            </button>
          )
        }) : (
          <div className="v15-recovery-empty"><CircleAlert size={17} /><span>没有待恢复工作项，继续处理活动队列。</span></div>
        )}
      </div>
    </section>
  )
}

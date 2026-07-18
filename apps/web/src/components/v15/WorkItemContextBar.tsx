import { ArrowUpRight, CircleAlert, Clock3, PauseCircle, ShieldAlert } from 'lucide-react'
import type { WorkbenchQueryState } from '../../data/workbench'
import type { WorkItemView } from '../../lib/schemas'
import { workItemActionLabel, workItemBlockerLabel } from '../../lib/workbenchPresentation'

type WorkItemContextBarProps = {
  state: WorkbenchQueryState
  item: WorkItemView | null
  onOpen: (item: WorkItemView) => void
  className?: string
}

export function WorkItemContextBar({ state, item, onOpen, className }: WorkItemContextBarProps) {
  const rootClassName = (...states: string[]) => ['v15-work-item-context', ...states, className].filter(Boolean).join(' ')

  if (state.status === 'loading') {
    return <section className={rootClassName('loading')} aria-label="工作项上下文加载中"><span /><span /><span /></section>
  }
  if (state.status === 'unavailable') {
    return (
      <section className={rootClassName('unavailable')} aria-label="工作项上下文不可用">
        <CircleAlert size={16} />
        <span>工作项上下文暂不可用</span>
        <small>{state.error.code}</small>
      </section>
    )
  }
  if (!item) {
    return (
      <section className={rootClassName('empty')} aria-label="当前没有活跃工作项">
        <PauseCircle size={16} />
        <span>当前没有活跃工作项</span>
      </section>
    )
  }

  const blocker = item.blockers[0]
  return (
    <section className={state.status === 'stale' ? rootClassName('stale') : rootClassName()} aria-label="当前工作项上下文">
      <div className="v15-work-item-primary">
        <span>WORK ITEM</span>
        <strong>{item.task.title}</strong>
        <small>{item.task.task_id}</small>
      </div>
      <div className="v15-work-item-fact">
        <Clock3 size={15} />
        <span>阶段</span>
        <strong>{item.task.current_stage}</strong>
      </div>
      <div className={blocker ? 'v15-work-item-fact blocker' : 'v15-work-item-fact'}>
        {blocker ? <ShieldAlert size={15} /> : <CircleAlert size={15} />}
        <span>{blocker ? '阻塞' : '下一步'}</span>
        <strong>{blocker ? workItemBlockerLabel(blocker) : workItemActionLabel(item.next_action)}</strong>
      </div>
      <button type="button" onClick={() => onOpen(item)}>
        {workItemActionLabel(item.next_action)} <ArrowUpRight size={15} />
      </button>
      {state.status === 'stale' ? <small className="v15-context-stale">数据待刷新</small> : null}
    </section>
  )
}

import { CheckCircle2, Clock3, XCircle } from 'lucide-react'
import { useState } from 'react'
import { commitCandidateDecisions, previewCandidateDecisions } from '../../lib/api'
import { snapshotCandidateDecisionTargets } from '../../lib/candidateBatch'
import type { Candidate, CandidateDecisionPreview, OperationReceipt } from '../../lib/schemas'

type CandidateBatchActionRailProps = {
  candidates: Candidate[]
  onCommitted: () => Promise<void>
}

type PreparedCandidateDecision = {
  decision: Candidate['decision']
  candidateIds: string[]
  expectedUpdatedAt: Record<string, string>
  result: CandidateDecisionPreview
}

export function CandidateBatchActionRail({ candidates, onCommitted }: CandidateBatchActionRailProps) {
  const [isSaving, setIsSaving] = useState(false)
  const [preview, setPreview] = useState<PreparedCandidateDecision | null>(null)
  const [receipt, setReceipt] = useState<OperationReceipt | null>(null)
  const [status, setStatus] = useState('')

  const prepare = async (decision: Candidate['decision']) => {
    const targets = snapshotCandidateDecisionTargets(candidates)
    const candidateIds = targets.candidateIds
    if (!candidateIds.length) {
      setStatus('请先选择至少一个候选资源。')
      return
    }
    setIsSaving(true)
    setReceipt(null)
    try {
      const result = await previewCandidateDecisions(candidateIds, decision, targets.expectedUpdatedAt)
      setPreview({ decision, ...targets, result })
      setStatus('可提交 ' + result.eligible_ids.length + ' 项，已阻止 ' + result.blocked.length + ' 项，版本过期 ' + result.stale.length + ' 项。')
    } catch {
      setStatus('预览失败，请检查本地 API 状态。')
    } finally {
      setIsSaving(false)
    }
  }

  const commit = async () => {
    if (!preview) return
    setIsSaving(true)
    try {
      const result = await commitCandidateDecisions(
        preview.candidateIds,
        preview.decision,
        preview.expectedUpdatedAt,
        crypto.randomUUID(),
      )
      setReceipt(result)
      setPreview(null)
      await onCommitted()
      setStatus('已提交 ' + result.committed_ids.length + ' 项。')
    } catch {
      setStatus('提交结果未确认，请检查本地 API 或操作回执。')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="v15-candidate-action-rail">
      <span>已选择 <strong>{candidates.length}</strong> 项</span>
      <button type="button" className="primary" disabled={isSaving || !candidates.length} onClick={() => void prepare('confirmed')}><CheckCircle2 size={17} />确认候选</button>
      <button type="button" disabled={isSaving || !candidates.length} onClick={() => void prepare('later')}><Clock3 size={17} />稍后处理</button>
      <button type="button" className="danger" disabled={isSaving || !candidates.length} onClick={() => void prepare('rejected')}><XCircle size={17} />拒绝</button>
      {preview ? <button type="button" className="cyan" disabled={isSaving || !preview.result.eligible_ids.length} onClick={() => void commit()}>确认提交 {preview.result.eligible_ids.length} 项</button> : null}
      {status ? <em role="status" aria-live="polite">{status}</em> : null}
      {preview?.result.blocked.length ? <em role="status">已阻止：{preview.result.blocked.map((item) => item.code).join('、')}</em> : null}
      {preview?.result.stale.length ? <em role="status">版本过期：{preview.result.stale.map((item) => item.code).join('、')}</em> : null}
      {receipt ? <em role="status">操作回执：{receipt.operation_id}</em> : null}
    </div>
  )
}

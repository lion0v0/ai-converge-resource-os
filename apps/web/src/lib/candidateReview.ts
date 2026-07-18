import type { Candidate } from './schemas'

export type CandidateMetricTone = 'success' | 'warning' | 'danger' | 'info'
export type CandidateReviewMetric = [label: string, value: string, tone: CandidateMetricTone]
export type V15CandidateStatusModule = {
  label: string
  value: string
  tone: CandidateMetricTone
  detail: string
}
export type V15CandidateActivityRow = {
  id: string
  time: string
  title: string
  actor: string
  source: string
  result: string
  tone: CandidateMetricTone
}

export function candidateReviewMetrics(candidates: Candidate[]): CandidateReviewMetric[] {
  if (!candidates.length) {
    return [
      ['来源可信度', '无候选', 'info'],
      ['授权状态', '无候选', 'info'],
      ['重复风险', '无候选', 'info'],
      ['获取方式', '无候选', 'info'],
    ]
  }

  const averageTrust = Math.round(
    candidates.reduce((sum, candidate) => sum + candidate.trust_score, 0) / candidates.length,
  )
  const needsAuthorization = candidates.filter((candidate) => candidate.authorization_status !== 'authorized').length
  const duplicateWarnings = candidates.filter((candidate) => ['warning', 'blocker'].includes(candidate.duplicate_risk)).length
  const manualRelay = candidates.filter((candidate) => candidate.acquisition_method === 'manual_relay').length

  return [
    ['来源可信度', `${averageTrust} / 100`, trustScoreTone(averageTrust)],
    ['授权状态', needsAuthorization ? `需确认 ${needsAuthorization}` : '全部授权', needsAuthorization ? 'warning' : 'success'],
    ['重复风险', duplicateWarnings ? `中高风险 ${duplicateWarnings}` : '较低', duplicateWarnings ? 'warning' : 'success'],
    ['获取方式', manualRelay ? `人工接力 ${manualRelay}` : '无需人工接力', manualRelay ? 'warning' : 'success'],
  ]
}

export function trustScoreTone(score: number): CandidateMetricTone {
  if (score >= 80) return 'success'
  if (score >= 60) return 'warning'
  return 'danger'
}

export function v15CandidateStatusStrip(candidates: Candidate[]): V15CandidateStatusModule[] {
  const pending = candidates.filter((candidate) => candidate.decision === 'pending').length
  const needsAuthorization = candidates.filter((candidate) => candidate.authorization_status !== 'authorized').length
  const duplicate = candidates.filter((candidate) => candidate.duplicate_risk === 'warning' || candidate.duplicate_risk === 'blocker').length
  const highRisk = candidates.filter((candidate) => candidate.risk_level === 'warning' || candidate.risk_level === 'blocker').length
  const archivable = candidates.filter((candidate) => (
    candidate.authorization_status === 'authorized'
    && candidate.duplicate_risk === 'safe'
    && candidate.risk_level === 'safe'
  )).length
  const manifestReady = candidates.filter((candidate) => (
    candidate.decision === 'confirmed'
    && candidate.authorization_status === 'authorized'
    && candidate.risk_level === 'safe'
  )).length

  return [
    { label: '待确认', value: String(pending), tone: 'info', detail: '等待人工审查' },
    { label: '需授权', value: String(needsAuthorization), tone: needsAuthorization ? 'warning' : 'success', detail: '需要补充授权说明' },
    { label: '疑似重复', value: String(duplicate), tone: duplicate ? 'warning' : 'success', detail: '需要合并或复核' },
    { label: '高风险', value: String(highRisk), tone: highRisk ? 'danger' : 'success', detail: '阻断或人工复核' },
    { label: '可归档', value: String(archivable), tone: 'success', detail: '可进入归档队列' },
    { label: 'Manifest 候选', value: String(manifestReady), tone: 'success', detail: '可加入交接清单' },
  ]
}

export function v15CandidateActivityRows(candidates: Candidate[]): V15CandidateActivityRow[] {
  return [...candidates]
    .sort((left, right) => new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime())
    .slice(0, 5)
    .map((candidate) => {
      const manual = candidate.acquisition_method === 'manual_relay'
      const blocked = candidate.authorization_status === 'blocked' || candidate.risk_level === 'blocker'
      const duplicate = candidate.duplicate_risk === 'warning' || candidate.duplicate_risk === 'blocker'
      const confirmed = candidate.decision === 'confirmed' || (candidate.authorization_status === 'authorized' && candidate.risk_level === 'safe' && !duplicate)
      return {
        id: candidate.candidate_id,
        time: formatActivityTime(candidate.updated_at),
        title: candidate.title,
        actor: duplicate ? 'dedupe.engine' : 'user.tech',
        source: candidate.source_name,
        result: blocked ? '已阻断' : manual ? '待人工接力' : duplicate ? '等待决策' : confirmed ? '已加入清单' : '待确认',
        tone: blocked ? 'danger' : manual || duplicate ? 'warning' : confirmed ? 'success' : 'info',
      }
    })
}

function formatActivityTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

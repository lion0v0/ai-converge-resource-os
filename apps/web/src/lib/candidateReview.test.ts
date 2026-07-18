import { describe, expect, it } from 'vitest'
import { candidateReviewMetrics, trustScoreTone, v15CandidateActivityRows, v15CandidateStatusStrip } from './candidateReview'
import type { Candidate } from './schemas'

function candidate(overrides: Partial<Candidate>): Candidate {
  return {
    candidate_id: 'cand_test',
    task_id: 'task_test',
    title: 'Test resource',
    source_name: 'Open Source',
    source_url: 'https://open.example.edu/resource',
    resource_type: 'web',
    trust_score: 80,
    authorization_status: 'authorized',
    duplicate_risk: 'safe',
    risk_level: 'safe',
    acquisition_method: 'direct',
    decision: 'pending',
    updated_at: '2026-07-07T01:00:00Z',
    ...overrides,
  }
}

describe('candidate review metrics', () => {
  it('derives live metrics from candidate data', () => {
    const metrics = candidateReviewMetrics([
      candidate({ candidate_id: 'cand_a', trust_score: 90, authorization_status: 'authorized', duplicate_risk: 'safe', acquisition_method: 'direct' }),
      candidate({ candidate_id: 'cand_b', trust_score: 70, authorization_status: 'needs_note', duplicate_risk: 'warning', acquisition_method: 'manual_relay' }),
      candidate({ candidate_id: 'cand_c', trust_score: 50, authorization_status: 'blocked', duplicate_risk: 'blocker', acquisition_method: 'metadata_only' }),
    ])

    expect(metrics).toEqual([
      ['来源可信度', '70 / 100', 'warning'],
      ['授权状态', '需确认 2', 'warning'],
      ['重复风险', '中高风险 2', 'warning'],
      ['获取方式', '人工接力 1', 'warning'],
    ])
  })

  it('reports a clean review surface when all candidates are safe and authorized', () => {
    const metrics = candidateReviewMetrics([
      candidate({ candidate_id: 'cand_a', trust_score: 92 }),
      candidate({ candidate_id: 'cand_b', trust_score: 88 }),
    ])

    expect(metrics).toEqual([
      ['来源可信度', '90 / 100', 'success'],
      ['授权状态', '全部授权', 'success'],
      ['重复风险', '较低', 'success'],
      ['获取方式', '无需人工接力', 'success'],
    ])
  })

  it('handles an empty candidate set without fake precision', () => {
    expect(candidateReviewMetrics([])).toEqual([
      ['来源可信度', '无候选', 'info'],
      ['授权状态', '无候选', 'info'],
      ['重复风险', '无候选', 'info'],
      ['获取方式', '无候选', 'info'],
    ])
  })

  it('uses the same trust tone boundary for aggregate and row badges', () => {
    expect(trustScoreTone(80)).toBe('success')
    expect(trustScoreTone(79)).toBe('warning')
    expect(trustScoreTone(59)).toBe('danger')
  })

  it('derives the V15 status pulse strip from candidate state', () => {
    const strip = v15CandidateStatusStrip([
      candidate({ candidate_id: 'cand_a', decision: 'pending', authorization_status: 'needs_note', duplicate_risk: 'warning', risk_level: 'warning' }),
      candidate({ candidate_id: 'cand_b', decision: 'confirmed', authorization_status: 'authorized', duplicate_risk: 'safe', risk_level: 'safe' }),
      candidate({ candidate_id: 'cand_c', decision: 'pending', authorization_status: 'blocked', duplicate_risk: 'blocker', risk_level: 'blocker' }),
    ])

    expect(strip.map((item) => [item.label, item.value, item.tone])).toEqual([
      ['待确认', '2', 'info'],
      ['需授权', '2', 'warning'],
      ['疑似重复', '2', 'warning'],
      ['高风险', '2', 'danger'],
      ['可归档', '1', 'success'],
      ['Manifest 候选', '1', 'success'],
    ])
  })

  it('keeps V15 activity rows compact and selected-resource aware', () => {
    const rows = v15CandidateActivityRows([
      candidate({
        candidate_id: 'cand_manual',
        title: '计算机网络知识图谱',
        source_name: 'GitHub',
        authorization_status: 'needs_note',
        acquisition_method: 'manual_relay',
        updated_at: '2026-07-07T08:19:54Z',
      }),
      candidate({
        candidate_id: 'cand_safe',
        title: '408 真题解析',
        source_name: '个人博客',
        authorization_status: 'authorized',
        acquisition_method: 'direct',
        updated_at: '2026-07-07T08:22:31Z',
      }),
    ])

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      title: '408 真题解析',
      actor: 'user.tech',
      source: '个人博客',
      result: '已加入清单',
      tone: 'success',
    })
    expect(rows[1]).toMatchObject({
      title: '计算机网络知识图谱',
      actor: 'user.tech',
      source: 'GitHub',
      result: '待人工接力',
      tone: 'warning',
    })
  })

  it('keeps activity row identity unique across repeated discovery results', () => {
    const repeated = {
      title: '王道教材',
      source_name: 'GitHub',
      updated_at: '2026-07-15T17:18:30Z',
    }
    const rows = v15CandidateActivityRows([
      candidate({ candidate_id: 'cand_run_a', ...repeated }),
      candidate({ candidate_id: 'cand_run_b', ...repeated }),
    ])

    expect(rows.map((row) => row.id)).toEqual(['cand_run_a', 'cand_run_b'])
  })
})

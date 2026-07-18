import { describe, expect, it } from 'vitest'
import { snapshotCandidateDecisionTargets, toggleCandidateSelection } from './candidateBatch'
import type { Candidate } from './schemas'

describe('candidate batch selection', () => {
  it('adds and removes explicit candidate ids without changing the remaining order', () => {
    expect(toggleCandidateSelection([], 'cand_a')).toEqual(['cand_a'])
    expect(toggleCandidateSelection(['cand_a'], 'cand_b')).toEqual(['cand_a', 'cand_b'])
    expect(toggleCandidateSelection(['cand_a', 'cand_b'], 'cand_a')).toEqual(['cand_b'])
  })

  it('freezes candidate identifiers with the exact versions that were reviewed', () => {
    const candidates = [
      { candidate_id: 'cand_b', updated_at: '2026-07-11T00:02:00Z' },
      { candidate_id: 'cand_a', updated_at: '2026-07-11T00:01:00Z' },
    ] as Candidate[]

    expect(snapshotCandidateDecisionTargets(candidates)).toEqual({
      candidateIds: ['cand_b', 'cand_a'],
      expectedUpdatedAt: {
        cand_b: '2026-07-11T00:02:00Z',
        cand_a: '2026-07-11T00:01:00Z',
      },
    })
  })
})

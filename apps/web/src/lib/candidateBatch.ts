import type { Candidate } from './schemas'

export function toggleCandidateSelection(selectedIds: string[], candidateId: string): string[] {
  return selectedIds.includes(candidateId)
    ? selectedIds.filter((id) => id !== candidateId)
    : [...selectedIds, candidateId]
}

export function snapshotCandidateDecisionTargets(candidates: Candidate[]): {
  candidateIds: string[]
  expectedUpdatedAt: Record<string, string>
} {
  return {
    candidateIds: candidates.map((candidate) => candidate.candidate_id),
    expectedUpdatedAt: Object.fromEntries(
      candidates.map((candidate) => [candidate.candidate_id, candidate.updated_at]),
    ),
  }
}

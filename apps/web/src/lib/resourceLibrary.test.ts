import { describe, expect, it } from 'vitest'
import * as resourceLibrary from './resourceLibrary'
import {
  dedupeReviewForResource,
  requiresDedupeReview,
  visibleMetadataRevisions,
  v15ResourceStatusRail,
} from './resourceLibrary'
import type { Resource } from './schemas'

function resource(overrides: Partial<Resource>): Resource {
  return {
    resource_id: 'res_test',
    title: 'Test resource',
    resource_type: 'pdf',
    local_path: '/archive/test.pdf',
    sha256: 'a'.repeat(64),
    source_url: 'https://example.edu/test.pdf',
    source_name: 'Example Source',
    authorization_note: 'Public page; source retained.',
    audit_ref: 'audit_test',
    provenance: [
      { label: '来源发现', detail: '公开来源', timestamp: '2026-07-07T01:00:00Z' },
    ],
    dedupe: { group_id: null, similarity: 0.12, action: 'keep' },
    metadata: { language: 'zh', topic: '408' },
    acquired_at: '2026-07-07T01:10:00Z',
    exported: false,
    risk_level: 'safe',
    ...overrides,
    metadata_version: overrides.metadata_version ?? 1,
  }
}

describe('V15 resource library view model', () => {
  it('keeps every metadata revision available for restore in newest-first order', () => {
    const revisions = [1, 2, 3, 4].map((version) => ({
      revision_id: `revision_${version}`,
      resource_id: 'res_test',
      version,
      operation: version === 1 ? 'seed' as const : 'update' as const,
      metadata: { version },
      previous_revision_id: version === 1 ? null : `revision_${version - 1}`,
      actor: version === 1 ? 'system' as const : 'user' as const,
      created_at: `2026-07-10T00:0${version}:00Z`,
    }))

    expect(visibleMetadataRevisions(revisions).map((revision) => revision.version)).toEqual([4, 3, 2, 1])
  })

  it('derives archive health rail from resource state', () => {
    const rail = v15ResourceStatusRail([
      resource({ resource_id: 'res_ready', exported: false }),
      resource({ resource_id: 'res_exported', exported: true }),
      resource({ resource_id: 'res_duplicate', dedupe: { group_id: 'dup_1', similarity: 0.91, action: 'review' } }),
      resource({ resource_id: 'res_hash_bad', sha256: 'abc', metadata: {} }),
      resource({ resource_id: 'res_resolved_keeper', dedupe: { group_id: 'dup_2', similarity: 0.98, action: 'keep' } }),
      resource({ resource_id: 'res_resolved_duplicate', dedupe: { group_id: 'dup_2', similarity: 0.98, action: 'duplicate' } }),
    ])

    expect(rail.map((item) => [item.label, item.value, item.tone])).toEqual([
      ['已归档', '6', 'success'],
      ['待补元数据', '1', 'warning'],
      ['疑似重复', '1', 'warning'],
      ['可导出', '3', 'success'],
      ['Manifest 就绪', '1', 'success'],
      ['哈希异常', '1', 'danger'],
    ])
  })

  it('uses the server Manifest preview instead of inventing a local signature', () => {
    const preview = {
      resource_id: 'res_ds_repo',
      checked_at: '2026-07-11T00:00:00Z',
      status: 'review',
      archive: null,
      archive_health: null,
      archive_scope: 'ambiguous',
      manifest_preview: {
        preview_id: 'preview_ds_repo',
        selection_digest: 'a'.repeat(64),
        manifest: {
          manifest_version: '1.0.0',
          generated_at: '2026-07-11T00:00:00Z',
          export_target: '408 Obsidian + AI 学习系统',
          resources: [{
            resource_id: 'res_ds_repo',
            title: '数据结构题解仓库',
            resource_type: 'repo',
            local_path: '/archive/repos/ds-solutions/',
            sha256: 'e5f6a7b8c90de1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f001122334455',
            source_url: 'https://github.com/example/ds-solutions',
            source_name: 'GitHub',
            authorization_note: 'Public repository.',
            audit_ref: 'audit_ds_repo',
            provenance: [],
            dedupe: { group_id: 'dup_ds', similarity: 0.931, action: 'review' },
            metadata: { language: 'multi', files: 1842 },
            acquired_at: '2026-07-11T00:00:00Z',
          }],
          audit_refs: ['audit_ds_repo'],
          no_secrets: true,
        },
        validation: {
          validation_id: 'validation_ds_repo',
          generated_at: '2026-07-11T00:00:00Z',
          status: 'warning',
          warnings: [],
          errors: [],
          resource_ids: ['res_ds_repo'],
        },
      },
      issues: [{
        code: 'archive_record_ambiguous',
        message: 'Multiple archive records match this resource.',
        severity: 'warning',
      }],
    }
    const manifestFromReadiness = (resourceLibrary as Record<string, unknown>).manifestResourceFromReadiness

    expect(manifestFromReadiness).toBeTypeOf('function')
    expect((manifestFromReadiness as (value: unknown) => unknown)(preview)).toEqual(preview.manifest_preview.manifest.resources[0])
    expect(JSON.stringify((manifestFromReadiness as (value: unknown) => unknown)(preview))).not.toContain('SIG.')
  })

  it('marks record-only archive evidence as needing review instead of file-verified', () => {
    const recordOnlyPreview = {
      resource_id: 'res_record_only',
      status: 'review',
      archive_scope: 'record_only',
      archive: null,
      archive_health: null,
      manifest_preview: null,
      issues: [],
    }
    const readinessTone = (resourceLibrary as Record<string, unknown>).resourceReadinessTone

    expect(readinessTone).toBeTypeOf('function')
    expect((readinessTone as (value: unknown) => unknown)(recordOnlyPreview)).toBe('warning')
  })
})

describe('dedupeReviewForResource', () => {
  it('finds membership from durable group members, not resource dedupe metadata', () => {
    const groups = [{
      group_id: 'dup_ds_001',
      evidence_summary: 'Title and file metadata overlap.',
      similarity_source: 'mixed' as const,
      review_status: 'pending' as const,
      selected_keeper_id: null,
      review_decision: 'pending' as const,
      created_at: '2026-07-10T00:00:00Z',
      reviewed_at: null,
      members: [{
        group_id: 'dup_ds_001',
        resource_id: 'res_ds_008',
        similarity: 0.91,
        evidence_summary: 'Title overlap.',
      }],
    }]

    expect(dedupeReviewForResource(groups, 'res_ds_008')?.review_status).toBe('pending')
    expect(dedupeReviewForResource(groups, 'resource-only-in-stale-dedupe')).toBeUndefined()
  })
})


describe('requiresDedupeReview', () => {
  it('keeps resolved keeper and duplicate records out of the pending-review filter', () => {
    expect(requiresDedupeReview(resource({
      dedupe: { group_id: 'dup_ds_001', similarity: 0.97, action: 'review' },
    }))).toBe(true)
    expect(requiresDedupeReview(resource({
      dedupe: { group_id: 'dup_ds_001', similarity: 0.97, action: 'keep' },
    }))).toBe(false)
    expect(requiresDedupeReview(resource({
      dedupe: { group_id: 'dup_ds_001', similarity: 0.97, action: 'duplicate' },
    }))).toBe(false)
  })
})

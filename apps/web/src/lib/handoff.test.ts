import { describe, expect, it } from 'vitest'
import { previewResponseMatchesCurrentRequest, v15HandoffAuditTrail, v15HandoffPreviewIssues, v15HandoffQualityRail, v15HandoffScopedResources, v15HandoffValidationHistory, v15HandoffValidationIssues, v15PreviewAllowsExport } from './handoff'
import type { AuditEvent, ManifestPreview, Resource } from './schemas'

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

describe('V15 handoff view model', () => {
  it('preserves audit event ids when visible timestamps and actions are duplicated', () => {
    const events: AuditEvent[] = ['audit_a', 'audit_b'].map((event_id) => ({
      event_id,
      timestamp: '2026-07-15T07:43:00Z',
      actor: 'system',
      action: 'manifest_validation_completed',
      task_or_resource: 'manifest',
      result: 'ok',
      duration_ms: 12,
      redacted: true,
      detail: 'validated',
    }))

    expect(v15HandoffValidationHistory(events).map((row) => row.id)).toEqual(['audit_a', 'audit_b'])
    expect(v15HandoffAuditTrail(events).map((row) => row.id)).toEqual(['audit_a', 'audit_b'])
  })

  it('derives the quality gate rail from manifest resources', () => {
    const rail = v15HandoffQualityRail([
      resource({ resource_id: 'res_ready', exported: true }),
      resource({ resource_id: 'res_missing_auth', authorization_note: '' }),
      resource({
        resource_id: 'res_duplicate',
        sha256: 'bad',
        dedupe: { group_id: 'dup_1', similarity: 0.91, action: 'review' },
      }),
    ])

    expect(rail.map((item) => [item.label, item.value, item.tone])).toEqual([
      ['路径', '3 通过', 'success'],
      ['哈希', '2 匹配', 'warning'],
      ['来源', '3 已验证', 'success'],
      ['授权说明', '2 完整', 'warning'],
      ['审计引用', '3 已记录', 'success'],
      ['无敏感信息', '3 通过', 'success'],
      ['Manifest 格式', 'v1.2.0 通过', 'success'],
    ])
  })

  it('builds validation issues for warning and blocked export resources', () => {
    const issues = v15HandoffValidationIssues([
      resource({ resource_id: 'res_ready', title: '408 真题解析' }),
      resource({ resource_id: 'res_missing_auth', title: 'OS 讲义', authorization_note: '' }),
      resource({
        resource_id: 'res_duplicate',
        title: 'GitHub 课程仓库',
        dedupe: { group_id: 'dup_1', similarity: 0.91, action: 'review' },
      }),
      resource({ resource_id: 'res_hash_bad', title: 'Zotero 论文合集', sha256: 'bad' }),
    ])

    expect(issues.map((issue) => [issue.code, issue.title, issue.tone])).toEqual([
      ['missing_authorization', 'OS 讲义', 'warning'],
      ['duplicate_review', 'GitHub 课程仓库', 'warning'],
      ['invalid_hash', 'Zotero 论文合集', 'danger'],
    ])
  })

  it('only enables export for a non-blocked server preview', () => {
    expect(v15PreviewAllowsExport(null)).toBe(false)
    expect(v15PreviewAllowsExport({ validation: { status: 'blocked' } } as never)).toBe(false)
    expect(v15PreviewAllowsExport({ validation: { status: 'warning' } } as never)).toBe(true)
    expect(v15PreviewAllowsExport({ validation: { status: 'valid' } } as never)).toBe(true)
  })

  it('rejects a preview response once a newer selection or request supersedes it', () => {
    expect(previewResponseMatchesCurrentRequest(
      { selectionFingerprint: 'all:res_001|res_002', generation: 3 },
      { selectionFingerprint: 'all:res_001|res_002', generation: 3 },
    )).toBe(true)
    expect(previewResponseMatchesCurrentRequest(
      { selectionFingerprint: 'all:res_001|res_002', generation: 3 },
      { selectionFingerprint: 'selected:res_001', generation: 4 },
    )).toBe(false)
    expect(previewResponseMatchesCurrentRequest(
      { selectionFingerprint: 'all:res_001|res_002', generation: 3 },
      { selectionFingerprint: 'all:res_001|res_002', generation: 4 },
    )).toBe(false)
  })

  it('switches quality gates and issue routing to the same blocked server preview', () => {
    const resources = [
      resource({ resource_id: 'res_ready', title: '408 真题解析' }),
      resource({ resource_id: 'res_missing_archive', title: 'OS 讲义' }),
    ]
    const preview = {
      preview_id: 'manifest_preview_test',
      selection_digest: 'a'.repeat(64),
      manifest: { no_secrets: true },
      validation: {
        validation_id: 'validation_test',
        status: 'blocked',
        resource_ids: ['res_ready', 'res_missing_archive'],
        warnings: [{ code: 'review_required', resource_id: 'res_ready', message: '需要人工复核。', severity: 'warning', metadata: {} }],
        errors: [{ code: 'archive_record_missing', resource_id: 'res_missing_archive', message: '缺少归档记录。', severity: 'blocked', metadata: {} }],
      },
    } as ManifestPreview

    expect(v15HandoffQualityRail(resources, preview)).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: '服务器预览', value: '已阻断', tone: 'danger' }),
      expect.objectContaining({ label: '阻断项', value: '1 项', tone: 'danger' }),
      expect.objectContaining({ label: '警告项', value: '1 项', tone: 'warning' }),
    ]))
    expect(v15HandoffPreviewIssues(preview, resources)).toEqual([
      expect.objectContaining({ code: 'archive_record_missing', resourceId: 'res_missing_archive', title: 'OS 讲义', tone: 'danger' }),
      expect.objectContaining({ code: 'review_required', resourceId: 'res_ready', title: '408 真题解析', tone: 'warning' }),
    ])
  })

  it('keeps the selected export scope limited to the resource the user chose', () => {
    const resources = [
      resource({ resource_id: 'res_a', title: 'A' }),
      resource({ resource_id: 'res_b', title: 'B' }),
      resource({ resource_id: 'res_c', title: 'C' }),
    ]

    expect(v15HandoffScopedResources(resources, 'res_b', 'all').map((item) => item.resource_id)).toEqual(['res_a', 'res_b', 'res_c'])
    expect(v15HandoffScopedResources(resources, 'res_b', 'selected').map((item) => item.resource_id)).toEqual(['res_b'])
    expect(v15HandoffScopedResources(resources, null, 'selected')).toEqual([])
  })
})

import {
  candidateSchema,
  candidateDecisionPreviewSchema,
  candidateAdvanceResultSchema,
  dashboardSchema,
  dedupeGroupDetailSchema,
  archiveVerifyResultSchema,
  manifestExportSchema,
  manifestPreviewSchema,
  auditEventPageSchema,
  publicDownloadResultSchema,
  resourceMetadataRevisionSchema,
  resourceReadinessPreviewSchema,
  resourceSchema,
  runSchema,
  runStepSchema,
  retentionPruneResultSchema,
  retentionSettingsSchema,
  safeApiErrorEnvelopeSchema,
  searchPlanPreviewSchema,
  searchRelaySourceResultSchema,
  taskSchema,
  taskDiscoveryResultSchema,
  workbenchSummarySchema,
  operationReceiptSchema,
  accountMetadataSchema,
  adapterHealthSchema,
  localResourceImportResultSchema,
  manualRelayConfirmationResultSchema,
  type AdapterHealth,
  type AccountMetadata,
  type Candidate,
  type CandidateDecisionPreview,
  type CandidateAdvanceResult,
  type ArchiveVerifyResult,
  type Dashboard,
  type DedupeGroupDetail,
  type ManifestExport,
  type ManifestPreview,
  type LocalResourceImportResult,
  type ManualRelayConfirmationResult,
  type AuditEventPage,
  type PublicDownloadResult,
  type Resource,
  type Run,
  type RunStep,
  type ResourceMetadataRevision,
  type ResourceReadinessPreview,
  type RetentionPruneResult,
  type RetentionSettings,
  type SearchIntent,
  type SearchPlanPreview,
  type SearchRelaySourceResult,
  type WorkbenchSummary,
  type OperationReceipt,
  type Task,
  type TaskDiscoveryResult,
} from './schemas'

type ApiErrorOptions = {
  code: string
  message: string
  retryable: boolean
  status?: number
  operation_id?: string
}

export class ApiError extends Error {
  readonly code: string
  readonly retryable: boolean
  readonly status?: number
  readonly operation_id?: string

  constructor(options: ApiErrorOptions) {
    super(options.message)
    this.name = 'ApiError'
    this.code = options.code
    this.retryable = options.retryable
    this.status = options.status
    this.operation_id = options.operation_id
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      status: this.status,
      operation_id: this.operation_id,
    }
  }
}

export function toApiError(reason: unknown): ApiError {
  if (reason instanceof ApiError) return reason
  return new ApiError({
    code: 'API_REQUEST_FAILED',
    message: 'The live API request failed.',
    retryable: false,
  })
}

export type DashboardLoadResult = {
  dashboard: Dashboard
  source: 'api' | 'mock'
  error?: string
}

export async function loadDashboard(): Promise<Dashboard> {
  return requestDashboard()
}

export async function loadDashboardWithStatus(): Promise<DashboardLoadResult> {
  return { dashboard: await requestDashboard(), source: 'api' }
}

async function requestDashboard(): Promise<Dashboard> {
  const response = await fetch('/api/dashboard')
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return dashboardSchema.parse(payload)
}

export async function loadWorkbenchSummary(): Promise<WorkbenchSummary> {
  const response = await fetch('/api/workbench/summary')
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return workbenchSummarySchema.parse(payload)
}

export async function updateCandidateDecision(
  candidateId: string,
  decision: Candidate['decision'],
): Promise<Candidate> {
  const response = await fetch(`/api/candidates/${candidateId}/decision`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision }),
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return candidateSchema.parse(payload)
}

export async function previewCandidateDecisions(
  candidateIds: string[],
  decision: Candidate['decision'],
  expectedUpdatedAt: Record<string, string>,
): Promise<CandidateDecisionPreview> {
  const response = await fetch('/api/candidate-decisions/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_ids: candidateIds,
      decision,
      expected_updated_at: expectedUpdatedAt,
    }),
  })
  await assertResponseOk(response)
  return candidateDecisionPreviewSchema.parse(await response.json())
}

export async function commitCandidateDecisions(
  candidateIds: string[],
  decision: Candidate['decision'],
  expectedUpdatedAt: Record<string, string>,
  idempotencyKey: string,
): Promise<OperationReceipt> {
  const response = await fetch('/api/candidate-decisions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({
      candidate_ids: candidateIds,
      decision,
      expected_updated_at: expectedUpdatedAt,
    }),
  })
  await assertResponseOk(response)
  return operationReceiptSchema.parse(await response.json())
}

export async function selectDedupeKeeper(groupId: string, keeperResourceId: string): Promise<DedupeGroupDetail> {
  const response = await fetch(`/api/dedupe-groups/${encodeURIComponent(groupId)}/keeper`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keeper_resource_id: keeperResourceId }),
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return dedupeGroupDetailSchema.parse(payload)
}

export async function loadResourceMetadataRevisions(resourceId: string): Promise<ResourceMetadataRevision[]> {
  const response = await fetch(`/api/resources/${encodeURIComponent(resourceId)}/metadata-revisions`)
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return resourceMetadataRevisionSchema.array().parse(payload)
}

export async function updateResourceMetadata(
  resourceId: string,
  metadata: Resource['metadata'],
  expectedVersion: number,
): Promise<Resource> {
  const response = await fetch(`/api/resources/${encodeURIComponent(resourceId)}/metadata`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ metadata, expected_version: expectedVersion }),
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return resourceSchema.parse(payload)
}

export async function restoreResourceMetadataRevision(
  resourceId: string,
  revisionId: string,
  expectedVersion: number,
): Promise<Resource> {
  const response = await fetch(
    `/api/resources/${encodeURIComponent(resourceId)}/metadata-revisions/${encodeURIComponent(revisionId)}/restore`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expected_version: expectedVersion }),
    },
  )
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return resourceSchema.parse(payload)
}

export async function loadRetentionSettings(): Promise<RetentionSettings> {
  const response = await fetch('/api/settings/retention')
  await assertResponseOk(response)
  return retentionSettingsSchema.parse(await response.json())
}

export async function updateRetentionSettings(
  auditRetentionDays: number,
  runEventRetentionDays: number,
): Promise<RetentionSettings> {
  const response = await fetch('/api/settings/retention', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audit_retention_days: auditRetentionDays,
      run_event_retention_days: runEventRetentionDays,
    }),
  })
  await assertResponseOk(response)
  return retentionSettingsSchema.parse(await response.json())
}

export async function previewRetentionPrune(): Promise<RetentionPruneResult> {
  return requestRetentionPrune({})
}

export async function confirmRetentionPrune(): Promise<RetentionPruneResult> {
  return requestRetentionPrune({ confirm: 'PRUNE_LOCAL_LOGS' })
}

async function requestRetentionPrune(body: Record<string, string>): Promise<RetentionPruneResult> {
  const response = await fetch('/api/settings/retention/prune', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  await assertResponseOk(response)
  return retentionPruneResultSchema.parse(await response.json())
}

export async function createTask(payload: {
  title: string
  task_type: Task['task_type']
  source_url?: string
  search_intent?: SearchIntent
}): Promise<Task> {
  const response = await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  await assertResponseOk(response)
  const result: unknown = await response.json()
  return taskSchema.parse(result)
}

export async function advanceCandidateWorkflow(payload: {
  taskId: string
  candidateId: string
  expectedUpdatedAt: string
  idempotencyKey: string
}): Promise<CandidateAdvanceResult> {
  const response = await fetch(
    `/api/tasks/${encodeURIComponent(payload.taskId)}/candidates/${encodeURIComponent(payload.candidateId)}/advance`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': payload.idempotencyKey },
      body: JSON.stringify({ expected_updated_at: payload.expectedUpdatedAt }),
    },
  )
  await assertResponseOk(response)
  return candidateAdvanceResultSchema.parse(await response.json())
}

export async function previewDiscoveryPlan(
  input: { query: string } | { intent: SearchIntent },
  includeLocal: boolean,
): Promise<SearchPlanPreview> {
  const response = await fetch('/api/discovery/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, include_local: includeLocal }),
  })
  await assertResponseOk(response)
  return searchPlanPreviewSchema.parse(await response.json())
}

export async function attachSearchRelaySource(
  taskId: string,
  sourceUrl: string,
): Promise<SearchRelaySourceResult> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/relay/source`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_url: sourceUrl }),
  })
  await assertResponseOk(response)
  return searchRelaySourceResultSchema.parse(await response.json())
}

export async function confirmManualRelay(payload: {
  taskId: string
  candidateId: string
  runId?: string
  idempotencyKey: string
}): Promise<ManualRelayConfirmationResult> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(payload.taskId)}/relay/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': payload.idempotencyKey },
    body: JSON.stringify({
      candidate_id: payload.candidateId,
      ...(payload.runId ? { run_id: payload.runId } : {}),
    }),
  })
  await assertResponseOk(response)
  const result: unknown = await response.json()
  return manualRelayConfirmationResultSchema.parse(result)
}

export async function discoverTaskCandidates(taskId: string): Promise<TaskDiscoveryResult> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/discover`, {
    method: 'POST',
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return taskDiscoveryResultSchema.parse(payload)
}

export async function retryDiscoverySource(
  runId: string,
  sourceId: string,
): Promise<TaskDiscoveryResult> {
  const response = await fetch(
    `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(sourceId)}/retry`,
    { method: 'POST' },
  )
  await assertResponseOk(response)
  return taskDiscoveryResultSchema.parse(await response.json())
}

export async function loadCandidates(options?: {
  taskId?: string
  runId?: string
  scope?: 'current' | 'history' | 'all'
}): Promise<Candidate[]> {
  const query = new URLSearchParams()
  if (options?.taskId) query.set('task', options.taskId)
  if (options?.runId) query.set('run', options.runId)
  if (options?.scope) query.set('scope', options.scope)
  const response = await fetch(`/api/candidates${query.size ? `?${query.toString()}` : ''}`)
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return candidateSchema.array().parse(payload)
}

export async function publicDownloadCandidate(candidateId: string): Promise<PublicDownloadResult> {
  const response = await fetch(`/api/candidates/${encodeURIComponent(candidateId)}/public-download`, {
    method: 'POST',
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return publicDownloadResultSchema.parse(payload)
}

export async function cancelRun(runId: string): Promise<Run> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' })
  await assertResponseOk(response)
  return runSchema.parse(await response.json())
}

export async function loadRuns(): Promise<Run[]> {
  const response = await fetch('/api/runs')
  await assertResponseOk(response)
  return runSchema.array().parse(await response.json())
}

export async function loadRunSteps(runId: string): Promise<RunStep[]> {
  const response = await fetch(`/api/runs/${encodeURIComponent(runId)}/steps`)
  await assertResponseOk(response)
  return runStepSchema.array().parse(await response.json())
}

export async function checkSourceAdapterHealth(adapterId: string): Promise<AdapterHealth> {
  const response = await fetch(`/api/source-adapters/${encodeURIComponent(adapterId)}/health-check`, {
    method: 'POST',
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return adapterHealthSchema.parse(payload)
}

export async function createAccountMetadata(payload: AccountMetadata): Promise<AccountMetadata> {
  const response = await fetch('/api/account-metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  await assertResponseOk(response)
  const result: unknown = await response.json()
  return accountMetadataSchema.parse(result)
}

export async function exportManifest(preview: ManifestPreview, idempotencyKey: string): Promise<ManifestExport> {
  const response = await fetch('/api/manifest/exports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({
      resource_ids: preview.validation.resource_ids,
      preview_id: preview.preview_id,
      selection_digest: preview.selection_digest,
    }),
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return manifestExportSchema.parse(payload)
}

export async function previewManifest(resourceIds?: string[]): Promise<ManifestPreview> {
  const response = await fetch('/api/manifest/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: resourceIds?.length ? JSON.stringify({ resource_ids: resourceIds }) : undefined,
  })
  await assertResponseOk(response)
  const payload: unknown = await response.json()
  return manifestPreviewSchema.parse(payload)
}

export async function loadAuditEventPage(options: { cursor?: string; limit?: number } = {}): Promise<AuditEventPage> {
  const query = new URLSearchParams()
  if (options.cursor) query.set('cursor', options.cursor)
  if (options.limit) query.set('limit', String(options.limit))
  const response = await fetch(`/api/audit-events/page${query.size ? `?${query.toString()}` : ''}`)
  await assertResponseOk(response)
  return auditEventPageSchema.parse(await response.json())
}

export async function resetLocalDemoState(): Promise<void> {
  const response = await fetch('/api/dev/reset-local-state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'RESET_LOCAL_STATE' }),
  })
  await assertResponseOk(response)
}

export async function importManualRelayFile(payload: {
  file: File
  title: string
  sourceUrl: string
  sourceName: string
  authorizationNote: string
  taskId: string
  candidateId: string
  runId?: string
  relayConfirmationId: string
  idempotencyKey: string
}): Promise<LocalResourceImportResult> {
  const body = new FormData()
  body.set('file', payload.file)
  body.set('title', payload.title)
  body.set('source_url', payload.sourceUrl)
  body.set('source_name', payload.sourceName)
  body.set('authorization_note', payload.authorizationNote)
  body.set('task_id', payload.taskId)
  body.set('candidate_id', payload.candidateId)
  body.set('relay_confirmation_id', payload.relayConfirmationId)
  if (payload.runId) body.set('run_id', payload.runId)
  const response = await fetch('/api/resources/import-local', {
    method: 'POST',
    headers: { 'Idempotency-Key': payload.idempotencyKey },
    body,
  })
  await assertResponseOk(response)
  const result: unknown = await response.json()
  return localResourceImportResultSchema.parse(result)
}

export async function previewResourceReadiness(resourceId: string): Promise<ResourceReadinessPreview> {
  const response = await fetch(`/api/resources/${encodeURIComponent(resourceId)}/readiness/preview`, {
    method: 'POST',
  })
  await assertResponseOk(response)
  return resourceReadinessPreviewSchema.parse(await response.json())
}

export async function verifyArchiveRecord(archiveId: string): Promise<ArchiveVerifyResult> {
  const response = await fetch(`/api/archive-records/${encodeURIComponent(archiveId)}/verify`, {
    method: 'POST',
  })
  await assertResponseOk(response)
  return archiveVerifyResultSchema.parse(await response.json())
}

async function assertResponseOk(response: Response): Promise<void> {
  if (response.ok) return

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = undefined
  }

  const parsed = safeApiErrorEnvelopeSchema.safeParse(payload)
  if (parsed.success) {
    throw new ApiError({
      ...parsed.data.error,
      status: response.status,
    })
  }

  if (response.status === 409 && payload && typeof payload === 'object' && 'detail' in payload && typeof payload.detail === 'string' && payload.detail.trim()) {
    throw new ApiError({
      code: `HTTP_${response.status}`,
      message: payload.detail,
      retryable: false,
      status: response.status,
    })
  }

  throw new ApiError({
    code: 'API_REQUEST_FAILED',
    message: `The live API request failed (HTTP ${response.status}).`,
    retryable: false,
    status: response.status,
  })
}

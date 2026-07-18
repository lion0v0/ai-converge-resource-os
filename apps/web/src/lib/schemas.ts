import { z } from 'zod'

export const riskLevelSchema = z.enum(['safe', 'info', 'warning', 'blocker'])
export const taskStatusSchema = z.enum([
  'draft',
  'searching',
  'reviewing',
  'confirmed',
  'acquiring',
  'waiting_human',
  'verifying',
  'archived',
  'export_ready',
  'exported',
  'partial_failure',
  'failed',
  'cancelled',
])

export const searchModeSchema = z.enum([
  'broad',
  'platform_specific',
  'account_lookup',
  'account_content_search',
  'local_only',
  'known_path',
])
export const searchPlatformSchema = z.enum([
  'web',
  'github',
  'gitee',
  'arxiv',
  'bilibili',
  'wechat',
  'zhihu',
  'csdn',
  'baidu_netdisk',
  'quark_netdisk',
  'local',
])
export const searchRouteStatusSchema = z.enum([
  'planned',
  'running',
  'found',
  'empty',
  'unconfigured',
  'manual_required',
  'platform_blocked',
  'failed',
  'skipped',
  'cancelled',
])
export const searchConnectorKindSchema = z.enum(['public_api', 'web_index', 'local_index', 'manual_relay'])
export const searchExecutionModeSchema = z.enum(['automatic', 'manual'])
export const searchAvailabilitySchema = z.enum(['ready', 'unconfigured', 'degraded', 'blocked'])
export const searchActivationSchema = z.enum([
  'immediate',
  'on_empty_or_unavailable',
  'after_candidate_confirmation',
])

export const searchIntentSchema = z.object({
  mode: searchModeSchema,
  platforms: z.array(searchPlatformSchema),
  account_or_source: z.string().max(120).nullable(),
  keywords: z.array(z.string().min(1)).min(1).max(8),
  resource_types: z.array(z.enum(['pdf', 'web', 'video', 'repo', 'note', 'book', 'dataset', 'any'])),
  language: z.string().max(20).nullable(),
  time_range: z.enum(['day', 'week', 'month', 'year']).nullable(),
  include_local: z.boolean(),
  access_expectation: z.enum(['public_only', 'manual_relay_allowed']),
  parse_confidence: z.number().int().min(0).max(100),
  needs_user_review: z.boolean(),
})

export const searchPlanStepSchema = z.object({
  step_id: z.string().min(1),
  source_id: z.string().min(1),
  display_name: z.string().min(1),
  target_platform: searchPlatformSchema,
  connector_kind: searchConnectorKindSchema,
  execution_mode: searchExecutionModeSchema,
  activation: searchActivationSchema,
  query_summary: z.string().min(1).max(240),
  reason: z.string().min(1).max(240),
  fallback: z.string().max(240).nullable(),
  availability: searchAvailabilitySchema,
  route_status: searchRouteStatusSchema,
  candidate_count: z.number().int().nonnegative(),
  safe_error_code: z.string().max(80).nullable(),
  safe_error_summary: z.string().max(240).nullable(),
  next_action: z.string().max(240).nullable(),
  action_url: z.string().nullable(),
})

export const searchPlanSchema = z.object({
  plan_id: z.string().min(1),
  task_id: z.string().nullable(),
  intent: searchIntentSchema,
  steps: z.array(searchPlanStepSchema),
  created_at: z.string(),
  warnings: z.array(z.string()),
  requires_user_review: z.boolean(),
})

export const localSearchMatchSchema = z.object({
  resource_id: z.string(),
  title: z.string(),
  source_name: z.string(),
  resource_type: z.string(),
  match_fields: z.array(z.enum(['title', 'source', 'metadata'])),
})

export const searchConnectorDescriptorSchema = z.object({
  source_id: z.string().min(1),
  display_name: z.string().min(1),
  target_platform: searchPlatformSchema,
  connector_kind: searchConnectorKindSchema,
  availability: searchAvailabilitySchema,
  boundary: z.string().min(1).max(240),
})

export const searchPlanPreviewSchema = z.object({
  intent: searchIntentSchema,
  plan: searchPlanSchema,
})

export const provenanceNodeSchema = z.object({
  label: z.string(),
  detail: z.string(),
  timestamp: z.string(),
})

export const dedupeInfoSchema = z.object({
  group_id: z.string().nullable().optional(),
  similarity: z.number(),
  action: z.enum(['keep', 'review', 'duplicate']),
})

export const dedupeMemberSchema = z.object({
  group_id: z.string().trim().min(1),
  resource_id: z.string().trim().min(1),
  similarity: z.number().min(0).max(1),
  evidence_summary: z.string().trim().min(1),
})

export const dedupeGroupDetailSchema = z.object({
  group_id: z.string().trim().min(1),
  evidence_summary: z.string().trim().min(1),
  similarity_source: z.enum(['sha256', 'title_source', 'file_size', 'mixed']),
  review_status: z.enum(['pending', 'resolved']),
  selected_keeper_id: z.string().trim().min(1).nullable(),
  review_decision: z.enum(['pending', 'keeper_selected']),
  created_at: z.string(),
  reviewed_at: z.string().nullable(),
  members: z.array(dedupeMemberSchema).min(2),
}).superRefine((group, context) => {
  group.members.forEach((member, index) => {
    if (member.group_id !== group.group_id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['members', index, 'group_id'],
        message: 'Dedupe member must belong to its parent group.',
      })
    }
  })

  if (group.review_status === 'pending') {
    if (group.selected_keeper_id !== null || group.review_decision !== 'pending' || group.reviewed_at !== null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Pending groups cannot contain a review decision.',
      })
    }
    return
  }

  if (group.selected_keeper_id === null || group.review_decision !== 'keeper_selected' || group.reviewed_at === null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Resolved groups require a keeper and review timestamp.',
    })
  }
})

export const manualRelayConfirmationSchema = z.object({
  confirmation_id: z.string().min(1),
  task_id: z.string().min(1),
  candidate_id: z.string().min(1),
  run_id: z.string().min(1).nullable(),
  confirmed_at: z.string(),
  execution_started: z.literal(false),
  next_action: z.literal('import_local_file'),
})

export const taskSchema = z.object({
  task_id: z.string(),
  title: z.string(),
  task_type: z.enum(['keyword', 'known_path', 'manual_link']),
  source_url: z.string().nullable().optional(),
  status: taskStatusSchema,
  current_stage: z.string(),
  risk_level: riskLevelSchema,
  created_at: z.string(),
  updated_at: z.string(),
  manual_relay_confirmation: manualRelayConfirmationSchema.nullable().optional(),
  search_intent: searchIntentSchema.nullable().optional(),
})

export const routingDecisionSchema = z.object({
  route: z.enum(['manual_relay', 'risk_review', 'dedupe_review', 'direct_acquire']),
  rule_id: z.string().min(1),
  reason_code: z.string().min(1),
  explanation: z.string().min(1),
})

export const candidateSchema = z.object({
  candidate_id: z.string(),
  task_id: z.string(),
  discovery_run_id: z.string().nullable().optional(),
  title: z.string(),
  source_name: z.string(),
  source_url: z.string(),
  resource_type: z.enum(['pdf', 'web', 'video', 'repo', 'note', 'book']),
  trust_score: z.number(),
  authorization_status: z.enum(['authorized', 'needs_note', 'unknown', 'blocked']),
  duplicate_risk: riskLevelSchema,
  risk_level: riskLevelSchema,
  acquisition_method: z.enum(['direct', 'manual_relay', 'metadata_only']),
  decision: z.enum(['pending', 'confirmed', 'rejected', 'later']),
  routing: routingDecisionSchema.nullable().optional(),
  snippet: z.string().max(500).nullable().optional(),
  provider_attribution: z.string().max(120).nullable().optional(),
  target_platform: searchPlatformSchema.nullable().optional(),
  result_origin: z.enum(['public_api', 'web_index', 'manual_relay']).nullable().optional(),
  account_evidence: z.string().max(240).nullable().optional(),
  route_reason: z.string().max(240).nullable().optional(),
  manual_relay_kind: z.enum(['platform_search', 'restricted_content', 'netdisk_share']).nullable().optional(),
  updated_at: z.string(),
})

export const searchRelaySourceResultSchema = z.object({
  task: taskSchema,
  candidate: candidateSchema,
})

export const operationTargetResultSchema = z.object({
  target_id: z.string().min(1),
  code: z.string().min(1),
  message: z.string().min(1),
})

export const candidateDecisionPreviewSchema = z.object({
  eligible_ids: z.array(z.string().min(1)),
  blocked: z.array(operationTargetResultSchema),
  stale: z.array(operationTargetResultSchema),
  route_buckets: z.record(z.string(), z.array(z.string().min(1))),
})

export const operationReceiptSchema = z.object({
  operation_id: z.string().min(1),
  operation_type: z.enum(['candidate_decision_batch', 'candidate_advance', 'local_import', 'manifest_export', 'manual_relay_confirmation']),
  status: z.enum(['committing', 'committed', 'partially_committed', 'failed', 'compensated']),
  target_ids: z.array(z.string().min(1)),
  committed_ids: z.array(z.string().min(1)),
  skipped: z.array(operationTargetResultSchema),
  failed: z.array(operationTargetResultSchema),
  audit_refs: z.array(z.string().min(1)),
  created_at: z.string(),
  finished_at: z.string().nullable(),
})

export const resourceSchema = z.object({
  resource_id: z.string(),
  task_id: z.string().nullable().optional(),
  candidate_id: z.string().nullable().optional(),
  run_id: z.string().nullable().optional(),
  title: z.string(),
  resource_type: z.string(),
  local_path: z.string(),
  sha256: z.string(),
  source_url: z.string(),
  source_name: z.string(),
  authorization_note: z.string(),
  audit_ref: z.string(),
  provenance: z.array(provenanceNodeSchema),
  dedupe: dedupeInfoSchema,
  metadata: z.record(z.string(), z.unknown()),
  metadata_version: z.number().int().positive().default(1),
  acquired_at: z.string(),
  exported: z.boolean(),
  risk_level: riskLevelSchema,
})

export const discoveryAdapterOutcomeSchema = z.object({
  adapter_id: z.string().min(1),
  display_name: z.string().min(1),
  status: z.enum(['succeeded', 'empty', 'failed']),
  candidate_count: z.number().int().nonnegative(),
  started_at: z.string(),
  finished_at: z.string(),
  query: z.string().min(1),
  error_summary: z.string().nullable(),
  route_status: searchRouteStatusSchema.nullable().optional(),
  availability: searchAvailabilitySchema.nullable().optional(),
  execution_mode: searchExecutionModeSchema.nullable().optional(),
  next_action: z.string().max(240).nullable().optional(),
})

export const runSchema = z.object({
  run_id: z.string(),
  task_id: z.string(),
  status: z.enum(['queued', 'running', 'waiting_human', 'verifying', 'succeeded', 'partial_failure', 'failed', 'cancelled']),
  current_step: z.string(),
  retry_count: z.number().int().nonnegative(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  updated_at: z.string(),
  run_type: z.enum(['acquisition', 'discovery']).nullable().optional(),
  adapter_outcomes: z.array(discoveryAdapterOutcomeSchema).optional(),
  result_count: z.number().int().nonnegative().nullable().optional(),
  error_summary: z.string().nullable().optional(),
  general_web_configured: z.boolean().optional(),
  search_plan: searchPlanSchema.nullable().optional(),
  local_result_count: z.number().int().nonnegative().optional(),
  retry_of_run_id: z.string().nullable().optional(),
  retry_source_id: z.string().nullable().optional(),
})

export const runStepSchema = z.object({
  step_id: z.string(),
  run_id: z.string(),
  order_index: z.number().int().nonnegative(),
  name: z.string(),
  status: z.enum([
    'pending',
    'running',
    'waiting_human',
    'succeeded',
    'retryable_failed',
    'failed',
    'skipped',
    'cancelled',
  ]),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  duration_ms: z.number().int().nonnegative().nullable(),
  error_code: z.string().nullable(),
  redacted_message: z.string().nullable(),
  retryable: z.boolean(),
  adapter_id: z.string().nullable().optional(),
  candidate_count: z.number().int().nonnegative().nullable().optional(),
  query: z.string().nullable().optional(),
  source_id: z.string().nullable().optional(),
  target_platform: searchPlatformSchema.nullable().optional(),
  connector_kind: searchConnectorKindSchema.nullable().optional(),
  execution_mode: searchExecutionModeSchema.nullable().optional(),
  activation: searchActivationSchema.nullable().optional(),
  availability: searchAvailabilitySchema.nullable().optional(),
  route_status: searchRouteStatusSchema.nullable().optional(),
  next_action: z.string().max(240).nullable().optional(),
  action_url: z.string().nullable().optional(),
})

export const candidateAdvanceResultSchema = z.object({
  task: taskSchema,
  candidate: candidateSchema,
  run: runSchema,
  operation_receipt: operationReceiptSchema,
  next_action: z.enum(['confirm_manual_relay', 'start_public_acquisition']),
})

export const archiveRecordSchema = z.object({
  archive_id: z.string(),
  resource_id: z.string(),
  local_path: z.string(),
  file_size: z.number().int().nonnegative(),
  sha256: z.string(),
  mime_type: z.string(),
  acquisition_method: z.enum(['direct', 'manual_relay', 'metadata_only']),
  integrity_status: z.enum(['pending', 'valid', 'warning', 'blocked']),
  scan_status: z.enum(['pending', 'clean', 'warning', 'blocked']),
  acquired_at: z.string(),
})

export const archiveVerifyIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  severity: z.enum(['warning', 'blocked']),
})

export const archiveHealthSchema = z.object({
  archive_id: z.string(),
  resource_id: z.string(),
  status: z.enum(['valid', 'warning', 'blocked']),
  checked_at: z.string(),
  issues: z.array(archiveVerifyIssueSchema),
})

export const archiveVerifyResultSchema = z.object({
  archive_id: z.string(),
  status: z.enum(['valid', 'warning', 'blocked']),
  issues: z.array(archiveVerifyIssueSchema),
  health: archiveHealthSchema.nullable(),
})

export const manualRelayConfirmationResultSchema = z.object({
  task: taskSchema,
  confirmation: manualRelayConfirmationSchema,
  operation_receipt: operationReceiptSchema,
})

export const localResourceImportResultSchema = z.object({
  resource: resourceSchema,
  archive_record: archiveRecordSchema,
  correlation_status: z.enum(['complete', 'partial']),
  operation_receipt: operationReceiptSchema.nullable(),
  next_action: z.literal('verify_archive'),
})

export const taskDiscoveryResultSchema = z.object({
  task: taskSchema,
  run: runSchema,
  candidates: z.array(candidateSchema),
  adapter_outcomes: z.array(discoveryAdapterOutcomeSchema),
  general_web_configured: z.boolean(),
  partial_failure: z.boolean(),
  failures: z.array(z.string()),
  search_plan: searchPlanSchema.nullable().optional(),
  local_matches: z.array(localSearchMatchSchema).optional(),
})

export const publicDownloadResultSchema = z.object({
  run: runSchema,
  resource: resourceSchema,
  archive_record: archiveRecordSchema,
})

export const manifestResourceSchema = resourceSchema.omit({
  exported: true,
  risk_level: true,
  metadata_version: true,
})

export const resourceMetadataRevisionSchema = z.object({
  revision_id: z.string().min(1),
  resource_id: z.string().min(1),
  version: z.number().int().positive(),
  operation: z.enum(['seed', 'update', 'restore']),
  metadata: z.record(z.string(), z.unknown()),
  previous_revision_id: z.string().nullable(),
  actor: z.enum(['system', 'user']),
  created_at: z.string(),
})

export const retentionSettingsSchema = z.object({
  audit_retention_days: z.number().int().positive(),
  run_event_retention_days: z.number().int().positive(),
})

export const retentionPruneResultSchema = z.object({
  preview: z.boolean(),
  audit_event_candidates: z.number().int().nonnegative(),
  run_event_candidates: z.number().int().nonnegative(),
  deleted_audit_events: z.number().int().nonnegative(),
  deleted_run_events: z.number().int().nonnegative(),
  protected_audit_reference_count: z.number().int().nonnegative(),
})

export type RetentionSettings = z.infer<typeof retentionSettingsSchema>
export type RetentionPruneResult = z.infer<typeof retentionPruneResultSchema>

export const manifestExportSchema = z.object({
  manifest_version: z.string(),
  generated_at: z.string(),
  export_target: z.string(),
  export_path: z.string().nullable().optional(),
  resources: z.array(manifestResourceSchema),
  audit_refs: z.array(z.string()),
  no_secrets: z.boolean(),
  preview_id: z.string().nullable().optional(),
  selection_digest: z.string().nullable().optional(),
  operation_receipt: operationReceiptSchema.nullable().optional(),
})

export const manifestValidationIssueSchema = z.object({
  code: z.string(),
  resource_id: z.string().nullable().optional(),
  message: z.string(),
  severity: z.enum(['warning', 'blocked']),
  metadata: z.record(z.string(), z.unknown()),
})

export const manifestValidationSchema = z.object({
  validation_id: z.string(),
  generated_at: z.string(),
  status: z.enum(['valid', 'warning', 'blocked']),
  warnings: z.array(manifestValidationIssueSchema),
  errors: z.array(manifestValidationIssueSchema),
  resource_ids: z.array(z.string()),
})

export const manifestPreviewSchema = z.object({
  preview_id: z.string().min(1),
  selection_digest: z.string().length(64),
  manifest: manifestExportSchema,
  validation: manifestValidationSchema,
})

export const resourceReadinessPreviewSchema = z.object({
  resource_id: z.string(),
  checked_at: z.string(),
  status: z.enum(['valid', 'review', 'blocked', 'unavailable']),
  archive: archiveRecordSchema.nullable(),
  archive_health: archiveHealthSchema.nullable(),
  archive_scope: z.enum(['managed_file', 'record_only', 'unavailable', 'ambiguous']),
  manifest_preview: manifestPreviewSchema.nullable(),
  issues: z.array(archiveVerifyIssueSchema),
})

export const auditEventSchema = z.object({
  event_id: z.string(),
  timestamp: z.string(),
  actor: z.enum(['system', 'user']),
  action: z.string(),
  task_or_resource: z.string(),
  result: z.enum(['ok', 'warning', 'blocked', 'failed']),
  duration_ms: z.number(),
  redacted: z.boolean(),
  detail: z.string(),
})

export const auditEventPageSchema = z.object({
  items: z.array(auditEventSchema),
  next_cursor: z.string().nullable(),
})

export const sourceAdapterSchema = z.object({
  adapter_id: z.string(),
  label: z.string(),
  category: z.string(),
  status: z.enum(['ready', 'needs_human', 'disabled', 'blocked']),
  capabilities: z.record(z.string(), z.boolean()),
  boundary_rules: z.array(z.string()),
  last_run_at: z.string().nullable(),
})

export const adapterHealthSchema = z.object({
  adapter_id: z.string(),
  status: z.enum(['healthy', 'degraded', 'offline']),
  latest_run_id: z.string().nullable(),
  latest_error: z.string().nullable(),
  checked_at: z.string(),
  rate_limit_remaining: z.number().int().nonnegative().nullable(),
})

export const accountMetadataSchema = z.object({
  site: z.string(),
  account_label: z.string(),
  external_password_manager_ref: z.string().nullable(),
  sensitive_flow: z.string(),
  last_relay_at: z.string().nullable(),
  notes: z.string().nullable(),
  extra: z.record(z.string(), z.unknown()).optional(),
})

export const safeApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().trim().min(1).max(120),
    message: z.string().trim().min(1).max(500),
    retryable: z.boolean(),
    operation_id: z.string().trim().min(1).max(200).optional(),
  }),
})

export const workItemBlockerSchema = z.object({
  code: z.string().trim().min(1),
  message: z.string().trim().min(1),
  severity: z.enum(['warning', 'blocked']),
  retryable: z.boolean().default(false),
})

export const workItemViewSchema = z.object({
  task: taskSchema,
  candidate_ids: z.array(z.string()),
  run_ids: z.array(z.string()),
  resource_ids: z.array(z.string()),
  archive_ids: z.array(z.string()),
  correlation_status: z.enum(['complete', 'partial']),
  missing_links: z.array(z.string()),
  blockers: z.array(workItemBlockerSchema),
  next_action: z.string().trim().min(1),
  last_durable_event_id: z.string().nullable(),
})

export const workbenchSummarySchema = z.object({
  recovery_queue: z.array(workItemViewSchema),
  active_queue: z.array(workItemViewSchema),
  counts: z.record(z.string(), z.number().int().nonnegative()),
  server_time: z.string(),
})

export const discoveryRunSummarySchema = z.object({
  task: taskSchema,
  run: runSchema,
  candidates: z.array(candidateSchema),
  adapter_outcomes: z.array(discoveryAdapterOutcomeSchema),
  general_web_configured: z.boolean(),
  search_plan: searchPlanSchema.nullable().optional(),
  local_matches: z.array(localSearchMatchSchema).optional(),
})

export const discoveryProviderScopeSchema = z.object({
  adapters: z.array(z.object({
    adapter_id: z.string().min(1),
    display_name: z.string().min(1),
  })),
  general_web_configured: z.boolean(),
  connectors: z.array(searchConnectorDescriptorSchema).optional(),
})

export const dashboardSchema = z.object({
  tasks: z.array(taskSchema),
  candidates: z.array(candidateSchema),
  resources: z.array(resourceSchema),
  dedupe_groups: z.array(dedupeGroupDetailSchema),
  audit_events: z.array(auditEventSchema),
  source_adapters: z.array(sourceAdapterSchema),
  account_metadata: z.array(accountMetadataSchema),
  focused_discovery: discoveryRunSummarySchema.nullable(),
  discovery_scope: discoveryProviderScopeSchema,
})

export const routeKeySchema = z.enum([
  'home',
  'candidates',
  'sources',
  'execution',
  'library',
  'handoff',
  'audit',
  'accounts',
  'settings',
])

export type RiskLevel = z.infer<typeof riskLevelSchema>
export type TaskStatus = z.infer<typeof taskStatusSchema>
export type SearchMode = z.infer<typeof searchModeSchema>
export type SearchPlatform = z.infer<typeof searchPlatformSchema>
export type SearchRouteStatus = z.infer<typeof searchRouteStatusSchema>
export type SearchConnectorKind = z.infer<typeof searchConnectorKindSchema>
export type SearchExecutionMode = z.infer<typeof searchExecutionModeSchema>
export type SearchAvailability = z.infer<typeof searchAvailabilitySchema>
export type SearchActivation = z.infer<typeof searchActivationSchema>
export type SearchIntent = z.infer<typeof searchIntentSchema>
export type SearchPlanStep = z.infer<typeof searchPlanStepSchema>
export type SearchPlan = z.infer<typeof searchPlanSchema>
export type LocalSearchMatch = z.infer<typeof localSearchMatchSchema>
export type SearchConnectorDescriptor = z.infer<typeof searchConnectorDescriptorSchema>
export type SearchPlanPreview = z.infer<typeof searchPlanPreviewSchema>
export type Task = z.infer<typeof taskSchema>
export type Candidate = z.infer<typeof candidateSchema>
export type SearchRelaySourceResult = z.infer<typeof searchRelaySourceResultSchema>
export type Resource = z.infer<typeof resourceSchema>
export type Run = z.infer<typeof runSchema>
export type RunStep = z.infer<typeof runStepSchema>
export type CandidateAdvanceResult = z.infer<typeof candidateAdvanceResultSchema>
export type DiscoveryAdapterOutcome = z.infer<typeof discoveryAdapterOutcomeSchema>
export type DiscoveryRunSummary = z.infer<typeof discoveryRunSummarySchema>
export type DiscoveryProviderScope = z.infer<typeof discoveryProviderScopeSchema>
export type ArchiveRecord = z.infer<typeof archiveRecordSchema>
export type ArchiveVerifyIssue = z.infer<typeof archiveVerifyIssueSchema>
export type ArchiveHealth = z.infer<typeof archiveHealthSchema>
export type ArchiveVerifyResult = z.infer<typeof archiveVerifyResultSchema>
export type ManualRelayConfirmation = z.infer<typeof manualRelayConfirmationSchema>
export type ManualRelayConfirmationResult = z.infer<typeof manualRelayConfirmationResultSchema>
export type LocalResourceImportResult = z.infer<typeof localResourceImportResultSchema>
export type TaskDiscoveryResult = z.infer<typeof taskDiscoveryResultSchema>
export type PublicDownloadResult = z.infer<typeof publicDownloadResultSchema>
export type ResourceMetadataRevision = z.infer<typeof resourceMetadataRevisionSchema>
export type DedupeGroupDetail = z.infer<typeof dedupeGroupDetailSchema>
export type ManifestExport = z.infer<typeof manifestExportSchema>
export type ManifestPreview = z.infer<typeof manifestPreviewSchema>
export type ResourceReadinessPreview = z.infer<typeof resourceReadinessPreviewSchema>
export type AuditEvent = z.infer<typeof auditEventSchema>
export type AuditEventPage = z.infer<typeof auditEventPageSchema>
export type SourceAdapter = z.infer<typeof sourceAdapterSchema>
export type AdapterHealth = z.infer<typeof adapterHealthSchema>
export type AccountMetadata = z.infer<typeof accountMetadataSchema>
export type SafeApiErrorEnvelope = z.infer<typeof safeApiErrorEnvelopeSchema>
export type WorkItemBlocker = z.infer<typeof workItemBlockerSchema>
export type WorkItemView = z.infer<typeof workItemViewSchema>
export type WorkbenchSummary = z.infer<typeof workbenchSummarySchema>
export type Dashboard = z.infer<typeof dashboardSchema>
export type RouteKey = z.infer<typeof routeKeySchema>
export type CandidateDecisionPreview = z.infer<typeof candidateDecisionPreviewSchema>
export type OperationReceipt = z.infer<typeof operationReceiptSchema>

export function isEligibleForPublicDownload(candidate: Candidate): boolean {
  return candidate.decision === 'confirmed'
    && candidate.acquisition_method === 'direct'
    && candidate.authorization_status === 'authorized'
    && candidate.routing?.route === 'direct_acquire'
}

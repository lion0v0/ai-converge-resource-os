import type {
  Dashboard,
  DiscoveryAdapterOutcome,
  DiscoveryProviderScope,
  DiscoveryRunSummary,
  LocalSearchMatch,
  SearchAvailability,
  SearchConnectorKind,
  SearchExecutionMode,
  SearchPlan,
  SearchPlatform,
  SearchRouteStatus,
  Task,
  TaskDiscoveryResult,
} from './schemas'

export type DiscoveryUiAdapter = Pick<DiscoveryAdapterOutcome, 'adapter_id' | 'display_name' | 'candidate_count' | 'error_summary'> & {
  source_id: string
  status: SearchRouteStatus | 'pending'
  route_status: SearchRouteStatus
  availability: SearchAvailability | null
  execution_mode: SearchExecutionMode | null
  next_action: string | null
  target_platform: SearchPlatform | null
  connector_kind: SearchConnectorKind | null
  action_url: string | null
}

export type DiscoveryUiState = {
  task: Task
  taskId: string
  query: string
  status: 'running' | 'waiting_human' | 'succeeded' | 'partial_failure' | 'failed'
  startedAt: string
  finishedAt: string | null
  runId: string | null
  adapterOutcomes: DiscoveryUiAdapter[]
  candidateCount: number
  generalWebConfigured: boolean
  errorMessage: string | null
  searchPlan: SearchPlan | null
  localMatches: LocalSearchMatch[]
}

function discoveryUiStatus(status: string): DiscoveryUiState['status'] {
  if (status === 'running' || status === 'queued') return 'running'
  if (status === 'waiting_human') return 'waiting_human'
  if (status === 'partial_failure') return 'partial_failure'
  if (status === 'failed' || status === 'cancelled') return 'failed'
  return 'succeeded'
}

function routeStatusFromOutcome(outcome: DiscoveryAdapterOutcome): SearchRouteStatus {
  if (outcome.route_status) return outcome.route_status
  if (outcome.status === 'failed') return 'failed'
  if (outcome.status === 'empty') return 'empty'
  return outcome.candidate_count > 0 ? 'found' : 'empty'
}

function discoveryUiAdapterFromOutcome(outcome: DiscoveryAdapterOutcome): DiscoveryUiAdapter {
  const routeStatus = routeStatusFromOutcome(outcome)
  return {
    adapter_id: outcome.adapter_id,
    source_id: outcome.adapter_id,
    display_name: outcome.display_name,
    status: routeStatus,
    route_status: routeStatus,
    candidate_count: outcome.candidate_count,
    error_summary: outcome.error_summary,
    availability: outcome.availability ?? null,
    execution_mode: outcome.execution_mode ?? null,
    next_action: outcome.next_action ?? null,
    target_platform: null,
    connector_kind: null,
    action_url: null,
  }
}

function discoveryUiAdapters(
  outcomes: DiscoveryAdapterOutcome[],
  searchPlan: SearchPlan | null,
): DiscoveryUiAdapter[] {
  if (!searchPlan) return outcomes.map(discoveryUiAdapterFromOutcome)

  const outcomesBySource = new Map(outcomes.map((outcome) => [outcome.adapter_id, outcome]))
  const planned = searchPlan.steps.map((step): DiscoveryUiAdapter => {
    const outcome = outcomesBySource.get(step.source_id)
    const routeStatus = outcome?.route_status ?? step.route_status
    return {
      adapter_id: outcome?.adapter_id ?? step.source_id,
      source_id: step.source_id,
      display_name: outcome?.display_name ?? step.display_name,
      status: routeStatus,
      route_status: routeStatus,
      candidate_count: outcome?.candidate_count ?? step.candidate_count,
      error_summary: outcome?.error_summary ?? step.safe_error_summary,
      availability: outcome?.availability ?? step.availability,
      execution_mode: outcome?.execution_mode ?? step.execution_mode,
      next_action: outcome?.next_action ?? step.next_action,
      target_platform: step.target_platform,
      connector_kind: step.connector_kind,
      action_url: step.action_url,
    }
  })
  const plannedSourceIds = new Set(searchPlan.steps.map((step) => step.source_id))
  const unplanned = outcomes
    .filter((outcome) => !plannedSourceIds.has(outcome.adapter_id))
    .map(discoveryUiAdapterFromOutcome)
  return [...planned, ...unplanned]
}

export function createPendingDiscoveryUiState(
  task: Task,
  scope: DiscoveryProviderScope,
  startedAt = new Date().toISOString(),
  searchPlan: SearchPlan | null = null,
): DiscoveryUiState {
  const adapterOutcomes = searchPlan
    ? discoveryUiAdapters([], searchPlan)
    : scope.adapters.map((adapter): DiscoveryUiAdapter => ({
        ...adapter,
        source_id: adapter.adapter_id,
        status: 'pending',
        route_status: 'planned',
        candidate_count: 0,
        error_summary: null,
        availability: null,
        execution_mode: null,
        next_action: null,
        target_platform: null,
        connector_kind: null,
        action_url: null,
      }))
  return {
    task,
    taskId: task.task_id,
    query: task.title,
    status: 'running',
    startedAt,
    finishedAt: null,
    runId: null,
    adapterOutcomes,
    candidateCount: 0,
    generalWebConfigured: scope.general_web_configured,
    errorMessage: null,
    searchPlan,
    localMatches: [],
  }
}

export function completeDiscoveryUiState(result: TaskDiscoveryResult): DiscoveryUiState {
  const searchPlan = result.search_plan ?? result.run.search_plan ?? null
  return {
    task: result.task,
    taskId: result.task.task_id,
    query: result.task.title,
    status: discoveryUiStatus(result.run.status),
    startedAt: result.run.started_at,
    finishedAt: result.run.finished_at,
    runId: result.run.run_id,
    adapterOutcomes: discoveryUiAdapters(result.adapter_outcomes, searchPlan),
    candidateCount: result.candidates.length,
    generalWebConfigured: result.general_web_configured,
    searchPlan,
    localMatches: result.local_matches ?? [],
    errorMessage: result.failures.length ? result.failures.join('；') : result.run.error_summary ?? null,
  }
}

export function discoveryCompletionRoute(result: TaskDiscoveryResult): 'candidates' | 'execution' {
  const hasReviewableResults = result.candidates.length > 0 || (result.local_matches?.length ?? 0) > 0
  return result.run.status === 'waiting_human' && !hasReviewableResults ? 'execution' : 'candidates'
}

export function discoveryUiStateFromSummary(summary: DiscoveryRunSummary): DiscoveryUiState {
  const searchPlan = summary.search_plan ?? summary.run.search_plan ?? null
  return {
    task: summary.task,
    taskId: summary.task.task_id,
    query: summary.task.title,
    status: discoveryUiStatus(summary.run.status),
    startedAt: summary.run.started_at,
    finishedAt: summary.run.finished_at,
    runId: summary.run.run_id,
    adapterOutcomes: discoveryUiAdapters(summary.adapter_outcomes, searchPlan),
    candidateCount: summary.candidates.length,
    generalWebConfigured: summary.general_web_configured,
    searchPlan,
    localMatches: summary.local_matches ?? [],
    errorMessage: summary.run.error_summary ?? null,
  }
}

export function failDiscoveryUiState(
  state: DiscoveryUiState,
  errorMessage: string,
  finishedAt = new Date().toISOString(),
): DiscoveryUiState {
  return {
    ...state,
    status: 'failed',
    finishedAt,
    errorMessage,
  }
}

export function mergeDiscoveryResultIntoDashboard(
  dashboard: Dashboard,
  result: TaskDiscoveryResult,
): Dashboard {
  const resultCandidateIds = new Set(result.candidates.map((candidate) => candidate.candidate_id))
  const searchPlan = result.search_plan !== undefined ? result.search_plan : result.run.search_plan
  return {
    ...dashboard,
    tasks: [result.task, ...dashboard.tasks.filter((task) => task.task_id !== result.task.task_id)],
    candidates: [
      ...result.candidates,
      ...dashboard.candidates.filter((candidate) => !resultCandidateIds.has(candidate.candidate_id)),
    ],
    focused_discovery: {
      task: result.task,
      run: result.run,
      candidates: result.candidates,
      adapter_outcomes: result.adapter_outcomes,
      general_web_configured: result.general_web_configured,
      ...(searchPlan !== undefined ? { search_plan: searchPlan } : {}),
      ...(result.local_matches !== undefined ? { local_matches: result.local_matches } : {}),
    },
  }
}

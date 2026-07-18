const contextKeys = ['task', 'candidate', 'run', 'resource'] as const
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export type WorkItemContext = Partial<Record<(typeof contextKeys)[number], string>>

export function parseWorkItemContext(input: URLSearchParams | string): WorkItemContext {
  const query = typeof input === 'string'
    ? new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
    : input
  const context: WorkItemContext = {}

  for (const key of contextKeys) {
    const value = query.get(key)
    if (value !== null && identifierPattern.test(value)) {
      context[key] = value
    }
  }

  return context
}

export function serializeWorkItemContext(context: WorkItemContext): string {
  const query = new URLSearchParams()

  for (const key of contextKeys) {
    const value = context[key]
    if (value !== undefined && identifierPattern.test(value)) {
      query.set(key, value)
    }
  }

  const serialized = query.toString()
  return serialized ? `?${serialized}` : ''
}

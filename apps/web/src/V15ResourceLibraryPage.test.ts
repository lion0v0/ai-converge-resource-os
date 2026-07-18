import { describe, expect, it } from 'vitest'
import { filterResourcesForReference, metadataEditorMode, preserveReferenceSelection } from './V15ResourceLibraryPage'
import { mockDashboard } from './lib/mockData'

describe('resource library reference selection', () => {
  it('keeps the inspected resource selected while its compact inspector is open', () => {
    expect(preserveReferenceSelection('res-1', true)).toBe('res-1')
  })
})

describe('resource library metadata workspace', () => {
  it('keeps the reference workspace in summary mode until the user explicitly edits metadata', () => {
    expect(metadataEditorMode('res-1', false)).toBe('summary')
    expect(metadataEditorMode('res-1', true)).toBe('editor')
    expect(metadataEditorMode(null, true)).toBe('summary')
  })
})

describe('resource library reference filters', () => {
  it('combines source, type, risk, and export status without inventing a server-side query', () => {
    const selected = mockDashboard.resources[0]
    const filters = {
      source: selected.source_name,
      resourceType: selected.resource_type,
      risk: selected.risk_level,
      exportStatus: selected.exported ? 'ready' as const : 'pending' as const,
    }
    const matched = filterResourcesForReference(mockDashboard.resources, filters)

    expect(matched).toEqual(mockDashboard.resources.filter((item) => (
      item.source_name === filters.source
      && item.resource_type === filters.resourceType
      && item.risk_level === filters.risk
      && (filters.exportStatus === 'ready' ? item.exported : !item.exported)
    )))
  })
})

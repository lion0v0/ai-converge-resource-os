import { describe, expect, it } from 'vitest'
import { parseWorkItemContext, serializeWorkItemContext } from './workItemContext'

describe('Work Item URL context', () => {
  it('parses only identifier keys and omits privacy-bearing and arbitrary keys', () => {
    const query = new URLSearchParams({
      task: 'task_001',
      candidate: 'cand-002',
      run: 'run_003',
      resource: 'res_004',
      source_url: 'https://private.example.test/resource?token=secret',
      local_path: 'E:/private/archive.pdf',
      filename: 'private-notes.pdf',
      note: 'account relay note',
      view: 'debug',
    })

    expect(parseWorkItemContext(query)).toEqual({
      task: 'task_001',
      candidate: 'cand-002',
      run: 'run_003',
      resource: 'res_004',
    })
  })

  it('rejects URL, local path, filename, and free-text values in identifier slots', () => {
    expect(parseWorkItemContext(new URLSearchParams({
      task: 'https://private.example.test/task/1',
      candidate: 'E:/private/candidate',
      run: 'relay-notes.txt',
      resource: 'authorization note',
    }))).toEqual({})
  })

  it('serializes identifiers in canonical order and omits runtime extras', () => {
    const context = {
      resource: 'res_004',
      task: 'task_001',
      candidate: 'https://private.example.test/candidate/2',
      run: 'run_003',
      source_url: 'https://private.example.test/resource?token=secret',
      local_path: 'E:/private/archive.pdf',
      filename: 'private-notes.pdf',
      note: 'account relay note',
      arbitrary: 'debug',
    }

    expect(serializeWorkItemContext(context)).toBe('?task=task_001&run=run_003&resource=res_004')
  })
})

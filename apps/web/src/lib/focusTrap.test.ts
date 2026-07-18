import { describe, expect, it } from 'vitest'

import { nextFocusTrapIndex } from './focusTrap'

describe('nextFocusTrapIndex', () => {
  it('cycles forward from the last item to the first', () => {
    expect(nextFocusTrapIndex(2, 1, 3)).toBe(0)
  })

  it('cycles backward from the first item to the last', () => {
    expect(nextFocusTrapIndex(0, -1, 3)).toBe(2)
  })

  it('moves within the focusable range', () => {
    expect(nextFocusTrapIndex(1, 1, 3)).toBe(2)
    expect(nextFocusTrapIndex(1, -1, 3)).toBe(0)
  })

  it('returns -1 when there are no focusable items', () => {
    expect(nextFocusTrapIndex(0, 1, 0)).toBe(-1)
  })
})

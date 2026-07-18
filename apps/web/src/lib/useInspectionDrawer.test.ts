import { describe, expect, it } from 'vitest'
import { inspectionDrawerDefaultVisible } from './useInspectionDrawer'

describe('inspection drawer desktop defaults', () => {
  it('keeps the reference inspector persistent only at wide desktop widths', () => {
    expect(inspectionDrawerDefaultVisible(1920)).toBe(true)
    expect(inspectionDrawerDefaultVisible(1568)).toBe(true)
    expect(inspectionDrawerDefaultVisible(1536)).toBe(true)
    expect(inspectionDrawerDefaultVisible(1535)).toBe(false)
    expect(inspectionDrawerDefaultVisible(1440)).toBe(false)
    expect(inspectionDrawerDefaultVisible(1366)).toBe(false)
    expect(inspectionDrawerDefaultVisible(1439)).toBe(false)
    expect(inspectionDrawerDefaultVisible(1280)).toBe(false)
    expect(inspectionDrawerDefaultVisible(1024)).toBe(false)
  })
})

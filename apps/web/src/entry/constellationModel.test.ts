import { describe, expect, it } from 'vitest'
import {
  constellationPoint,
  constellationStageForProgress,
  constellationTransitionForProgress,
  createConstellationParticles,
  particleCountForViewport,
  type ConstellationStageId,
} from './constellationModel'

describe('entry constellation model', () => {
  it('caps particle density by viewport and disables looping particles for reduced motion', () => {
    expect(particleCountForViewport(1920, false)).toBe(3000)
    expect(particleCountForViewport(1440, false)).toBeGreaterThanOrEqual(2200)
    expect(particleCountForViewport(1024, false)).toBeLessThan(2200)
    expect(particleCountForViewport(390, false)).toBeLessThanOrEqual(800)
    expect(particleCountForViewport(1440, true)).toBeGreaterThanOrEqual(700)
    expect(particleCountForViewport(1440, true)).toBeLessThan(1200)
  })

  it('maps page progress to the four semantic stages', () => {
    expect(constellationStageForProgress(0.05).id).toBe('discover')
    expect(constellationStageForProgress(0.4).id).toBe('review')
    expect(constellationStageForProgress(0.68).id).toBe('relay')
    expect(constellationStageForProgress(0.95).id).toBe('manifest')
    expect(constellationStageForProgress(-2).id).toBe('discover')
    expect(constellationStageForProgress(4).id).toBe('manifest')
  })

  it('returns a bounded transition with the final stage held steady', () => {
    expect(constellationTransitionForProgress(0.33)).toMatchObject({ from: 'review', to: 'relay' })
    expect(constellationTransitionForProgress(0.33).mix).toBeGreaterThanOrEqual(0)
    expect(constellationTransitionForProgress(0.33).mix).toBeLessThanOrEqual(1)
    expect(constellationTransitionForProgress(1)).toEqual({ from: 'manifest', to: 'manifest', mix: 0 })
  })

  it('creates a deterministic semantic particle population', () => {
    const first = createConstellationParticles(12, 408)
    const second = createConstellationParticles(12, 408)

    expect(first).toEqual(second)
    expect(new Set(first.map((particle) => particle.tone))).toEqual(new Set(['trusted', 'relay', 'blocked', 'archive']))
    expect(first.every((particle) => particle.depth >= 0.35 && particle.depth <= 1)).toBe(true)
  })

  it('keeps every stage formation inside normalized canvas bounds', () => {
    const particles = createConstellationParticles(64, 408)
    const stages: ConstellationStageId[] = ['discover', 'review', 'relay', 'manifest']

    for (const stage of stages) {
      particles.forEach((particle, index) => {
        const point = constellationPoint(particle, index, particles.length, stage)
        expect(point.x).toBeGreaterThanOrEqual(0.02)
        expect(point.x).toBeLessThanOrEqual(0.98)
        expect(point.y).toBeGreaterThanOrEqual(0.04)
        expect(point.y).toBeLessThanOrEqual(0.96)
        expect(point.z).toBeGreaterThanOrEqual(-1)
        expect(point.z).toBeLessThanOrEqual(1)
      })
    }
  })
  it('keeps trusted flow dominant without losing semantic exception tones', () => {
    const particles = createConstellationParticles(120, 408)
    const trustedCount = particles.filter((particle) => particle.tone === 'trusted').length

    expect(trustedCount).toBeGreaterThanOrEqual(84)
    expect(new Set(particles.map((particle) => particle.tone))).toEqual(
      new Set(['trusted', 'relay', 'blocked', 'archive']),
    )
  })
})
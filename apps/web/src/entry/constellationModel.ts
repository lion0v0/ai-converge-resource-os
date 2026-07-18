export type ConstellationStageId = 'discover' | 'review' | 'relay' | 'manifest'
export type ConstellationTone = 'trusted' | 'relay' | 'blocked' | 'archive'

export type ConstellationStage = {
  id: ConstellationStageId
  label: string
  status: string
}

export type ConstellationTransition = {
  from: ConstellationStageId
  to: ConstellationStageId
  mix: number
}

export type ConstellationParticle = {
  id: number
  seedX: number
  seedY: number
  seedZ: number
  phase: number
  depth: number
  size: number
  tone: ConstellationTone
}

export type NormalizedPoint = {
  x: number
  y: number
  z: number
}

export const constellationStages: readonly ConstellationStage[] = [
  { id: 'discover', label: '发现', status: '资源正在汇入' },
  { id: 'review', label: '审查', status: '可信度与授权检查' },
  { id: 'relay', label: '人工接力', status: '敏感步骤等待确认' },
  { id: 'manifest', label: '归档交接', status: 'Manifest 正在成形' },
]

const toneCycle: readonly ConstellationTone[] = [
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'trusted',
  'relay',
  'blocked',
  'archive',
]

export function particleCountForViewport(width: number, reducedMotion: boolean): number {
  if (reducedMotion) return 800
  if (width <= 480) return 640
  if (width <= 900) return 1200
  if (width <= 1280) return 1800
  if (width <= 1600) return 2400
  return 3000
}

export function constellationStageForProgress(progress: number): ConstellationStage {
  const bounded = clamp(progress, 0, 1)
  const index = Math.min(constellationStages.length - 1, Math.floor(bounded * constellationStages.length))
  return constellationStages[index]
}

export function constellationTransitionForProgress(progress: number): ConstellationTransition {
  const bounded = clamp(progress, 0, 1)
  if (bounded >= 1) return { from: 'manifest', to: 'manifest', mix: 0 }

  const scaled = bounded * constellationStages.length
  const fromIndex = Math.min(constellationStages.length - 1, Math.floor(scaled))
  const toIndex = Math.min(constellationStages.length - 1, fromIndex + 1)
  const localProgress = scaled - fromIndex

  return {
    from: constellationStages[fromIndex].id,
    to: constellationStages[toIndex].id,
    mix: smoothStep(localProgress),
  }
}

export function createConstellationParticles(count: number, seed = 408): ConstellationParticle[] {
  const random = seededRandom(seed)
  const randomZ = seededRandom(seed ^ 0x9e3779b9)
  return Array.from({ length: Math.max(0, count) }, (_, index) => ({
    id: index,
    seedX: random(),
    seedY: random(),
    seedZ: randomZ(),
    phase: random() * Math.PI * 2,
    depth: 0.35 + random() * 0.65,
    size: 0.7 + random() * 1.6,
    tone: toneCycle[index % toneCycle.length],
  }))
}

export function constellationPoint(
  particle: ConstellationParticle,
  index: number,
  total: number,
  stage: ConstellationStageId,
): NormalizedPoint {
  const point = stage === 'discover'
    ? discoverPoint(particle, index)
    : stage === 'review'
      ? reviewPoint(particle, index, total)
      : stage === 'relay'
        ? relayPoint(particle, index, total)
        : manifestPoint(particle, index, total)

  return {
    x: clamp(point.x, 0.02, 0.98),
    y: clamp(point.y, 0.04, 0.96),
    z: clamp(point.z, -1, 1),
  }
}

function discoverPoint(particle: ConstellationParticle, index: number): NormalizedPoint {
  if (index % 9 === 0) {
    const progress = particle.seedX
    const taper = 1 - progress
    return {
      x: 0.06 + progress * 0.6,
      y: 0.48 + (particle.seedY - 0.5) * 0.72 * taper + Math.sin(particle.phase) * 0.025,
      z: (particle.seedZ * 2 - 1) * (0.92 - progress * 0.48),
    }
  }

  const angle = particle.phase + particle.seedY * Math.PI * 2 + index * 0.17
  const vertical = particle.seedZ * 2 - 1
  const crossSection = Math.sqrt(Math.max(0, 1 - vertical * vertical))
  const radius = 0.12 + Math.cbrt(particle.seedX) * 0.54
  return {
    x: 0.71 + Math.cos(angle) * crossSection * radius * 0.36,
    y: 0.48 + Math.sin(angle) * crossSection * radius * 0.29,
    z: vertical * radius,
  }
}

function reviewPoint(particle: ConstellationParticle, index: number, total: number): NormalizedPoint {
  const gateCount = 4
  const gate = index % gateCount
  const slot = Math.floor(index / gateCount)
  const gatePopulation = Math.max(1, Math.ceil((Math.max(1, total) - gate) / gateCount))
  const perimeter = ((slot + particle.seedY * 0.25) / gatePopulation) * 4
  const edge = Math.min(3, Math.floor(perimeter))
  const edgeProgress = perimeter - edge
  const halfWidth = 0.034 + gate * 0.003
  const halfHeight = 0.32 - gate * 0.018

  const localX = edge === 0
    ? -halfWidth + edgeProgress * halfWidth * 2
    : edge === 1
      ? halfWidth
      : edge === 2
        ? halfWidth - edgeProgress * halfWidth * 2
        : -halfWidth
  const localY = edge === 0
    ? -halfHeight
    : edge === 1
      ? -halfHeight + edgeProgress * halfHeight * 2
      : edge === 2
        ? halfHeight
        : halfHeight - edgeProgress * halfHeight * 2

  return {
    x: 0.5 + gate * 0.13 + localX + (particle.seedX - 0.5) * 0.006,
    y: 0.5 + localY,
    z: -0.75 + gate * 0.5 + (particle.seedZ - 0.5) * 0.06,
  }
}

function relayPoint(particle: ConstellationParticle, index: number, total: number): NormalizedPoint {
  const ringCount = 3
  const ring = index % ringCount
  const slot = Math.floor(index / ringCount)
  const ringPopulation = Math.max(1, Math.ceil((Math.max(1, total) - ring) / ringCount))
  const angle = (slot / ringPopulation) * Math.PI * 2 + particle.phase * 0.08
  const inclination = [-0.85, 0.12, 0.85][ring]
  const radiusX = 0.145 + ring * 0.038
  const radiusY = 0.18 + ring * 0.025
  const cosine = Math.cos(angle)
  const sine = Math.sin(angle)
  return {
    x: 0.7 + cosine * radiusX,
    y: 0.49 + sine * radiusY * Math.cos(inclination) + cosine * 0.025 * Math.sin(inclination),
    z: sine * 0.78 * Math.sin(inclination)
      + cosine * 0.36 * Math.cos(inclination)
      + (particle.seedZ - 0.5) * 0.035,
  }
}

function manifestPoint(particle: ConstellationParticle, index: number, total: number): NormalizedPoint {
  const lanes = 8
  const columns = 5
  const particlesPerLayer = lanes * columns
  const lane = index % lanes
  const column = Math.floor(index / lanes) % columns
  const layer = Math.floor(index / particlesPerLayer)
  const layers = Math.max(1, Math.ceil(Math.max(1, total) / particlesPerLayer))
  const layerProgress = layers === 1 ? 0.5 : layer / (layers - 1)
  return {
    x: 0.52 + column * 0.095 + (particle.seedX - 0.5) * 0.012,
    y: 0.15 + lane * 0.1 + (particle.seedY - 0.5) * 0.008,
    z: -0.78 + layerProgress * 1.56 + (particle.seedZ - 0.5) * 0.018,
  }
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function smoothStep(value: number): number {
  const bounded = clamp(value, 0, 1)
  return bounded * bounded * (3 - 2 * bounded)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import {
  constellationPoint,
  createConstellationParticles,
  particleCountForViewport,
  type ConstellationStageId,
  type ConstellationTone,
  type NormalizedPoint,
} from './constellationModel'
import {
  resourceUniverseFragmentShader,
  resourceUniverseVertexShader,
} from './resourceUniverseShaders'

const stageIds: readonly ConstellationStageId[] = ['discover', 'review', 'relay', 'manifest']

const toneValues: Record<ConstellationTone, number> = {
  trusted: 0,
  relay: 1,
  blocked: 2,
  archive: 3,
}

export default function ResourceUniverse() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const finePointerQuery = window.matchMedia('(pointer: fine)')
    const reducedMotion = reducedMotionQuery.matches
    let particleCount = particleCountForViewport(window.innerWidth, reducedMotion)

    const preserveDrawingBuffer = new URLSearchParams(window.location.search).has('entry-qa')
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer,
      })
    } catch (error) {
      console.warn('[ResourceUniverse] WebGL unavailable; using static fallback.', error)
      setFallback(true)
      return
    }

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80)
    const cameraTarget = new THREE.Vector3(1.45, 0, 0)
    camera.position.set(0, 0, 10.8)

    let particleGeometry = createParticleGeometry(particleCount)

    const particleMaterial = new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending,
      depthTest: true,
      depthWrite: false,
      fragmentShader: resourceUniverseFragmentShader,
      transparent: true,
      uniforms: {
        uMobile: { value: window.innerWidth <= 700 ? 1 : 0 },
        uMotion: { value: reducedMotion ? 0 : 1 },
        uOpacity: { value: 0.94 },
        uPixelRatio: { value: 1 },
        uStage: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: resourceUniverseVertexShader,
    })
    const particleSystem = new THREE.Points(particleGeometry, particleMaterial)
    particleSystem.frustumCulled = false
    scene.add(particleSystem)
    canvas.dataset.particleCount = String(particleCount)

    const spatialCore = createSpatialCore()
    scene.add(spatialCore.group)

    const pointerTarget = new THREE.Vector2()
    const pointerCurrent = new THREE.Vector2()
    let targetStage = 0
    let currentStage = 0
    let animationFrame = 0
    let mobileLayout = window.innerWidth <= 700
    let running = !document.hidden
    let runtimeFallback = false

    const activateFallback = (reason: string, error?: unknown) => {
      if (runtimeFallback) return
      runtimeFallback = true
      running = false
      window.cancelAnimationFrame(animationFrame)
      console.warn(`[ResourceUniverse] ${reason}`, error ?? '')
      setFallback(true)
    }

    renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
      activateFallback('Shader program failed; using static fallback.', {
        fragment: gl.getShaderInfoLog(fragmentShader),
        program: gl.getProgramInfoLog(program),
        vertex: gl.getShaderInfoLog(vertexShader),
      })
    }

    const resize = () => {
      const width = Math.max(1, canvas.clientWidth || window.innerWidth)
      const height = Math.max(1, canvas.clientHeight || window.innerHeight)
      const pixelRatioCap = width <= 640 ? 1.25 : 1.65
      mobileLayout = width <= 700
      const nextParticleCount = particleCountForViewport(width, reducedMotion)
      if (nextParticleCount !== particleCount) {
        const nextGeometry = createParticleGeometry(nextParticleCount)
        particleSystem.geometry = nextGeometry
        particleGeometry.dispose()
        particleGeometry = nextGeometry
        particleCount = nextParticleCount
        canvas.dataset.particleCount = String(particleCount)
      }
      if (runtimeFallback) return
      const pixelRatio = Math.min(window.devicePixelRatio || 1, pixelRatioCap)
      renderer.setPixelRatio(pixelRatio)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      particleMaterial.uniforms.uMobile.value = width <= 700 ? 1 : 0
      particleMaterial.uniforms.uPixelRatio.value = pixelRatio
      renderFrame(0)
    }

    const updateStage = () => {
      const anchors = Array.from(document.querySelectorAll<HTMLElement>('[data-entry-stage]'))
        .map((element) => ({
          stage: Number(element.dataset.entryStage ?? 0),
          y: element.offsetTop + element.offsetHeight * 0.45,
        }))
        .sort((left, right) => left.y - right.y)

      const focusY = window.scrollY + window.innerHeight * 0.48
      if (anchors.length === 0 || focusY <= anchors[0].y) {
        targetStage = anchors[0]?.stage ?? 0
        return
      }

      const finalAnchor = anchors[anchors.length - 1]
      if (focusY >= finalAnchor.y) {
        targetStage = finalAnchor.stage
        return
      }

      const nextIndex = anchors.findIndex((anchor) => anchor.y >= focusY)
      const previous = anchors[nextIndex - 1]
      const next = anchors[nextIndex]
      const span = Math.max(1, next.y - previous.y)
      const mix = smoothStep((focusY - previous.y) / span)
      targetStage = THREE.MathUtils.lerp(previous.stage, next.stage, mix)

      if (reducedMotion) {
        currentStage = targetStage
        renderFrame(0)
      }
    }

    const updatePointer = (event: PointerEvent) => {
      if (reducedMotion || !finePointerQuery.matches) return
      pointerTarget.set(
        THREE.MathUtils.clamp((event.clientX / window.innerWidth - 0.5) * 2, -1, 1),
        THREE.MathUtils.clamp((event.clientY / window.innerHeight - 0.5) * 2, -1, 1),
      )
    }

    function renderFrame(elapsed: number) {
      particleMaterial.uniforms.uStage.value = currentStage
      particleMaterial.uniforms.uTime.value = elapsed

      const relayWeight = 1 - Math.min(1, Math.abs(currentStage - 2))
      const manifestWeight = Math.max(0, currentStage - 2)
      spatialCore.group.position.set(2.55 + manifestWeight * 0.35, mobileLayout ? -1.08 : -0.08, -0.25)
      spatialCore.group.scale.setScalar(mobileLayout ? 0.78 : 1)
      spatialCore.group.rotation.y = elapsed * 0.075 + currentStage * 0.2
      spatialCore.group.rotation.z = elapsed * 0.028 - relayWeight * 0.12
      spatialCore.relayMaterial.opacity = 0.08 + relayWeight * 0.34
      spatialCore.archiveMaterial.opacity = 0.06 + manifestWeight * 0.26

      camera.position.x = pointerCurrent.x * 0.28 - currentStage * 0.08
      camera.position.y = -pointerCurrent.y * 0.2 + Math.sin(currentStage * 1.1) * 0.08
      camera.position.z = 10.8 - currentStage * 0.24
      cameraTarget.set(1.45 + currentStage * 0.2, 0, 0)
      camera.lookAt(cameraTarget)
      try {
        renderer.render(scene, camera)
      } catch (error) {
        activateFallback('Rendering failed; using static fallback.', error)
      }
    }

    const animate = (timestamp: number) => {
      if (!running) return
      const elapsed = timestamp * 0.001
      currentStage = THREE.MathUtils.lerp(currentStage, targetStage, 0.055)
      pointerCurrent.lerp(pointerTarget, 0.045)
      renderFrame(elapsed)
      animationFrame = window.requestAnimationFrame(animate)
    }

    const handleVisibility = () => {
      running = !document.hidden && !runtimeFallback
      if (running && !reducedMotion) {
        window.cancelAnimationFrame(animationFrame)
        animationFrame = window.requestAnimationFrame(animate)
      } else {
        window.cancelAnimationFrame(animationFrame)
      }
    }

    const handleContextLost = (event: Event) => {
      event.preventDefault()
      activateFallback('WebGL context lost; using static fallback.')
    }

    const handleContextRestored = () => {
      runtimeFallback = false
      running = !document.hidden
      setFallback(false)
      resize()
      updateStage()
      if (running && !reducedMotion) {
        window.cancelAnimationFrame(animationFrame)
        animationFrame = window.requestAnimationFrame(animate)
      }
    }

    window.addEventListener('resize', resize, { passive: true })
    window.addEventListener('scroll', updateStage, { passive: true })
    window.addEventListener('pointermove', updatePointer, { passive: true })
    document.addEventListener('visibilitychange', handleVisibility)
    canvas.addEventListener('webglcontextlost', handleContextLost)
    canvas.addEventListener('webglcontextrestored', handleContextRestored)

    resize()
    updateStage()
    if (!reducedMotion) animationFrame = window.requestAnimationFrame(animate)

    return () => {
      running = false
      window.cancelAnimationFrame(animationFrame)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', updateStage)
      window.removeEventListener('pointermove', updatePointer)
      document.removeEventListener('visibilitychange', handleVisibility)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      canvas.removeEventListener('webglcontextrestored', handleContextRestored)
      delete canvas.dataset.particleCount
      particleGeometry.dispose()
      particleMaterial.dispose()
      spatialCore.dispose()
      renderer.dispose()
    }
  }, [])

  return (
    <div
      className={`entry-universe${fallback ? ' entry-universe--fallback' : ''}`}
      data-entry-universe="true"
      data-renderer={fallback ? 'static' : 'three'}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <div className="entry-universe-fallback" aria-hidden="true">
        <i /><i /><i /><i /><i />
      </div>
    </div>
  )
}

function createParticleGeometry(particleCount: number) {
  const particles = createConstellationParticles(particleCount, 408)
  const positions = new Float32Array(particleCount * 3)
  const reviewPositions = new Float32Array(particleCount * 3)
  const relayPositions = new Float32Array(particleCount * 3)
  const manifestPositions = new Float32Array(particleCount * 3)
  const phases = new Float32Array(particleCount)
  const sizes = new Float32Array(particleCount)
  const tones = new Float32Array(particleCount)

  particles.forEach((particle, index) => {
    const points = stageIds.map((stage) => constellationPoint(particle, index, particleCount, stage))
    writePoint(positions, index, points[0])
    writePoint(reviewPositions, index, points[1])
    writePoint(relayPositions, index, points[2])
    writePoint(manifestPositions, index, points[3])
    phases[index] = particle.phase
    sizes[index] = particle.size
    tones[index] = toneValues[particle.tone]
  })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aReview', new THREE.BufferAttribute(reviewPositions, 3))
  geometry.setAttribute('aRelay', new THREE.BufferAttribute(relayPositions, 3))
  geometry.setAttribute('aManifest', new THREE.BufferAttribute(manifestPositions, 3))
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geometry.setAttribute('aTone', new THREE.BufferAttribute(tones, 1))
  geometry.computeBoundingSphere()
  return geometry
}

function writePoint(target: Float32Array, index: number, point: NormalizedPoint) {
  const offset = index * 3
  target[offset] = (point.x - 0.5) * 13.4
  target[offset + 1] = (0.5 - point.y) * 7.7
  target[offset + 2] = point.z * 3.2
}

function createSpatialCore() {
  const group = new THREE.Group()
  const disposables: Array<{ dispose: () => void }> = []

  const coreGeometry = new THREE.IcosahedronGeometry(1.18, 1)
  const edgeGeometry = new THREE.EdgesGeometry(coreGeometry)
  const coreMaterial = new THREE.LineBasicMaterial({
    color: 0x4bb7ba,
    opacity: 0.28,
    transparent: true,
  })
  group.add(new THREE.LineSegments(edgeGeometry, coreMaterial))
  disposables.push(coreGeometry, edgeGeometry, coreMaterial)

  const orbitMaterial = new THREE.LineBasicMaterial({
    color: 0x2d7377,
    opacity: 0.24,
    transparent: true,
  })
  const relayMaterial = new THREE.LineBasicMaterial({
    color: 0xf3b443,
    opacity: 0.08,
    transparent: true,
  })
  const archiveMaterial = new THREE.LineBasicMaterial({
    color: 0x55cf8a,
    opacity: 0.06,
    transparent: true,
  })
  disposables.push(orbitMaterial, relayMaterial, archiveMaterial)

  const orbitA = createOrbit(2.05, 0.62, orbitMaterial)
  orbitA.rotation.set(0.35, 0.18, -0.16)
  const orbitB = createOrbit(2.5, 0.48, relayMaterial)
  orbitB.rotation.set(-0.52, 0.32, 0.42)
  const orbitC = createOrbit(2.88, 0.32, archiveMaterial)
  orbitC.rotation.set(0.72, -0.28, -0.36)
  group.add(orbitA, orbitB, orbitC)
  disposables.push(orbitA.geometry, orbitB.geometry, orbitC.geometry)

  const anchorGeometry = new THREE.OctahedronGeometry(0.055, 0)
  const anchorMaterial = new THREE.MeshBasicMaterial({ color: 0xa6f0ec })
  disposables.push(anchorGeometry, anchorMaterial)
  const anchorPositions = [
    [-1.72, 0.48, 0.2],
    [1.82, -0.38, -0.44],
    [0.28, 1.42, 0.62],
    [-0.4, -1.38, -0.5],
  ] as const
  anchorPositions.forEach(([x, y, z]) => {
    const anchor = new THREE.Mesh(anchorGeometry, anchorMaterial)
    anchor.position.set(x, y, z)
    group.add(anchor)
  })

  return {
    archiveMaterial,
    group,
    relayMaterial,
    dispose: () => disposables.forEach((item) => item.dispose()),
  }
}

function createOrbit(radius: number, depth: number, material: THREE.LineBasicMaterial) {
  const points = Array.from({ length: 129 }, (_, index) => {
    const angle = (index / 128) * Math.PI * 2
    return new THREE.Vector3(
      Math.cos(angle) * radius,
      Math.sin(angle) * radius * 0.58,
      Math.sin(angle * 2) * depth,
    )
  })
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material)
}

function smoothStep(value: number) {
  const bounded = THREE.MathUtils.clamp(value, 0, 1)
  return bounded * bounded * (3 - 2 * bounded)
}

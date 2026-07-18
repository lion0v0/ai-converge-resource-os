import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

export function inspectionDrawerDefaultVisible(width: number) {
  return width >= 1536
}

export function useInspectionDrawer(initialVisible?: boolean) {
  const [inspectorVisible, setInspectorVisible] = useState(() => {
    if (initialVisible !== undefined) return initialVisible
    return inspectionDrawerDefaultVisible(typeof window === 'undefined' ? 1440 : window.innerWidth)
  })
  const openerRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const hasMounted = useRef(false)

  useLayoutEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true
      return
    }

    const focusTarget = inspectorVisible ? closeButtonRef.current : openerRef.current
    focusTarget?.focus()
  }, [inspectorVisible])

  return {
    inspectorVisible,
    openerRef,
    closeButtonRef,
    closeInspector: () => setInspectorVisible(false),
    openInspector: () => setInspectorVisible(true),
    handleDrawerKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setInspectorVisible(false)
    },
  }
}

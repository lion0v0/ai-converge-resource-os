import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RouteKey } from '../lib/schemas'

export type BackgroundMode = 'signal-flow' | 'calm-graphite' | 'focus-grid'

type WorkspaceState = {
  route: RouteKey
  commandOpen: boolean
  backgroundMode: BackgroundMode
  isBackgroundModeOverridden: boolean
  selectedCandidateId: string
  selectedResourceId: string
  setRoute: (route: RouteKey) => void
  setCommandOpen: (open: boolean) => void
  setBackgroundMode: (mode: BackgroundMode) => void
  setRecommendedBackgroundMode: (mode: BackgroundMode) => void
  cycleBackgroundMode: () => void
  resetBackgroundModeOverride: () => void
  setSelectedCandidateId: (id: string) => void
  setSelectedResourceId: (id: string) => void
}

export const useWorkspaceStore = create<WorkspaceState>()(persist((set) => ({
  route: 'home',
  commandOpen: false,
  backgroundMode: 'signal-flow',
  isBackgroundModeOverridden: false,
  selectedCandidateId: 'cand_os_pdf_001',
  selectedResourceId: 'res_os_001',
  setRoute: (route) => set({ route }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setBackgroundMode: (backgroundMode) => set({ backgroundMode, isBackgroundModeOverridden: true }),
  setRecommendedBackgroundMode: (backgroundMode) => set((state) => (
    state.isBackgroundModeOverridden ? {} : { backgroundMode }
  )),
  cycleBackgroundMode: () => set((state) => {
    const nextMode: Record<BackgroundMode, BackgroundMode> = {
      'signal-flow': 'calm-graphite',
      'calm-graphite': 'focus-grid',
      'focus-grid': 'signal-flow',
    }
    return { backgroundMode: nextMode[state.backgroundMode], isBackgroundModeOverridden: true }
  }),
  resetBackgroundModeOverride: () => set({ isBackgroundModeOverridden: false }),
  setSelectedCandidateId: (selectedCandidateId) => set({ selectedCandidateId }),
  setSelectedResourceId: (selectedResourceId) => set({ selectedResourceId }),
}), {
  name: 'ai-converge-resource-os-workspace',
  partialize: (state) => ({
    backgroundMode: state.backgroundMode,
    isBackgroundModeOverridden: state.isBackgroundModeOverridden,
    selectedCandidateId: state.selectedCandidateId,
    selectedResourceId: state.selectedResourceId,
  }),
}))

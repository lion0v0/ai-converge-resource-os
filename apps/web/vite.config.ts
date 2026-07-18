import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export function resolveApiProxyTarget(environment: Record<string, string | undefined> = process.env): string {
  return environment.VITE_API_PROXY_TARGET ?? `http://127.0.0.1:${environment.API_PORT ?? '8002'}`
}

const apiProxyTarget = resolveApiProxyTarget()

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': apiProxyTarget,
      '/health': apiProxyTarget,
    },
  },
})

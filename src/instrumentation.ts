// Sentry has been removed; this hook now only starts background workers.
export async function register() {
  // The Edge runtime has no Prisma and no node:tls; the worker is Node-only.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { isInternetsperreEnabled } = await import('@/lib/internetsperre/config')
  if (!isInternetsperreEnabled()) return
  const { startInternetsperreWorker } = await import('@/lib/internetsperre/worker')
  startInternetsperreWorker()
}

// No-op error handler
export const onRequestError = () => {
  // Do nothing - Sentry has been removed
}

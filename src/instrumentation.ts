// Sentry has been removed; this hook now only starts background workers.
export async function register() {
  // Keep this exact `if` shape: Next.js replaces NEXT_RUNTIME at build time and
  // drops the import from the Edge bundle, which has no node:tls or Prisma.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node')
  }
}

// No-op error handler
export const onRequestError = () => {
  // Do nothing - Sentry has been removed
}

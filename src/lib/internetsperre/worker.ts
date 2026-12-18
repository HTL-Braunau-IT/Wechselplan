import { captureError } from '@/lib/sentry'
import { expireDueBlocks, reconcile } from './blocks'

/**
 * In-process timer for Internetsperre, started once from `src/instrumentation.ts`.
 *
 * Every 30 s it releases blocks whose time is up; every fourth tick (2 min) it
 * also re-attaches active blocks the switch lost and prunes old log rows. In
 * process rather than an external cron, so a block ends within ~30 s of its time.
 * Switch calls are serialised by `runExclusive`, which assumes one app instance
 * — the deployment runs a single container.
 */

const TICK_MS = 30_000
const RECONCILE_EVERY = 4

let started = false
let running = false
let tick = 0

async function runTick() {
  if (running) return
  running = true
  try {
    await expireDueBlocks()
    if (tick % RECONCILE_EVERY === 0) await reconcile()
  } catch (error) {
    captureError(error, { location: 'internetsperre/worker', type: 'tick_failed' })
  } finally {
    tick++
    running = false
  }
}

export function startInternetsperreWorker(): void {
  if (started) return
  started = true
  // First pass shortly after boot: a reboot of the app is when drift is likeliest.
  setTimeout(() => void runTick(), 10_000).unref?.()
  setInterval(() => void runTick(), TICK_MS).unref?.()
}

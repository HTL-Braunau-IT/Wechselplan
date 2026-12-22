import { captureError } from '@/lib/sentry'
import { expireDueBlocks, reconcile } from './blocks'
import { refreshExemptions, refreshPcs } from './pcs'
import { SwitchError } from './switch-client'

/**
 * In-process timer for Internetsperre, started once from `src/instrumentation.ts`.
 *
 * Every 30 s it releases blocks whose time is up; every fourth tick (2 min) it
 * also re-attaches active blocks the switch lost and prunes old log rows. While
 * a room is blocked, each tick also refreshes the exempt PCs' addresses; every
 * sixth tick (3 min) the PC list is fetched from baramundi. In
 * process rather than an external cron, so a block ends within ~30 s of its time.
 * Switch calls are serialised by `runExclusive`, which assumes one app instance
 * — the deployment runs a single container.
 */

const TICK_MS = 30_000
const RECONCILE_EVERY = 4
const PCS_EVERY = 6

let started = false
let running = false
let tick = 0

/** One failing step (e.g. baramundi down) must not keep the others from running. */
async function step(name: string, fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (error) {
    // An unreachable switch is expected at times and retried on the next tick.
    if (error instanceof SwitchError) console.warn(`[internetsperre] ${name}: ${error.message}`)
    else captureError(error, { location: `internetsperre/worker/${name}`, type: 'tick_failed' })
  }
}

async function runTick() {
  if (running) return
  running = true
  try {
    await step('expire', () => expireDueBlocks())
    if (tick % RECONCILE_EVERY === 0) await step('reconcile', () => reconcile())
    await step('exemptions', refreshExemptions)
    if (tick % PCS_EVERY === 0) await step('pcs', refreshPcs)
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

/**
 * In-process state shared by the worker and the route handlers.
 *
 * Next bundles `instrumentation` and the routes separately, so a module-level
 * variable can exist once per bundle. `globalThis` is the one place both see.
 */
interface SharedState {
  /** Tail of the switch queue, see `runExclusive`. */
  queue: Promise<unknown>
  /**
   * Whether the switch's exempt group may still permit a PC. Starts true, so a
   * restart cleans up too; the worker empties the group once no block is open.
   */
  groupMayHoldAddresses: boolean
}

const holder = globalThis as typeof globalThis & { __internetsperre?: SharedState }

export const shared: SharedState = (holder.__internetsperre ??= {
  queue: Promise.resolve(),
  groupMayHoldAddresses: true,
})

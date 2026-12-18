/** Duration presets and time formatting for the Internetsperre tab. */

export type BlockPreset =
  | { key: string; kind: 'minutes'; minutes: number; until: Date }
  | { key: string; kind: 'until'; label: string; until: Date }

const MINUTE_PRESETS = [15, 30, 50]
/** A block-end preset closer than this is skipped: it would end almost at once. */
const MIN_LEAD_MINUTES = 5
const MAX_UNTIL_PRESETS = 2

function atToday(now: Date, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date(now)
  d.setHours(h ?? 0, m ?? 0, 0, 0)
  return d
}

/**
 * "Until HH:MM" for the next school block ends today (from ScheduleTime), then
 * fixed 15/30/50-minute blocks. Times are the browser's local time, which is
 * the school's.
 */
export function blockPresets(now: Date, lessonEnds: string[]): BlockPreset[] {
  const earliest = now.getTime() + MIN_LEAD_MINUTES * 60000
  const untils: BlockPreset[] = lessonEnds
    .map(hhmm => ({ hhmm, until: atToday(now, hhmm) }))
    .filter(({ until }) => until.getTime() >= earliest)
    .slice(0, MAX_UNTIL_PRESETS)
    .map(({ hhmm, until }) => ({ key: `until-${hhmm}`, kind: 'until', label: hhmm, until }))
  const minutes: BlockPreset[] = MINUTE_PRESETS.map(m => ({
    key: `min-${m}`,
    kind: 'minutes',
    minutes: m,
    until: new Date(now.getTime() + m * 60000),
  }))
  return [...untils, ...minutes]
}

export function formatClock(date: Date): string {
  return date.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })
}

/** "h:mm:ss" or "m:ss"; never negative (the worker releases within ~30 s). */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

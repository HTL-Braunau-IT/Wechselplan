/**
 * Keeps saved Wechselpläne in step with the holiday list.
 *
 * A plan's weeks are computed once, in the Turnus step, against the holidays of
 * that moment, and stored as `ScheduleWeek` rows. Editing a holiday afterwards
 * changed nothing in the plans: weeks a too-early holiday had swallowed stayed
 * missing, so teachers saw no lesson on real school days (December 2026, after
 * "Weihnachten" was corrected). Every holiday write now runs
 * {@link syncPlansWithHolidays} over the dates it touched.
 *
 * The correction is deliberately additive and local — it never re-plans:
 * - a stored teaching week that now falls in a holiday is flagged `isHoliday`;
 * - a flagged week no holiday covers any more is unflagged;
 * - a lane week missing between the plan's first and last week (and not a
 *   holiday or excluded day) is inserted into the Turnus running at that point.
 * Turnus boundaries, rotation and already-recorded grades stay where they are;
 * only a fixed `customLength` is updated to the Turnus' new teaching-week count.
 *
 * Dates are compared as calendar days (`YYYY-MM-DD`). Holidays are stored as UTC
 * midnight of the entered day, so their UTC date parts are the entered day.
 */
import { prisma } from '@/lib/prisma'
import { calendarWeekNumber } from '@/lib/schedule-cadence'

const DAY_MS = 86_400_000

/** A calendar day as days since the epoch — exact, no timezone involved. */
type DayNumber = number

function dayOfYmd(year: number, month: number, day: number): DayNumber {
  return Date.UTC(year, month - 1, day) / DAY_MS
}

/** "dd.MM.yy" → day number, or null when malformed. */
export function dayOfWeekDate(date: string): DayNumber | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(date)
  if (!match) return null
  return dayOfYmd(2000 + Number(match[3]), Number(match[2]), Number(match[1]))
}

/** A stored holiday/limit date → its calendar day (UTC date parts). */
export function dayOfStoredDate(date: Date): DayNumber {
  return dayOfYmd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

function toWeekDate(day: DayNumber): string {
  const d = new Date(day * DAY_MS)
  const dd = String(d.getUTCDate()).padStart(2, '0')
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const yy = String(d.getUTCFullYear()).slice(2)
  return `${dd}.${mm}.${yy}`
}

function weekLabel(day: DayNumber): string {
  const d = new Date(day * DAY_MS)
  // calendarWeekNumber reads local date parts; hand it the same calendar day.
  return `KW${calendarWeekNumber(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))}`
}

export interface DayRange {
  start: DayNumber
  end: DayNumber
}

export interface LaneWeek {
  id: number
  turnId: number
  date: string
  isHoliday: boolean
}

export interface LaneInput {
  scheduleId: number
  period: string
  /** 1 = weekly, 2 = every 2nd week. */
  weekInterval: number
  /** "dd.MM.yy" days the class is not at school. */
  excludedDates: string[]
  weeks: LaneWeek[]
}

export interface PlannedChanges {
  flag: number[]
  unflag: number[]
  insert: Array<{ turnId: number; date: string; week: string }>
}

const inAny = (day: DayNumber, ranges: DayRange[]) =>
  ranges.some(r => day >= r.start && day <= r.end)

/**
 * The week changes that bring one lane in line with `holidays`, limited to days
 * inside `scope` (the dates the holiday edit touched). Pure.
 */
export function planLaneChanges(
  lane: LaneInput,
  holidays: DayRange[],
  scope: DayRange[],
): PlannedChanges {
  const changes: PlannedChanges = { flag: [], unflag: [], insert: [] }
  const weeks = lane.weeks
    .map(week => ({ ...week, day: dayOfWeekDate(week.date) }))
    .filter((week): week is LaneWeek & { day: DayNumber } => week.day != null)
    .sort((a, b) => a.day - b.day)
  const first = weeks[0]
  const last = weeks[weeks.length - 1]
  if (!first || !last) return changes

  const excluded = new Set(lane.excludedDates)
  const isHoliday = (day: DayNumber) => inAny(day, holidays)

  for (const week of weeks) {
    if (!inAny(week.day, scope)) continue
    const holiday = isHoliday(week.day)
    if (holiday && !week.isHoliday) changes.flag.push(week.id)
    if (!holiday && week.isHoliday && !excluded.has(week.date)) changes.unflag.push(week.id)
  }

  const stored = new Set(weeks.map(w => w.day))
  const step = 7 * Math.max(1, Math.floor(lane.weekInterval))
  for (let day = first.day; day <= last.day; day += step) {
    if (stored.has(day) || !inAny(day, scope) || isHoliday(day)) continue
    const date = toWeekDate(day)
    if (excluded.has(date)) continue
    // The Turnus running then: the latest stored week before the gap (a gap
    // always has one — `first` is stored).
    const before = weeks.filter(w => w.day < day).pop() ?? first
    changes.insert.push({ turnId: before.turnId, date, week: weekLabel(day) })
  }
  return changes
}

export interface PlanSyncResult {
  /** Plans that changed, for logging and the API response. */
  schedules: number[]
  added: number
  flagged: number
  unflagged: number
}

/** The day range a holiday row (or its edited version) covers. */
export function holidayDayRange(holiday: { startDate: Date; endDate: Date }): DayRange {
  return { start: dayOfStoredDate(holiday.startDate), end: dayOfStoredDate(holiday.endDate) }
}

/**
 * Re-checks every saved plan on the days in `scope` against the current holiday
 * list and applies the corrections in one transaction. Call it after a holiday
 * is created, edited or deleted, with the old and new ranges as `scope`.
 */
export async function syncPlansWithHolidays(scope: DayRange[]): Promise<PlanSyncResult> {
  const result: PlanSyncResult = { schedules: [], added: 0, flagged: 0, unflagged: 0 }
  if (scope.length === 0) return result

  const holidays = (await prisma.schoolHoliday.findMany()).map(holidayDayRange)
  const schedules = await prisma.schedule.findMany({
    select: {
      id: true,
      excludedDates: true,
      amWeekInterval: true,
      pmWeekInterval: true,
      turns: {
        select: {
          id: true,
          period: true,
          customLength: true,
          weeks: { select: { id: true, turnId: true, date: true, isHoliday: true } },
        },
      },
    },
  })

  const flag: number[] = []
  const unflag: number[] = []
  const insert: PlannedChanges['insert'] = []
  const touchedTurns = new Set<number>()
  const changed = new Set<number>()

  for (const schedule of schedules) {
    for (const period of ['AM', 'PM'] as const) {
      const turns = schedule.turns.filter(t => t.period === period)
      if (turns.length === 0) continue
      const lane: LaneInput = {
        scheduleId: schedule.id,
        period,
        weekInterval: period === 'AM' ? schedule.amWeekInterval : schedule.pmWeekInterval,
        excludedDates: schedule.excludedDates ?? [],
        weeks: turns.flatMap(t => t.weeks),
      }
      const planned = planLaneChanges(lane, holidays, scope)
      if (!planned.flag.length && !planned.unflag.length && !planned.insert.length) continue
      changed.add(schedule.id)
      flag.push(...planned.flag)
      unflag.push(...planned.unflag)
      insert.push(...planned.insert)
      const turnOfWeek = new Map(lane.weeks.map(w => [w.id, w.turnId]))
      for (const id of [...planned.flag, ...planned.unflag]) {
        const turnId = turnOfWeek.get(id)
        if (turnId != null) touchedTurns.add(turnId)
      }
      for (const row of planned.insert) touchedTurns.add(row.turnId)
    }
  }

  if (changed.size === 0) return result

  const fixedLengthTurns = schedules
    .flatMap(s => s.turns)
    .filter(t => t.customLength != null && touchedTurns.has(t.id))
    .map(t => t.id)

  await prisma.$transaction(async tx => {
    if (flag.length) {
      await tx.scheduleWeek.updateMany({ where: { id: { in: flag } }, data: { isHoliday: true } })
    }
    if (unflag.length) {
      await tx.scheduleWeek.updateMany({
        where: { id: { in: unflag } },
        data: { isHoliday: false },
      })
    }
    if (insert.length) {
      await tx.scheduleWeek.createMany({
        data: insert.map(row => ({ ...row, isHoliday: false })),
      })
    }
    for (const turnId of fixedLengthTurns) {
      const teaching = await tx.scheduleWeek.count({ where: { turnId, isHoliday: false } })
      await tx.scheduleTurn.update({ where: { id: turnId }, data: { customLength: teaching } })
    }
  })

  result.schedules = [...changed].sort((a, b) => a - b)
  result.added = insert.length
  result.flagged = flag.length
  result.unflagged = unflag.length
  return result
}

/**
 * {@link syncPlansWithHolidays} for a route, over the old and/or new version of
 * the written holiday rows (nulls skipped). Never fails the holiday write that
 * triggered it: returns null when the sync failed (already reported).
 */
export async function syncPlansQuietly(
  holidays: Array<{ startDate: Date; endDate: Date } | null | undefined>,
  report: (error: unknown) => void,
): Promise<PlanSyncResult | null> {
  try {
    const scope = holidays
      .filter((h): h is { startDate: Date; endDate: Date } => h != null)
      .map(holidayDayRange)
    return await syncPlansWithHolidays(scope)
  } catch (error) {
    report(error)
    return null
  }
}

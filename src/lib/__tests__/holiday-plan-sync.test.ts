import { describe, expect, test } from 'vitest'
import {
  dayOfStoredDate,
  dayOfWeekDate,
  holidayDayRange,
  planLaneChanges,
  type DayRange,
  type LaneInput,
} from '../holiday-plan-sync'

const range = (start: string, end: string): DayRange =>
  holidayDayRange({ startDate: new Date(start), endDate: new Date(end) })

const ALL: DayRange[] = [{ start: -1e9, end: 1e9 }]

/** A weekly Wednesday lane: two Turnusse, the December weeks missing. */
function decemberGapLane(): LaneInput {
  const turn1 = ['18.11.26', '25.11.26']
  const turn2 = ['02.12.26', '13.01.27', '20.01.27']
  return {
    scheduleId: 3,
    period: 'PM',
    weekInterval: 1,
    excludedDates: [],
    weeks: [
      ...turn1.map((date, i) => ({ id: 10 + i, turnId: 1, date, isHoliday: false })),
      ...turn2.map((date, i) => ({ id: 20 + i, turnId: 2, date, isHoliday: false })),
    ],
  }
}

const weihnachten = range('2026-12-24', '2027-01-06')

describe('day conversion', () => {
  test('a week date and the stored holiday of the same day agree', () => {
    expect(dayOfWeekDate('24.12.26')).toBe(dayOfStoredDate(new Date('2026-12-24')))
  })

  test('malformed week dates are rejected', () => {
    expect(dayOfWeekDate('2026-12-24')).toBeNull()
  })
})

describe('planLaneChanges', () => {
  test('fills the weeks a too-early holiday removed into the running Turnus', () => {
    const changes = planLaneChanges(decemberGapLane(), [weihnachten], ALL)
    expect(changes.insert).toEqual([
      { turnId: 2, date: '09.12.26', week: 'KW50' },
      { turnId: 2, date: '16.12.26', week: 'KW51' },
      { turnId: 2, date: '23.12.26', week: 'KW52' },
    ])
    expect(changes.flag).toEqual([])
    expect(changes.unflag).toEqual([])
  })

  test('touches only days inside the scope of the edit', () => {
    const changes = planLaneChanges(
      decemberGapLane(),
      [weihnachten],
      [range('2026-12-14', '2026-12-18')],
    )
    expect(changes.insert.map(i => i.date)).toEqual(['16.12.26'])
  })

  test('flags a stored teaching week a new holiday now covers', () => {
    const changes = planLaneChanges(
      decemberGapLane(),
      [weihnachten, range('2026-11-25', '2026-11-25'), range('2026-12-07', '2026-12-23')],
      ALL,
    )
    expect(changes.flag).toEqual([11])
    expect(changes.insert).toEqual([])
  })

  test('unflags a week once no holiday covers it', () => {
    const lane = decemberGapLane()
    lane.weeks[1]!.isHoliday = true
    const changes = planLaneChanges(lane, [weihnachten], ALL)
    expect(changes.unflag).toEqual([11])
  })

  test('skips excluded days', () => {
    const lane = { ...decemberGapLane(), excludedDates: ['16.12.26'] }
    const changes = planLaneChanges(lane, [weihnachten], ALL)
    expect(changes.insert.map(i => i.date)).toEqual(['09.12.26', '23.12.26'])
  })

  test('keeps a biweekly lane on its own rhythm', () => {
    const lane: LaneInput = {
      scheduleId: 12,
      period: 'PM',
      weekInterval: 2,
      excludedDates: [],
      weeks: [
        { id: 1, turnId: 1, date: '23.11.26', isHoliday: false },
        { id: 2, turnId: 1, date: '07.12.26', isHoliday: false },
        { id: 3, turnId: 2, date: '18.01.27', isHoliday: false },
      ],
    }
    const changes = planLaneChanges(lane, [weihnachten], ALL)
    // 04.01. is in the break; 14.12. and 28.12. are off-weeks.
    expect(changes.insert).toEqual([{ turnId: 1, date: '21.12.26', week: 'KW52' }])
  })

  test('never extends a plan beyond its first and last week', () => {
    const changes = planLaneChanges(decemberGapLane(), [], ALL)
    const dates = changes.insert.map(i => i.date)
    expect(dates[0]).toBe('09.12.26')
    expect(dates[dates.length - 1]).toBe('06.01.27')
  })

  test('an empty lane needs nothing', () => {
    const lane = { ...decemberGapLane(), weeks: [] }
    expect(planLaneChanges(lane, [weihnachten], ALL)).toEqual({ flag: [], unflag: [], insert: [] })
  })
})

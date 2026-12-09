import { beforeEach, describe, expect, test, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { syncPlansQuietly, syncPlansWithHolidays } from '../holiday-plan-sync'

const tx = {
  scheduleWeek: { updateMany: vi.fn(), createMany: vi.fn(), count: vi.fn() },
  scheduleTurn: { update: vi.fn() },
}

vi.mock('@/lib/prisma', () => ({
  prisma: {
    schoolHoliday: { findMany: vi.fn() },
    schedule: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}))

const week = (id: number, turnId: number, date: string) => ({ id, turnId, date, isHoliday: false })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation((async (fn: (t: typeof tx) => unknown) =>
    fn(tx)) as never)
  vi.mocked(prisma.schoolHoliday.findMany).mockResolvedValue([
    { startDate: new Date('2026-12-24'), endDate: new Date('2027-01-06') },
  ] as never)
  vi.mocked(prisma.schedule.findMany).mockResolvedValue([
    {
      id: 3,
      excludedDates: [],
      amWeekInterval: 1,
      pmWeekInterval: 1,
      turns: [
        { id: 1, period: 'PM', customLength: 8, weeks: [week(10, 1, '25.11.26')] },
        {
          id: 2,
          period: 'PM',
          customLength: 9,
          weeks: [week(20, 2, '02.12.26'), week(21, 2, '13.01.27')],
        },
      ],
    },
  ] as never)
  tx.scheduleWeek.count.mockResolvedValue(5)
})

describe('syncPlansWithHolidays', () => {
  test('inserts the missing weeks and refreshes the fixed Turnus length', async () => {
    const result = await syncPlansWithHolidays([{ start: -1e9, end: 1e9 }])
    expect(result).toEqual({ schedules: [3], added: 3, flagged: 0, unflagged: 0 })
    expect(tx.scheduleWeek.createMany).toHaveBeenCalledWith({
      data: [
        { turnId: 2, date: '09.12.26', week: 'KW50', isHoliday: false },
        { turnId: 2, date: '16.12.26', week: 'KW51', isHoliday: false },
        { turnId: 2, date: '23.12.26', week: 'KW52', isHoliday: false },
      ],
    })
    // Only the Turnus that changed gets its customLength recounted.
    expect(tx.scheduleTurn.update).toHaveBeenCalledTimes(1)
    expect(tx.scheduleTurn.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { customLength: 5 },
    })
  })

  test('writes nothing when the plans already match', async () => {
    const result = await syncPlansWithHolidays([{ start: 0, end: 1 }])
    expect(result.schedules).toEqual([])
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })
})

describe('syncPlansQuietly', () => {
  test('reports a failure instead of throwing', async () => {
    vi.mocked(prisma.schedule.findMany).mockRejectedValue(new Error('db down'))
    const report = vi.fn()
    const result = await syncPlansQuietly(
      [{ startDate: new Date('2026-12-24'), endDate: new Date('2027-01-06') }, null],
      report,
    )
    expect(result).toBeNull()
    expect(report).toHaveBeenCalledOnce()
  })
})

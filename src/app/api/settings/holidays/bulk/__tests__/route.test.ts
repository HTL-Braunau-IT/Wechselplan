import { beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/server/db'
import { syncPlansQuietly } from '@/lib/holiday-plan-sync'
import { POST } from '../route'

// Mirrors the route's private cap (route files may only export handlers).
const MAX_BULK_HOLIDAYS = 200

vi.mock('@/server/db', () => ({
  db: { $transaction: vi.fn(), schoolHoliday: { create: vi.fn() } },
}))
vi.mock('@/lib/holiday-plan-sync', () => ({ syncPlansQuietly: vi.fn() }))
vi.mock('@/lib/sentry', () => ({ captureError: vi.fn() }))

const holiday = (i: number) => ({
  name: `Ferien ${i}`,
  startDate: '2026-12-24',
  endDate: '2027-01-06',
})

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/settings/holidays/bulk', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )

describe('POST /api/settings/holidays/bulk', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(db.$transaction).mockImplementation((async (ops: unknown[]) => ops) as never)
  })

  test(`accepts up to ${MAX_BULK_HOLIDAYS} holidays and re-checks the plans`, async () => {
    const res = await post(Array.from({ length: MAX_BULK_HOLIDAYS }, (_, i) => holiday(i)))
    expect(res.status).toBe(200)
    expect(db.schoolHoliday.create).toHaveBeenCalledTimes(MAX_BULK_HOLIDAYS)
    expect(syncPlansQuietly).toHaveBeenCalledOnce()
  })

  test('rejects a longer list without writing anything', async () => {
    const res = await post(Array.from({ length: MAX_BULK_HOLIDAYS + 1 }, (_, i) => holiday(i)))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/at most 200/)
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(syncPlansQuietly).not.toHaveBeenCalled()
  })

  test('rejects an empty list', async () => {
    expect((await post([])).status).toBe(400)
  })
})

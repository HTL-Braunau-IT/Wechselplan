import { beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { POST } from '../route'

vi.mock('@/lib/prisma', () => ({
  ANY_ACTIVE_STATE: {},
  prisma: {
    student: { create: vi.fn() },
    class: { findUnique: vi.fn() },
    schoolYear: { findFirst: vi.fn() },
  },
}))
vi.mock('@/lib/sentry', () => ({ captureError: vi.fn() }))

const create = (classId: number | null) =>
  POST(
    new Request('http://localhost/api/admin/data?model=student', {
      method: 'POST',
      body: JSON.stringify({ firstName: 'Max', lastName: 'Muster', username: 'max', classId }),
    }),
  )
const written = () => vi.mocked(prisma.student.create).mock.calls[0]![0].data

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.student.create).mockResolvedValue({ id: 1 } as never)
  vi.mocked(prisma.schoolYear.findFirst).mockResolvedValue({ id: 7 } as never)
  vi.mocked(prisma.class.findUnique).mockResolvedValue({ isCombined: false } as never)
})

it('gives a new student the membership of their class', async () => {
  expect((await create(9)).status).toBe(200)
  expect(written()).toMatchObject({
    classId: 9,
    classMemberships: { create: { classId: 9, schoolYearId: 7 } },
  })
})

it('creates a student without a class and without a membership', async () => {
  expect((await create(null)).status).toBe(200)
  expect(written()).not.toHaveProperty('classMemberships')
})

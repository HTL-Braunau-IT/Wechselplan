import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { applyExemptions, resolveExemptPcIds } from '../pcs'
import { loadSwitchConfig } from '../settings'
import { withSwitchSession, SwitchError, type SwitchSession } from '../switch-client'
import { expireDueBlocks, releaseBlock, startBlock } from '../blocks'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    room: { findUnique: vi.fn() },
    internetBlock: {
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    internetBlockEvent: { create: vi.fn() },
  },
}))

vi.mock('../settings', () => ({ loadSwitchConfig: vi.fn() }))

vi.mock('../pcs', () => ({
  applyExemptions: vi.fn(async () => undefined),
  resolveExemptPcIds: vi.fn(async () => ({ ids: [5], names: ['HTLPC-RE146-TE'] })),
  exemptionError: (e: Error) => `Ausnahmen nicht gesetzt: ${e.message}`,
}))

vi.mock('../switch-client', async () => {
  const actual = await vi.importActual<typeof import('../switch-client')>('../switch-client')
  return { ...actual, withSwitchSession: vi.fn() }
})

const cfg = {
  host: '10.0.0.1',
  apiVersion: 'v10.09',
  username: 'u',
  password: 'p',
  tlsFingerprint: 'AA',
  aclName: 'matura',
  exemptGroup: null,
}
const actor = { id: 7, name: 'M. Huber' }
const now = new Date('2026-12-18T09:00:00Z')
const in30 = new Date(now.getTime() + 30 * 60000)

function fakeSession(overrides: Partial<SwitchSession> = {}): SwitchSession {
  return {
    getVlanAcl: vi.fn(),
    listVlanAcls: vi.fn(),
    attach: vi.fn(async () => undefined),
    detach: vi.fn(async () => undefined),
    systemInfo: vi.fn(),
    ...overrides,
  } as SwitchSession
}

function useSession(session: SwitchSession) {
  vi.mocked(withSwitchSession).mockImplementation(async (_cfg, fn) => fn(session))
}

const actions = () =>
  vi.mocked(prisma.internetBlockEvent.create).mock.calls.map(c => c[0].data.action)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(loadSwitchConfig).mockResolvedValue(cfg)
  vi.mocked(prisma.room.findUnique).mockResolvedValue({
    id: 1,
    name: '146',
    vlanId: 2146,
  } as never)
  vi.mocked(prisma.internetBlock.create).mockResolvedValue({ id: 11 } as never)
})

describe('startBlock', () => {
  it('attaches the ACL, marks the block active and logs it', async () => {
    const session = fakeSession()
    useSession(session)

    await startBlock(1, in30, actor, now)

    expect(session.attach).toHaveBeenCalledWith(2146)
    expect(prisma.internetBlock.update).toHaveBeenCalledWith({
      where: { id: 11 },
      data: { status: 'active', lastError: null },
    })
    expect(actions()).toEqual(['block'])
  })

  it('marks the block failed and blocks nothing when the switch refuses', async () => {
    useSession(
      fakeSession({
        attach: vi.fn(async () => {
          throw new SwitchError('Anmeldung abgelehnt')
        }),
      }),
    )

    await expect(startBlock(1, in30, actor, now)).rejects.toMatchObject({ status: 502 })
    expect(prisma.internetBlock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed', endReason: 'failed' }),
      }),
    )
    expect(actions()).toEqual(['apply_failed'])
  })

  it('sets the exempt PCs before the ACL cuts the room off', async () => {
    vi.mocked(loadSwitchConfig).mockResolvedValue({ ...cfg, exemptGroup: 'g' })
    const order: string[] = []
    vi.mocked(applyExemptions).mockImplementationOnce(async () => void order.push('exempt'))
    useSession(fakeSession({ attach: vi.fn(async () => void order.push('attach')) }))

    await startBlock(1, in30, actor, now, [5])

    expect(order).toEqual(['exempt', 'attach'])
    expect(vi.mocked(resolveExemptPcIds).mock.calls[0]![1]).toEqual([5])
    expect(vi.mocked(prisma.internetBlock.create).mock.calls[0]![0].data.exemptPcIds).toEqual([5])
  })

  it('still blocks the room when only the exemptions fail', async () => {
    vi.mocked(loadSwitchConfig).mockResolvedValue({ ...cfg, exemptGroup: 'g' })
    vi.mocked(applyExemptions).mockRejectedValueOnce(new SwitchError('Objektgruppe fehlt'))
    const session = fakeSession()
    useSession(session)

    await startBlock(1, in30, actor, now)

    expect(session.attach).toHaveBeenCalledWith(2146)
    expect(prisma.internetBlock.update).toHaveBeenCalledWith({
      where: { id: 11 },
      data: { status: 'active', lastError: 'Ausnahmen nicht gesetzt: Objektgruppe fehlt' },
    })
  })

  it('rejects a second block of the same room', async () => {
    vi.mocked(prisma.internetBlock.create).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' }),
    )
    await expect(startBlock(1, in30, actor, now)).rejects.toMatchObject({ status: 409 })
    expect(withSwitchSession).not.toHaveBeenCalled()
  })

  it('rejects rooms without a VLAN and out-of-range durations', async () => {
    vi.mocked(prisma.room.findUnique).mockResolvedValue({
      id: 2,
      name: 'E02',
      vlanId: null,
    } as never)
    await expect(startBlock(2, in30, actor, now)).rejects.toMatchObject({ status: 404 })
    await expect(startBlock(1, new Date(now.getTime() + 60000), actor, now)).rejects.toMatchObject({
      status: 400,
    })
    await expect(
      startBlock(1, new Date(now.getTime() + 11 * 3600000), actor, now),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('answers 503 while the switch is not set up', async () => {
    vi.mocked(loadSwitchConfig).mockResolvedValue(null)
    await expect(startBlock(1, in30, actor, now)).rejects.toMatchObject({ status: 503 })
  })
})

describe('releaseBlock', () => {
  const open = {
    id: 11,
    status: 'active',
    vlanId: 2146,
    startedById: 3,
    startedByName: 'S. Leitner',
    endsAt: in30,
    room: { name: '146' },
  }

  it('detaches and ends the block, noting whose block it was', async () => {
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue(open as never)
    const session = fakeSession()
    useSession(session)

    await releaseBlock(1, actor)

    expect(session.detach).toHaveBeenCalledWith(2146)
    expect(prisma.internetBlock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'ended', endReason: 'manual' }),
      }),
    )
    expect(vi.mocked(prisma.internetBlockEvent.create).mock.calls[0]![0].data.detail).toEqual({
      startedBy: 'S. Leitner',
    })
  })

  it('leaves the block due now for the worker when the switch fails', async () => {
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue(open as never)
    useSession(
      fakeSession({
        detach: vi.fn(async () => {
          throw new SwitchError('Zeitüberschreitung')
        }),
      }),
    )

    await expect(releaseBlock(1, actor)).rejects.toMatchObject({ status: 502 })
    const data = vi.mocked(prisma.internetBlock.update).mock.calls[0]![0].data as {
      endsAt: Date
      status?: string
    }
    expect(data.status).toBeUndefined()
    expect(data.endsAt).toBeInstanceOf(Date)
    expect(actions()).toEqual(['release_failed'])
  })
})

describe('expireDueBlocks', () => {
  it('ends due blocks in one switch session', async () => {
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue({ id: 1 } as never)
    vi.mocked(prisma.internetBlock.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([
      { id: 1, vlanId: 2146, lastError: null, room: { name: '146' } },
      { id: 2, vlanId: 2147, lastError: null, room: { name: '147' } },
    ] as never)
    const session = fakeSession()
    useSession(session)

    expect(await expireDueBlocks(now)).toBe(2)
    expect(withSwitchSession).toHaveBeenCalledTimes(1)
    expect(actions()).toEqual(['expire', 'expire'])
  })

  it('does not log a block a teacher released while the detach ran', async () => {
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue({ id: 1 } as never)
    vi.mocked(prisma.internetBlock.updateMany).mockResolvedValue({ count: 0 })
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([
      { id: 1, vlanId: 2146, lastError: null, room: { name: '146' } },
    ] as never)
    useSession(fakeSession())

    expect(await expireDueBlocks(now)).toBe(0)
    expect(actions()).toEqual([])
  })

  it('does not touch the switch when nothing is due', async () => {
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue(null)
    expect(await expireDueBlocks(now)).toBe(0)
    expect(withSwitchSession).not.toHaveBeenCalled()
  })
})

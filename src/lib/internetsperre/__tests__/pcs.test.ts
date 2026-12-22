import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { parseEndpoints } from '../baramundi'
import { isTeacherPc, normalizeMac, roomIdFromPcName } from '../pc-names'
import {
  applyExemptions,
  applyNeighbors,
  exemptAddresses,
  PLACEHOLDER_IP,
  refreshExemptions,
} from '../pcs'
import { loadSwitchConfig } from '../settings'
import {
  groupAddresses,
  parseNeighbors,
  withSwitchSession,
  type SwitchSession,
} from '../switch-client'

vi.mock('@/lib/prisma', () => ({
  prisma: {
    room: { findMany: vi.fn() },
    networkPc: { findMany: vi.fn(), updateMany: vi.fn() },
    internetBlock: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  },
}))

vi.mock('../settings', () => ({ loadSwitchConfig: vi.fn() }))
vi.mock('../switch-client', async () => ({
  ...(await vi.importActual<typeof import('../switch-client')>('../switch-client')),
  withSwitchSession: vi.fn(),
}))

const now = new Date('2026-12-22T09:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.room.findMany).mockResolvedValue([{ vlanId: 2146 }] as never)
})

describe('PC names', () => {
  const rooms = [
    { id: 1, name: '146' },
    { id: 2, name: 'E79' },
    { id: 3, name: 'EDV 2' },
  ]

  it('finds the room in every spelling the school uses', () => {
    expect(roomIdFromPcName('HTLPC-RE146-TE', rooms)).toBe(1)
    expect(roomIdFromPcName('HTLPC-R146-11', rooms)).toBe(1)
    expect(roomIdFromPcName('HTLPC-RE79-11', rooms)).toBe(2)
    expect(roomIdFromPcName('HTLPC-E79-04', rooms)).toBe(2)
    expect(roomIdFromPcName('HTLPC-EDV2-TE', rooms)).toBe(3)
    expect(roomIdFromPcName('HTLPC-EDV7-11', rooms)).toBeNull()
    expect(roomIdFromPcName('HTLPC-RE999-11', rooms)).toBeNull()
    expect(roomIdFromPcName('NOTEBOOK7', rooms)).toBeNull()
  })

  it('recognises teacher PCs by -TE and anything after it', () => {
    expect(isTeacherPc('HTLPC-RE146-TE', '-TE')).toBe(true)
    expect(isTeacherPc('htlpc-re146-te', '-TE')).toBe(true)
    expect(isTeacherPc('HTLPC-E72-TE2', '-TE')).toBe(true)
    expect(isTeacherPc('HTLPC-RE146-11', '-TE')).toBe(false)
    expect(isTeacherPc('HTLPC-EDV1-TE-S', '-TE')).toBe(true)
    expect(isTeacherPc('HTLPC-WERKSTAETTE-11', '-TE')).toBe(false)
  })

  it('normalises MAC addresses and drops placeholders', () => {
    expect(normalizeMac('00-1a-2b-3c-4d-5e')).toBe('001A2B3C4D5E')
    expect(normalizeMac('001a.2b3c.4d5e')).toBe('001A2B3C4D5E')
    expect(normalizeMac('00:00:00:00:00:00')).toBeNull()
    expect(normalizeMac('')).toBeNull()
  })
})

describe('parseEndpoints', () => {
  it('reads a v2 page, collecting every MAC', () => {
    expect(
      parseEndpoints({
        hasNextPage: false,
        data: [
          {
            id: 'a',
            displayName: 'HTLPC-RE146-TE',
            primaryMAC: '00:1A:2B:3C:4D:5E',
            macList: '00:1A:2B:3C:4D:5E;00:1A:2B:3C:4D:5F',
          },
        ],
      }),
    ).toEqual([{ guid: 'a', name: 'HTLPC-RE146-TE', macs: ['001A2B3C4D5E', '001A2B3C4D5F'] }])
  })

  it('reads the bare v1.1 array', () => {
    expect(
      parseEndpoints([{ Id: 'b', HostName: 'HTLPC-RE146-11', PrimaryMAC: '001A2B3C4D60' }]),
    ).toEqual([{ guid: 'b', name: 'HTLPC-RE146-11', macs: ['001A2B3C4D60'] }])
  })

  it('refuses an answer without a list', () => {
    expect(() => parseEndpoints({ error: 'x' })).toThrow('Geräteliste')
  })
})

describe('switch data', () => {
  it('reads ARP entries from either collection shape', () => {
    const expected = [{ mac: '001A2B3C4D5E', ip: '10.201.146.10', vlanId: 2146 }]
    const mac = '00:1a:2b:3c:4d:5e'
    expect(
      parseNeighbors({
        '10.201.146.10,vlan2146': {
          mac,
          ip_address: '10.201.146.10',
          port: { vlan2146: '/rest/v10.09/system/interfaces/vlan2146' },
        },
        '10.255.255.1,1%2F1%2F1': { mac, ip_address: '10.255.255.1', port: '1/1/1' },
      }),
    ).toEqual(expected)
    expect(
      parseNeighbors([
        { mac, ip_address: '10.201.146.10', port: '/rest/v10.09/system/interfaces/vlan2146' },
        { mac, ip_address: 'fe80::1', port: 'vlan2146' },
      ]),
    ).toEqual(expected)
  })

  it('compares group addresses without the host mask', () => {
    expect(groupAddresses({ '10': '10.0.0.2/255.255.255.255', '20': '10.0.0.1' })).toEqual([
      '10.0.0.1',
      '10.0.0.2',
    ])
  })
})

describe('applyNeighbors', () => {
  const pc = { id: 1, macs: ['AA'], ip: '10.201.146.10', vlanId: 2146, ipSeenAt: now }

  it('follows a PC to its new address and ignores other VLANs', async () => {
    vi.mocked(prisma.networkPc.findMany).mockResolvedValue([pc] as never)
    await applyNeighbors(
      [
        { mac: 'AA', ip: '10.201.146.55', vlanId: 2146 },
        { mac: 'AA', ip: '10.99.0.5', vlanId: 99 },
      ],
      now,
    )
    expect(prisma.networkPc.updateMany).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { ip: '10.201.146.55', vlanId: 2146, ipSeenAt: now },
    })
  })

  it('drops an address DHCP gave to another machine, keeps a quiet PC’s', async () => {
    vi.mocked(prisma.networkPc.findMany).mockResolvedValue([pc] as never)
    await applyNeighbors([], now)
    expect(prisma.networkPc.updateMany).not.toHaveBeenCalled()
    await applyNeighbors([{ mac: 'BB', ip: '10.201.146.10', vlanId: 2146 }], now)
    expect(prisma.networkPc.updateMany).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { ip: null },
    })
  })
})

describe('exemptions', () => {
  it('exempts a PC only inside the room it is exempt in', async () => {
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([
      { vlanId: 2146, exemptPcIds: [1, 2] },
      { vlanId: 2147, exemptPcIds: [] },
    ] as never)
    vi.mocked(prisma.networkPc.findMany).mockResolvedValue([
      { id: 1, ip: '10.201.146.10', vlanId: 2146 },
      { id: 2, ip: '10.201.147.9', vlanId: 2147 },
    ] as never)
    expect(await exemptAddresses(now)).toEqual(['10.201.146.10'])
  })

  it('writes the placeholder when nobody is exempt', async () => {
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.networkPc.findMany).mockResolvedValue([] as never)
    const session = {
      listNeighbors: vi.fn(async () => []),
      setGroupAddresses: vi.fn(async () => undefined),
    }
    await applyExemptions({ exemptGroup: 'g' } as never, session as unknown as SwitchSession)
    expect(session.setGroupAddresses).toHaveBeenCalledWith('g', [PLACEHOLDER_IP])
  })

  it('still replaces leftovers of an earlier block when ARP cannot be read', async () => {
    vi.mocked(loadSwitchConfig).mockResolvedValue({ exemptGroup: 'g' } as never)
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue({ id: 1 } as never)
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([
      { vlanId: 2146, exemptPcIds: [] },
    ] as never)
    const session = {
      listNeighbors: vi.fn(async () => {
        throw new Error('ARP')
      }),
      setGroupAddresses: vi.fn(async () => undefined),
    }
    vi.mocked(withSwitchSession).mockImplementation(async (_cfg, fn) =>
      fn(session as unknown as SwitchSession),
    )
    await expect(refreshExemptions()).rejects.toThrow('ARP')
    expect(session.setGroupAddresses).toHaveBeenCalledWith('g', [PLACEHOLDER_IP])
  })

  it('empties the group after the last block, retrying until it worked', async () => {
    vi.mocked(loadSwitchConfig).mockResolvedValue({ exemptGroup: 'g' } as never)
    vi.mocked(prisma.internetBlock.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.networkPc.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.internetBlock.findFirst).mockResolvedValue(null)
    const setGroupAddresses = vi.fn().mockRejectedValueOnce(new Error('down'))
    const session = { listNeighbors: vi.fn(async () => []), setGroupAddresses }
    vi.mocked(withSwitchSession).mockImplementation(async (_cfg, fn) =>
      fn(session as unknown as SwitchSession),
    )
    // A failed write leaves the group suspect whatever ran before.
    await expect(
      applyExemptions({ exemptGroup: 'g' } as never, session as unknown as SwitchSession),
    ).rejects.toThrow('down')

    await refreshExemptions()
    expect(setGroupAddresses).toHaveBeenLastCalledWith('g', [PLACEHOLDER_IP])
    await refreshExemptions()
    expect(setGroupAddresses).toHaveBeenCalledTimes(2)
  })
})

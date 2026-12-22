import { describe, expect, it, vi } from 'vitest'
import { aclNameFromReference, classifyAcl } from '../switch-client'
import { formatFingerprint, normalizeFingerprint } from '../pinned-https'

describe('aclNameFromReference', () => {
  it('reads the name from a URI reference', () => {
    expect(aclNameFromReference('/rest/v10.09/system/acls/matura,ipv4')).toBe('matura')
  })

  it('reads an encoded comma', () => {
    expect(aclNameFromReference('/rest/v10.09/system/acls/matura%2Cipv4')).toBe('matura')
  })

  it('reads the older {key: uri} reference shape', () => {
    expect(aclNameFromReference({ 'matura,ipv4': '/rest/v10.04/system/acls/matura,ipv4' })).toBe(
      'matura',
    )
  })

  it('treats empty values as no ACL', () => {
    expect(aclNameFromReference(null)).toBeNull()
    expect(aclNameFromReference(undefined)).toBeNull()
    expect(aclNameFromReference({})).toBeNull()
    expect(aclNameFromReference('')).toBeNull()
  })
})

describe('classifyAcl', () => {
  it('tells our ACL from someone else’s', () => {
    expect(classifyAcl(2146, '/rest/v10.09/system/acls/matura,ipv4', 'matura')).toEqual({
      vlanId: 2146,
      exists: true,
      acl: 'ours',
    })
    expect(classifyAcl(2146, '/rest/v10.09/system/acls/exam2,ipv4', 'matura')).toEqual({
      vlanId: 2146,
      exists: true,
      acl: 'other',
      otherAcl: 'exam2',
    })
    expect(classifyAcl(2146, null, 'matura')).toEqual({ vlanId: 2146, exists: true, acl: 'none' })
  })
})

describe('fingerprints', () => {
  it('compares regardless of case and separators', () => {
    expect(normalizeFingerprint('ab:cd:ef')).toBe(normalizeFingerprint('ABCDEF'))
    expect(formatFingerprint('abcdef')).toBe('AB:CD:EF')
  })
})

describe('runExclusive', () => {
  it('serialises calls across separately loaded copies of the module', async () => {
    const a = await import('../switch-client')
    vi.resetModules()
    const b = await import('../switch-client')
    expect(b.runExclusive).not.toBe(a.runExclusive)

    const order: string[] = []
    const first = a.runExclusive(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      order.push('worker')
    })
    const second = b.runExclusive(async () => void order.push('route'))
    await Promise.all([first, second])
    expect(order).toEqual(['worker', 'route'])
  })
})

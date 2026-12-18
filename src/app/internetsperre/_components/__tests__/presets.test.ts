import { describe, expect, it } from 'vitest'
import { blockPresets, formatRemaining } from '../presets'

describe('blockPresets', () => {
  const ends = ['10:30', '11:25', '12:15', '16:40']

  it('offers the next two block ends, then fixed minutes', () => {
    const now = new Date(2026, 11, 18, 10, 0)
    const presets = blockPresets(now, ends)
    expect(presets.map(p => p.key)).toEqual([
      'until-10:30',
      'until-11:25',
      'min-15',
      'min-30',
      'min-50',
    ])
    expect(presets[0]!.until.getHours()).toBe(10)
    expect(presets[0]!.until.getMinutes()).toBe(30)
  })

  it('skips a block end that is less than five minutes away', () => {
    const now = new Date(2026, 11, 18, 10, 27)
    expect(blockPresets(now, ends)[0]!.key).toBe('until-11:25')
  })

  it('offers only minutes after the last block of the day', () => {
    const now = new Date(2026, 11, 18, 17, 0)
    expect(blockPresets(now, ends).every(p => p.kind === 'minutes')).toBe(true)
  })
})

describe('formatRemaining', () => {
  it('formats minutes and hours, never negative', () => {
    expect(formatRemaining(65_000)).toBe('1:05')
    expect(formatRemaining(3_725_000)).toBe('1:02:05')
    expect(formatRemaining(-5000)).toBe('0:00')
  })
})

import { describe, expect, it } from 'vitest'
import { captureParams } from '@/lib/capture-params'

function fakeStorage() {
  const data: Record<string, string> = {}
  return { data, setItem: (k: string, v: string) => { data[k] = v } }
}

describe('captureParams', () => {
  it('saves ref (read later as localStorage "ref") and area', () => {
    const s = fakeStorage()
    captureParams(new URLSearchParams('ref=ABC123&area=mx'), s)
    expect(s.data).toEqual({ ref: 'ABC123', area: 'mx' })
  })

  it('saves nothing when the params are absent or empty', () => {
    const s = fakeStorage()
    expect(captureParams(new URLSearchParams('ref=&x=1'), s)).toEqual([])
    expect(s.data).toEqual({})
  })
})

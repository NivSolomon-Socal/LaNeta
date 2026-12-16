import { describe, expect, it } from 'vitest'
import { createLatestGuard } from '@/lib/latest-request'

describe('createLatestGuard', () => {
  it('only the latest request is current', () => {
    const g = createLatestGuard()
    const first = g.start()
    expect(first()).toBe(true)
    const second = g.start()
    expect(first()).toBe(false)
    expect(second()).toBe(true)
  })
  it('cancel outdates pending requests', () => {
    const g = createLatestGuard()
    const r = g.start()
    g.cancel()
    expect(r()).toBe(false)
  })
})

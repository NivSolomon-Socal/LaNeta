import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// Stand-in for Clerk: the middleware runs the handler directly, with a signed-in or signed-out auth().
let userId: string | null = null
const protect = vi.fn()

vi.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: (handler: (auth: unknown, req: NextRequest) => unknown) => (req: NextRequest) => {
    const auth = Object.assign(async () => ({ userId }), { protect })
    return handler(auth, req)
  },
  createRouteMatcher: (patterns: string[]) => (req: NextRequest) =>
    patterns.some((p) => new RegExp(`^${p}$`).test(req.nextUrl.pathname)),
}))

import proxy from '@/proxy'

const run = (path: string) => (proxy as unknown as (req: NextRequest) => Promise<Response | undefined>)(new NextRequest(`http://localhost:3000${path}`))

describe('proxy: landing page redirect', () => {
  beforeEach(() => {
    userId = null
    protect.mockClear()
  })

  it('lets a signed-out visitor see /', async () => {
    const res = await run('/')
    expect(res).toBeUndefined()
    expect(protect).not.toHaveBeenCalled()
  })

  it('sends a signed-in visitor from / to /dashboard', async () => {
    userId = 'user_1'
    const res = (await run('/'))!
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
  })

  it('keeps var1, var2, area and ph_did on the redirect', async () => {
    userId = 'user_1'
    const res = (await run('/?var1=net&var2=abc&area=mx&ph_did=xyz'))!
    const url = new URL(res.headers.get('location')!)
    expect(url.pathname).toBe('/dashboard')
    expect(url.searchParams.get('var1')).toBe('net')
    expect(url.searchParams.get('var2')).toBe('abc')
    expect(url.searchParams.get('area')).toBe('mx')
    expect(url.searchParams.get('ph_did')).toBe('xyz')
  })

  it('does not redirect a signed-in visitor on other public pages', async () => {
    userId = 'user_1'
    expect(await run('/sign-up')).toBeUndefined()
    expect(await run('/sign-in')).toBeUndefined()
  })

  it('still protects private pages for a signed-out visitor', async () => {
    await run('/dashboard')
    expect(protect).toHaveBeenCalledTimes(1)
  })
})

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

const run = (path: string, cookie?: string) =>
  (proxy as unknown as (req: NextRequest) => Promise<Response>)(
    new NextRequest(`http://localhost:3000${path}`, cookie ? { headers: { cookie } } : undefined),
  )

const isRedirect = (res: Response) => res.status === 307 && res.headers.has('location')
const setCookie = (res: Response) => res.headers.get('set-cookie') ?? ''

describe('proxy: landing page redirect', () => {
  beforeEach(() => {
    userId = null
    protect.mockClear()
  })

  it('lets a signed-out visitor see /', async () => {
    const res = await run('/')
    expect(isRedirect(res)).toBe(false)
    expect(protect).not.toHaveBeenCalled()
  })

  it('sends a signed-in visitor from / to /dashboard', async () => {
    userId = 'user_1'
    const res = await run('/')
    expect(isRedirect(res)).toBe(true)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/dashboard')
  })

  it('keeps var1, var2, area and ph_did on the redirect', async () => {
    userId = 'user_1'
    const res = await run('/?var1=net&var2=abc&area=mx&ph_did=xyz')
    const url = new URL(res.headers.get('location')!)
    expect(url.pathname).toBe('/dashboard')
    expect(url.searchParams.get('var1')).toBe('net')
    expect(url.searchParams.get('var2')).toBe('abc')
    expect(url.searchParams.get('area')).toBe('mx')
    expect(url.searchParams.get('ph_did')).toBe('xyz')
  })

  it('does not redirect a signed-in visitor on other public pages', async () => {
    userId = 'user_1'
    expect(isRedirect(await run('/sign-up'))).toBe(false)
    expect(isRedirect(await run('/sign-in'))).toBe(false)
  })

  it('still protects private pages for a signed-out visitor', async () => {
    await run('/dashboard')
    expect(protect).toHaveBeenCalledTimes(1)
  })
})

describe('proxy: affiliate cookies on the landing page', () => {
  beforeEach(() => {
    userId = null
    protect.mockClear()
  })

  it('saves var1, var2 and area as cookies for a signed-out visitor on /', async () => {
    const res = await run('/?var1=net&var2=abc&area=mx')
    expect(isRedirect(res)).toBe(false)
    const c = setCookie(res)
    expect(c).toContain('laneta_var1=net')
    expect(c).toContain('laneta_var2=abc')
    expect(c).toContain('laneta_area=mx')
  })

  it('also saves them on the redirect for a signed-in visitor', async () => {
    userId = 'user_1'
    const res = await run('/?var1=net&var2=abc&area=mx')
    expect(isRedirect(res)).toBe(true)
    const c = setCookie(res)
    expect(c).toContain('laneta_var1=net')
    expect(c).toContain('laneta_var2=abc')
    expect(c).toContain('laneta_area=mx')
  })

  it('first click wins: a partner already in the cookies is not replaced, also on the redirect', async () => {
    userId = 'user_1'
    const res = await run('/?var1=other&var2=zzz', 'laneta_var1=net; laneta_var2=abc')
    expect(isRedirect(res)).toBe(true)
    expect(setCookie(res)).not.toContain('other')
    expect(setCookie(res)).not.toContain('zzz')
  })

  it('sets no cookies when the link has no tracking params', async () => {
    expect(setCookie(await run('/'))).toBe('')
  })
})

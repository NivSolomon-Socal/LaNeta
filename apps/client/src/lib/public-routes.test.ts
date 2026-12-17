import { createRouteMatcher } from '@clerk/nextjs/server'
import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { NEVER_REDIRECT_PATHS } from './onboarding'
import { PUBLIC_ROUTES } from './public-routes'

const isPublic = (path: string) => createRouteMatcher(PUBLIC_ROUTES)(new NextRequest(`http://localhost${path}`))

describe('PUBLIC_ROUTES', () => {
  it('opens the unsubscribe link without signing in, with its query', () => {
    expect(isPublic('/unsubscribe?uid=u1&token=t1')).toBe(true)
  })

  it('opens the legal pages without signing in', () => {
    expect(isPublic('/privacy-policy')).toBe(true)
    expect(isPublic('/terms-of-use')).toBe(true)
  })

  it('covers every page onboarding never redirects', () => {
    for (const path of NEVER_REDIRECT_PATHS) expect(isPublic(path), path).toBe(true)
  })

  it('keeps player pages behind sign-in', () => {
    expect(isPublic('/dashboard')).toBe(false)
    expect(isPublic('/profile')).toBe(false)
    expect(isPublic('/api/user/me')).toBe(false)
  })
})

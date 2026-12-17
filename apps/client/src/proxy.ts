import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { PUBLIC_ROUTES } from '@/lib/public-routes'
import { setTrackingCookies } from '@/lib/tracking-params'

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES)

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect()
  }
  // Save affiliate params as 1-year cookies before any page redirect can drop them
  // (first click wins: a partner already in the request's cookies is kept).
  const res = NextResponse.next()
  setTrackingCookies(req.nextUrl, res.cookies, req.cookies)
  return res
})

export const config = {
  matcher: [
    // Skip Next.js internals and all static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
}

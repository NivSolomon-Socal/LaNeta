import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { PUBLIC_ROUTES } from '@/lib/public-routes'
import { setTrackingCookies } from '@/lib/tracking-params'

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES)

export default clerkMiddleware(async (auth, req) => {
  // Signed-in visitors skip the landing page. A user who hasn't finished onboarding is sent
  // on to /onboarding by UserContext, as for any other page.
  if (req.nextUrl.pathname === '/') {
    const { userId } = await auth()
    if (userId) {
      // Keep the query string so var1/var2/area and ph_did still reach the app.
      const url = req.nextUrl.clone()
      url.pathname = '/dashboard'
      // The redirect carries the cookies too, so a signed-in click on an affiliate link is
      // still recorded (first click wins).
      const redirect = NextResponse.redirect(url)
      setTrackingCookies(req.nextUrl, redirect.cookies, req.cookies)
      return redirect
    }
  }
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

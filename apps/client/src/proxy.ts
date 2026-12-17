import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { PUBLIC_ROUTES } from '@/lib/public-routes'
import { saveAttribution } from '@/lib/attribution'

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES)

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect()
  }
  // Save the link's attribution (var1/var2/area, ref) as cookies before any page or redirect can
  // drop it; rules in src/lib/attribution.ts. A signed-out visit to a protected page was already
  // redirected above: its params are saved on the sign-in request, from redirect_url.
  const res = NextResponse.next()
  saveAttribution(req.nextUrl, res.cookies, req.cookies)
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

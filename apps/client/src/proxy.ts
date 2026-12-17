import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'

const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/onboarding',
  '/comment(.*)',
  '/api/top-events(.*)',
  '/api/submit-offer',
])

export default clerkMiddleware(async (auth, req) => {
  // Signed-in visitors skip the landing page. A user who hasn't finished onboarding is sent
  // on to /onboarding by UserContext, as for any other page.
  if (req.nextUrl.pathname === '/') {
    const { userId } = await auth()
    if (userId) {
      // Keep the query string so var1/var2/area and ph_did still reach the app.
      const url = req.nextUrl.clone()
      url.pathname = '/dashboard'
      return NextResponse.redirect(url)
    }
  }
  if (!isPublicRoute(req)) {
    await auth.protect()
  }
})

export const config = {
  matcher: [
    // Skip Next.js internals and all static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
}

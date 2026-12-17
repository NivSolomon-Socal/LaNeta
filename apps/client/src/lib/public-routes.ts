/**
 * Pages and routes open without signing in (Clerk's middleware in src/proxy.ts).
 * Everything else sends a signed-out visitor to sign-in.
 *
 * /unsubscribe is reached from the link in every email's footer, usually signed out;
 * the legal pages are linked from emails and the landing page. They're also the pages
 * a signed-in player can open without finishing onboarding (NEVER_REDIRECT_PATHS).
 */
export const PUBLIC_ROUTES = [
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/onboarding',
  '/unsubscribe',
  '/privacy-policy',
  '/terms-of-use',
  '/comment(.*)',
  '/api/top-events(.*)',
  '/api/submit-offer',
]

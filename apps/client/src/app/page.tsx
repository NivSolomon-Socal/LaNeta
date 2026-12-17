import { redirect } from 'next/navigation'
import { withTrackingParams } from '@/lib/tracking-params'

// Keep the affiliate params (var1/var2/area) on the redirect: links to the app root
// would otherwise lose the attribution before the browser can save it.
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  redirect(withTrackingParams('/sign-in', await searchParams))
}

import { redirect } from 'next/navigation'
import { ATTRIBUTION_PARAMS, pathWithParams } from '@/lib/attribution'

/**
 * Sends `/` to sign-in keeping the attribution params (var1/var2/area, ref); the others are
 * dropped. The proxy has already saved them as cookies on this request; keeping them on the URL
 * also covers a browser that refused the cookies.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  redirect(pathWithParams('/sign-in', await searchParams, ATTRIBUTION_PARAMS))
}

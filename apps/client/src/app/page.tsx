import { redirect } from 'next/navigation'
import { REF_PARAM, pathWithParams } from '@/lib/capture-params'
import { TRACKED_PARAMS } from '@/lib/tracking-params'

/**
 * Sends `/` to sign-in keeping the affiliate params (var1/var2/area), which links to the app root
 * would otherwise lose before the browser can save them, and the referral code `ref`, captured
 * there. Other params are dropped.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  redirect(pathWithParams('/sign-in', await searchParams, [...TRACKED_PARAMS, REF_PARAM]))
}

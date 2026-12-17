import { redirect } from 'next/navigation'
import { pathWithParams } from '@/lib/capture-params'

/** Sends `/` to sign-in, keeping the query params (ref, var1, var2, area …) for the capture there. */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  redirect(pathWithParams('/sign-in', await searchParams))
}

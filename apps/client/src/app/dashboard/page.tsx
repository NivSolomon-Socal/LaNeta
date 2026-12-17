import { fetchTopEvents } from '@/services/caliente'
import DashboardClient from './DashboardClient'

export const dynamic = 'force-dynamic'

export default async function HomePage() {
  // Fetch hot games server-side so they're available immediately on render
  const initialTopEvents = await fetchTopEvents(7)

  return <DashboardClient initialTopEvents={initialTopEvents} />
}

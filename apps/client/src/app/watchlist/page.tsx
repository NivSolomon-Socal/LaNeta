'use client'

export const dynamic = 'force-dynamic'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useWatchlist } from '@/contexts/WatchlistContext'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Header } from '@/components/organisms/Header'
import { BottomNav } from '@/components/organisms/BottomNav'
import { WatchlistList } from '@/components/organisms/WatchlistList'
import { Eye, ArrowLeft } from 'lucide-react'

export default function WatchlistPage() {
  const router = useRouter()
  const { isSignedIn } = useAuth()
  const { refetch, loading, loaded, failed } = useWatchlist()
  const { navigateTo, pageReady } = useNavigationLoader()

  useEffect(() => {
    pageReady()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Fresh prices on a return visit, or another try after a failed first load. The first
  // load is the context's own fetch, so opening the page doesn't fetch twice.
  useEffect(() => {
    if (isSignedIn && !loading && (loaded || failed)) refetch()
  }, [isSignedIn]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-screen bg-bg-primary flex flex-col">
      <Header />

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-6 pb-24 md:pb-8">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => router.back()}
            className="p-2 rounded-xl bg-bg-secondary border border-border hover:bg-bg-tertiary transition-colors"
            aria-label="Volver"
          >
            <ArrowLeft className="w-4 h-4 text-text-secondary" aria-hidden="true" />
          </button>
          <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
            <Eye className="w-5 h-5 text-accent-primary" aria-hidden="true" />
            Mis Cuotas
          </h1>
        </div>

        <WatchlistList onExplore={() => navigateTo('/futbol')} />
      </main>

      <BottomNav />
    </div>
  )
}

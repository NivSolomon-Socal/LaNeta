'use client'

export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Button } from '@/components/atoms/Button'

export default function NotFound() {
  return (
    <div className="min-h-dvh bg-bg-primary flex items-center justify-center px-4">
      <div className="text-center">
        <h1 className="text-5xl xs:text-6xl font-bold text-text-primary mb-3 xs:mb-4">404</h1>
        <p className="text-lg xs:text-xl text-text-secondary mb-6 xs:mb-8">
          Pagina no encontrada
        </p>
        <Link href="/">
          <Button size="lg">
            Volver al inicio
          </Button>
        </Link>
      </div>
    </div>
  )
}

'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

type Status = 'idle' | 'loading' | 'success' | 'error'

function UnsubscribeContent() {
  const searchParams = useSearchParams()
  const uid = searchParams.get('uid')
  const token = searchParams.get('token')
  const [status, setStatus] = useState<Status>('idle')

  const hasParams = !!(uid && token)

  async function handleUnsubscribe() {
    if (!uid || !token) return
    setStatus('loading')
    try {
      const res = await fetch(`${API_URL}/api/unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, token }),
      })
      if (res.ok) {
        setStatus('success')
        toast.success('Te has dado de baja correctamente')
      } else {
        setStatus('error')
        toast.error('Error al procesar tu solicitud')
      }
    } catch {
      setStatus('error')
      toast.error('Error de conexion')
    }
  }

  useEffect(() => {
    if (hasParams && status === 'idle') {
      handleUnsubscribe()
    }
  }, [hasParams])

  return (
    <div className="text-center max-w-md">
      <h1 className="text-3xl font-bold text-text-primary mb-4">
        {status === 'success' ? 'Te has dado de baja' : 'Cancelar suscripcion'}
      </h1>

      {!hasParams && (
        <p className="text-text-secondary mb-6">
          El enlace no es valido. Si deseas gestionar tus preferencias de correo, visita tu perfil.
        </p>
      )}

      {status === 'loading' && (
        <p className="text-text-secondary mb-6">Procesando...</p>
      )}

      {status === 'success' && (
        <p className="text-text-secondary mb-6">
          Ya no recibiras correos de laneta.ai. Si cambias de opinion, puedes reactivar las notificaciones desde tu perfil.
        </p>
      )}

      {status === 'error' && (
        <div className="mb-6">
          <p className="text-text-secondary mb-4">
            Hubo un error al procesar tu solicitud. Intenta de nuevo o gestiona tus preferencias desde tu perfil.
          </p>
          <button
            onClick={handleUnsubscribe}
            className="px-6 py-3 bg-primary text-white font-semibold rounded-xl hover:opacity-90 transition-opacity"
          >
            Reintentar
          </button>
        </div>
      )}

      <Link
        href="/"
        className="text-primary font-semibold hover:underline"
      >
        Volver al inicio
      </Link>
    </div>
  )
}

export default function UnsubscribePage() {
  return (
    <div className="min-h-dvh bg-bg-primary flex items-center justify-center px-4">
      <Suspense fallback={<p className="text-text-secondary">Cargando...</p>}>
        <UnsubscribeContent />
      </Suspense>
    </div>
  )
}

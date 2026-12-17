'use client'

import { useState, forwardRef } from 'react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { Gift, Mail, CheckCircle } from 'lucide-react'

interface OfferBannerProps {
  className?: string
}

export const OfferBanner = forwardRef<HTMLDivElement, OfferBannerProps>(
  ({ className }, ref) => {
    const [email, setEmail] = useState('')
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [isSubmitted, setIsSubmitted] = useState(false)
    const [error, setError] = useState('')

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault()
      setError('')

      if (!email || !email.includes('@')) {
        setError('Por favor ingresa un correo válido')
        return
      }

      setIsSubmitting(true)

      try {
        const response = await fetch('/api/submit-offer', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email }),
        })

        if (!response.ok) {
          throw new Error('Error al enviar')
        }

        setIsSubmitted(true)
        setEmail('')
      } catch {
        setError('Hubo un error. Por favor intenta de nuevo.')
      } finally {
        setIsSubmitting(false)
      }
    }

    if (isSubmitted) {
      return (
        <div
          ref={ref}
          id="offer-form"
          className={cn(
            'bg-gradient-to-r from-accent-success/20 via-bg-secondary to-accent-success/20',
            'border border-accent-success/30 rounded-xl p-8 md:p-12',
            className
          )}
        >
          <div className="flex flex-col items-center text-center">
            <CheckCircle className="w-16 h-16 text-accent-success mb-4" />
            <h3 className="text-2xl font-bold text-text-primary mb-2">
              ¡Registro exitoso!
            </h3>
            <p className="text-text-secondary">
              Te enviaremos la oferta exclusiva a tu correo muy pronto.
            </p>
          </div>
        </div>
      )
    }

    return (
      <div
        ref={ref}
        id="offer-form"
        className={cn(
          'bg-gradient-to-r from-accent-premium/20 via-bg-secondary to-accent-primary/20',
          'border border-accent-premium/30 rounded-xl p-5 xs:p-8 md:p-12',
          className
        )}
      >
        <div className="max-w-2xl mx-auto text-center">
          <Badge variant="premium" size="md" className="mb-4">
            <Gift className="w-4 h-4 mr-1" />
            Oferta Exclusiva
          </Badge>

          <h3 className="text-xl xs:text-2xl md:text-3xl font-bold text-text-primary mb-2 xs:mb-3">
            Recibe ofertas de alto valor
          </h3>
          <p className="text-text-secondary text-sm xs:text-base mb-5 xs:mb-8">
            Suscríbete y recibe las mejores promociones y bonos exclusivos de las
            casas de apuestas directamente en tu correo.
          </p>

          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto">
            <div className="relative flex-1">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-text-tertiary" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@correo.com"
                className={cn(
                  'w-full pl-10 pr-4 py-3 rounded-lg',
                  'bg-bg-tertiary border border-border',
                  'text-text-primary placeholder:text-text-tertiary',
                  'focus:outline-none focus:ring-2 focus:ring-accent-premium focus:border-transparent',
                  'transition-all duration-200'
                )}
              />
            </div>
            <Button
              type="submit"
              size="lg"
              isLoading={isSubmitting}
              className="shrink-0"
            >
              Obtener Oferta
            </Button>
          </form>

          {error && (
            <p className="text-accent-danger text-sm mt-3">{error}</p>
          )}

          <p className="text-text-muted text-xs mt-4">
            Al suscribirte aceptas recibir correos promocionales. Puedes cancelar en cualquier momento.
          </p>
        </div>
      </div>
    )
  }
)

OfferBanner.displayName = 'OfferBanner'

'use client'

import { useState, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { X, TrendingUp, Zap, Users, ChevronRight } from 'lucide-react'
import { SignUpButton, useAuth } from '@clerk/nextjs'

const STORAGE_KEY = 'laneta_signup_popup_dismissed'

export const SignupSliderPopup = () => {
  const [isOpen, setIsOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const { isSignedIn, isLoaded } = useAuth()
  const pathname = usePathname()

  // Wait for mount to avoid hydration issues
  useEffect(() => {
    setMounted(true)
  }, [])

  // Auto-open after 3 seconds if not dismissed and not signed in
  useEffect(() => {
    if (!mounted || !isLoaded) return
    if (isSignedIn) return

    const dismissed = localStorage.getItem(STORAGE_KEY)
    if (dismissed === 'true') return

    const timer = setTimeout(() => {
      setIsOpen(true)
    }, 3000)

    return () => clearTimeout(timer)
  }, [mounted, isLoaded, isSignedIn])

  // Handle dismiss - save to localStorage
  const handleDismiss = () => {
    setIsOpen(false)
    localStorage.setItem(STORAGE_KEY, 'true')
  }

  // Handle escape key
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleDismiss()
      }
    }

    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
    }

    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isOpen])

  // Don't render if signed in or not mounted
  if (!mounted || !isLoaded || isSignedIn) return null
  // Hide on public share landings — those pages are already the pitch
  if (pathname?.startsWith('/comment')) return null

  return (
    <>
      {/* Backdrop */}
      <div
        className={`
          fixed inset-0 bg-black/50 backdrop-blur-sm z-[99]
          transition-opacity duration-500
          ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}
        `}
        onClick={handleDismiss}
      />

      {/* Popup */}
      <div
        className={`
          fixed bottom-0 left-1/2 -translate-x-1/2 md:bottom-8 z-[100]
          w-full md:w-auto md:max-w-[360px]
          transition-all duration-700 ease-[cubic-bezier(0.34,1.56,0.64,1)]
          ${isOpen
            ? 'opacity-100 translate-y-0 scale-100'
            : 'opacity-0 translate-y-full scale-95 pointer-events-none'
          }
        `}
      >
        <div className="relative bg-gradient-to-br from-bg-elevated via-bg-elevated to-bg-tertiary border-t md:border border-accent-primary/40 rounded-t-3xl md:rounded-2xl p-4 xs:p-6 md:p-7 shadow-2xl shadow-accent-primary/20 overflow-hidden">
          {/* Animated background effects */}
          <div className="absolute -top-24 -right-24 w-48 h-48 bg-accent-primary/30 rounded-full blur-3xl animate-pulse" />
          <div className="absolute -bottom-16 -left-16 w-40 h-40 bg-accent-success/20 rounded-full blur-3xl animate-pulse" style={{ animationDelay: '1s' }} />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-32 h-32 bg-accent-warning/10 rounded-full blur-2xl" />

          {/* Close button */}
          <button
            onClick={handleDismiss}
            className="absolute top-4 right-4 p-2 rounded-full bg-bg-tertiary/80 hover:bg-bg-tertiary transition-all text-text-tertiary hover:text-text-primary hover:scale-110 z-20"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Content */}
          <div className="relative z-10">
            {/* Badge */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-accent-success/20 border border-accent-success/30 rounded-full text-accent-success text-xs font-semibold mb-4">
              <Zap className="w-3 h-3" />
              Oferta por tiempo limitado
            </div>

            {/* Main headline */}
            <h3 className="text-lg xs:text-xl md:text-2xl font-display font-bold text-text-primary mb-2 leading-tight">
              ¿Quieres ganar más en tus apuestas?
            </h3>

            <p className="text-sm text-text-secondary mb-5">
              Compara cuotas de <span className="text-accent-primary font-semibold">+10 casas</span> y encuentra las más rentables al instante.
            </p>

            {/* Social proof */}
            <div className="flex items-center gap-2 xs:gap-3 mb-4 xs:mb-5 p-2.5 xs:p-3 bg-bg-primary/50 rounded-xl border border-border/50">
              <div className="flex -space-x-2 shrink-0">
                <div className="w-7 h-7 xs:w-8 xs:h-8 rounded-full bg-gradient-to-br from-accent-primary to-accent-warning flex items-center justify-center text-white text-[10px] xs:text-xs font-bold border-2 border-bg-elevated">E</div>
                <div className="w-7 h-7 xs:w-8 xs:h-8 rounded-full bg-gradient-to-br from-accent-success to-teal-400 flex items-center justify-center text-white text-[10px] xs:text-xs font-bold border-2 border-bg-elevated">M</div>
                <div className="w-7 h-7 xs:w-8 xs:h-8 rounded-full bg-gradient-to-br from-accent-premium to-purple-400 flex items-center justify-center text-white text-[10px] xs:text-xs font-bold border-2 border-bg-elevated">J</div>
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-1 text-text-primary text-sm font-medium">
                  <Users className="w-3.5 h-3.5 text-accent-success" />
                  <span>2,847 usuarios</span>
                </div>
                <p className="text-xs text-text-tertiary">se registraron esta semana</p>
              </div>
            </div>

            {/* CTA Button */}
            <SignUpButton mode="modal">
              <button className="group w-full py-4 px-5 bg-gradient-to-r from-accent-primary via-accent-primary-hover to-accent-primary text-white font-bold rounded-xl shadow-lg shadow-accent-primary/30 hover:shadow-xl hover:shadow-accent-primary/40 transition-all duration-300 transform hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-2 text-base">
                <TrendingUp className="w-5 h-5" />
                Crear Cuenta Gratis
                <ChevronRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
              </button>
            </SignUpButton>

            {/* Trust badges */}
            <div className="flex items-center justify-center gap-4 mt-4 text-xs text-text-muted">
              <span className="flex items-center gap-1">
                <svg className="w-3.5 h-3.5 text-accent-success" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                100% Gratis
              </span>
              <span className="flex items-center gap-1">
                <svg className="w-3.5 h-3.5 text-accent-success" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                Sin tarjeta
              </span>
              <span className="flex items-center gap-1">
                <svg className="w-3.5 h-3.5 text-accent-success" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
                30 seg
              </span>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

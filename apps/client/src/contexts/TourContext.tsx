'use client'

import { createContext, useContext, useState, useCallback, useRef, ReactNode } from 'react'
import {
  Hand, Menu, ClipboardList, Bell, User, Star, Goal, BarChart3,
  Eye, TrendingUp, Pin, MessageCircle, Smartphone, Download,
  type LucideIcon
} from 'lucide-react'

export interface TourStep {
  target: string // data-tour attribute value
  title: string
  description: string
  position?: 'top' | 'bottom' | 'left' | 'right'
  icon?: LucideIcon
  iconColor?: string
  action?: string // action ID to trigger on enter
  cleanupAction?: string // action ID to trigger on exit
  variant?: 'spotlight' | 'card' // 'card' = centered card without spotlight
}

type TourActionHandler = (actionId: string) => void

interface TourContextType {
  isActive: boolean
  currentStep: number
  steps: TourStep[]
  startTour: () => void
  nextStep: () => void
  prevStep: () => void
  skipTour: () => void
  hasCompletedTour: boolean
  showingConfetti: boolean
  dismissConfetti: () => void
  registerActionHandler: (handler: TourActionHandler) => void
}

const TourContext = createContext<TourContextType | undefined>(undefined)

const TOUR_STORAGE_KEY = 'laneta_tour_completed'

const tourSteps: TourStep[] = [
  {
    target: 'welcome',
    title: 'Bienvenido a LA NETA',
    description: 'Te mostraremos como usar la app para encontrar las mejores cuotas deportivas de Mexico. Vamos paso a paso.',
    icon: Hand,
    iconColor: '#F59E0B',
    variant: 'card',
  },
  {
    target: 'header-menu',
    title: 'Menu de Navegacion',
    description: 'Abre el menu lateral para acceder a todos los deportes, tu perfil y configuracion.',
    position: 'bottom',
    icon: Menu,
    iconColor: '#6B7280',
  },
  {
    target: 'sidebar-content',
    title: 'Menu Lateral',
    description: 'Desde aqui puedes navegar a cada deporte, ver eventos en vivo, cambiar el tema y cerrar sesion.',
    position: 'right',
    icon: ClipboardList,
    iconColor: '#3B82F6',
    action: 'open-sidebar',
    cleanupAction: 'close-sidebar',
  },
  {
    target: 'header-notifications',
    title: 'Notificaciones',
    description: 'Recibe alertas en tiempo real sobre movimientos de cuotas y eventos importantes.',
    position: 'bottom',
    icon: Bell,
    iconColor: '#F59E0B',
  },
  {
    target: 'header-profile',
    title: 'Tu Perfil',
    description: 'Accede a tu perfil, configura alertas y gestiona tu watchlist de cuotas.',
    position: 'bottom',
    icon: User,
    iconColor: '#6B7280',
  },
  {
    target: 'featured-carousel',
    title: 'Eventos Destacados',
    description: 'Aqui veras los eventos mas importantes del momento. Desliza para explorar mas.',
    position: 'bottom',
    icon: Star,
    iconColor: '#F59E0B',
  },
  {
    target: 'sport-tabs',
    title: 'Filtrar por Deporte',
    description: 'Selecciona un deporte para ver solo los eventos que te interesan: futbol, basketball, box y mas.',
    position: 'top',
    icon: Goal,
    iconColor: '#22C55E',
  },
  {
    target: 'event-card',
    title: 'Tarjeta de Evento',
    description: 'Cada tarjeta muestra los equipos, cuotas y probabilidades. Toca "Comparar" para ver todas las casas de apuestas.',
    position: 'top',
    icon: BarChart3,
    iconColor: '#8B5CF6',
  },
  {
    target: 'tour-watch-button',
    title: 'Seguir Cuotas',
    description: 'Toca el icono del ojo en cualquier cuota para seguirla. Recibiras alertas cuando la cuota suba o baje.',
    position: 'top',
    icon: Eye,
    iconColor: '#3B82F6',
    action: 'show-watch-buttons',
    cleanupAction: 'hide-watch-buttons',
  },
  {
    target: 'tour-modal-content',
    title: 'Comparacion de Cuotas',
    description: 'Aqui ves las cuotas de todas las casas de apuestas lado a lado. Encuentra la mejor cuota y apuesta directo desde aqui.',
    position: 'bottom',
    icon: TrendingUp,
    iconColor: '#22C55E',
    action: 'open-modal',
    cleanupAction: 'close-modal',
  },
  {
    target: 'watchlist-tab',
    title: 'Tu Watchlist',
    description: 'Todas las cuotas que sigas apareceran en la pestana "Mis Cuotas" de tu perfil. Ahi podras ver los cambios y eliminar las que ya no te interesen.',
    icon: Pin,
    iconColor: '#EF4444',
    variant: 'card',
  },
  {
    target: 'event-page',
    title: 'Pagina del Evento',
    description: 'Toca "Mercados" en cualquier tarjeta para ver todos los mercados disponibles (goles, corners, handicap y mas). Al final de la pagina encontraras la seccion de comentarios donde puedes opinar y leer lo que dicen otros usuarios.',
    icon: MessageCircle,
    iconColor: '#3B82F6',
    variant: 'card',
  },
  {
    target: 'bottom-nav',
    title: 'Navegacion Rapida',
    description: 'Usa la barra inferior para ir al inicio, ver eventos en vivo o acceder a tu perfil.',
    position: 'top',
    icon: Smartphone,
    iconColor: '#6B7280',
  },
  {
    target: 'install-app',
    title: 'Instalar LA NETA',
    description: '',  // Dynamic - set by the GuidedTour component based on platform
    icon: Download,
    iconColor: '#22C55E',
    variant: 'card',
    action: 'try-install',
  },
]

export function TourProvider({ children }: { children: ReactNode }) {
  const [isActive, setIsActive] = useState(false)
  const [currentStep, setCurrentStep] = useState(0)
  const [hasCompletedTour, setHasCompletedTour] = useState(() => {
    if (typeof window === 'undefined') return false
    return localStorage.getItem(TOUR_STORAGE_KEY) === 'true'
  })
  const [showingConfetti, setShowingConfetti] = useState(false)
  const actionHandlerRef = useRef<TourActionHandler | null>(null)

  const registerActionHandler = useCallback((handler: TourActionHandler) => {
    actionHandlerRef.current = handler
  }, [])

  const fireAction = useCallback((actionId: string | undefined) => {
    if (actionId && actionHandlerRef.current) {
      actionHandlerRef.current(actionId)
    }
  }, [])

  const dismissConfetti = useCallback(() => {
    setShowingConfetti(false)
  }, [])

  const completeTour = useCallback(() => {
    fireAction(tourSteps[tourSteps.length - 1]?.cleanupAction)
    setIsActive(false)
    setCurrentStep(0)
    setHasCompletedTour(true)
    setShowingConfetti(true)
    localStorage.setItem(TOUR_STORAGE_KEY, 'true')
  }, [fireAction])

  const startTour = useCallback(() => {
    setCurrentStep(0)
    setIsActive(true)
  }, [])

  const goToStep = useCallback((from: number, to: number) => {
    fireAction(tourSteps[from]?.cleanupAction)
    setCurrentStep(to)
    setTimeout(() => {
      fireAction(tourSteps[to]?.action)
    }, 50)
  }, [fireAction])

  const nextStep = useCallback(() => {
    if (currentStep >= tourSteps.length - 1) {
      completeTour()
    } else {
      goToStep(currentStep, currentStep + 1)
    }
  }, [currentStep, completeTour, goToStep])

  const prevStep = useCallback(() => {
    if (currentStep > 0) {
      goToStep(currentStep, currentStep - 1)
    }
  }, [currentStep, goToStep])

  const skipTour = useCallback(() => {
    fireAction(tourSteps[currentStep]?.cleanupAction)
    setIsActive(false)
    setCurrentStep(0)
    setHasCompletedTour(true)
    localStorage.setItem(TOUR_STORAGE_KEY, 'true')
  }, [currentStep, fireAction])

  return (
    <TourContext.Provider
      value={{
        isActive,
        currentStep,
        steps: tourSteps,
        startTour,
        nextStep,
        prevStep,
        skipTour,
        hasCompletedTour,
        showingConfetti,
        dismissConfetti,
        registerActionHandler,
      }}
    >
      {children}
    </TourContext.Provider>
  )
}

export function useTour() {
  const context = useContext(TourContext)
  if (context === undefined) {
    throw new Error('useTour must be used within a TourProvider')
  }
  return context
}

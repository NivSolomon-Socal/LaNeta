'use client'

export const dynamic = 'force-dynamic'

import { useState, useCallback, useEffect, useRef, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Button } from '@/components/atoms/Button'
import { BrandSelector } from '@/components/molecules/BrandSelector'
import { cn } from '@/lib/utils'
import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES, countryOfTypedNumber, phoneErrorToSpanish, toE164 } from '@/lib/phone'
import { CountryPhonePicker } from '@/components/molecules/CountryPhonePicker'
import { SPORTS_ALERTS_NEEDS_EMAIL_HINT, isSportsAlertsDisabled } from '@/lib/alert-preferences'
import {
  ONBOARDING_STEPS, isValidBudget, missingSteps, onboardingMode, prefillFromUser, resolveStep, safeNext,
  type OnboardingStep,
} from '@/lib/onboarding'
import type { CountryCode } from 'libphonenumber-js/max'
import {
  Target, Flame, Diamond, Rocket, Coffee, Zap, Trophy, Coins, Timer, Bell,
  Check, Sparkles, PartyPopper, CheckCircle, BellOff, Building2, Phone
} from 'lucide-react'

const BUDGET_PRESETS = [
  { value: 500, label: '$500', icon: Target, iconColor: '#3B82F6' },
  { value: 1000, label: '$1K', icon: Flame, iconColor: '#F97316' },
  { value: 2500, label: '$2.5K', icon: Diamond, iconColor: '#A855F7' },
  { value: 5000, label: '$5K+', icon: Rocket, iconColor: '#EF4444' },
]

const TIME_STEPS = [
  { value: '1 hour', minutes: 60, label: '1H', tag: 'Casual', icon: Coffee, iconColor: '#92400E' },
  { value: '3 hours', minutes: 180, label: '3H', tag: 'Regular', icon: Zap, iconColor: '#FACC15' },
  { value: '6 hours', minutes: 360, label: '6H', tag: 'Dedicado', icon: Flame, iconColor: '#F97316' },
  { value: '12 hours', minutes: 720, label: '12H+', tag: 'Pro', icon: Trophy, iconColor: '#F59E0B' },
]

// One per /onboarding?step=<id>, in the order of ONBOARDING_STEPS (@/lib/onboarding).
const STEPS: { number: number; id: OnboardingStep; title: string; icon: typeof Coins; iconColor: string; accent: string; cta: string }[] = [
  { number: 1, id: 'budget', title: 'Presupuesto', icon: Coins, iconColor: '#F59E0B', accent: '#FF6B35', cta: 'VAMOS' },
  { number: 2, id: 'accounts', title: 'Cuentas', icon: Building2, iconColor: '#818CF8', accent: '#818CF8', cta: 'SIGUIENTE' },
  { number: 3, id: 'time', title: 'Tiempo', icon: Timer, iconColor: '#CF3E81', accent: '#CF3E81', cta: 'SIGUIENTE' },
  { number: 4, id: 'phone', title: 'Teléfono', icon: Phone, iconColor: '#38BDF8', accent: '#38BDF8', cta: 'CASI LISTO' },
  { number: 5, id: 'alerts', title: 'Alertas', icon: Bell, iconColor: '#2DD4A0', accent: '#2DD4A0', cta: 'COMENZAR' },
]

declare global {
  interface Window {
    dataLayer: Record<string, unknown>[]
  }
}

function GtmSignupEvent() {
  const searchParams = useSearchParams()

  useEffect(() => {
    if (searchParams.get('gtm_signup') === '1') {
      window.dataLayer = window.dataLayer || []
      window.dataLayer.push({ event: 'sign_up' })
      // Drop only gtm_signup: step and next stay in the URL.
      const url = new URL(window.location.href)
      url.searchParams.delete('gtm_signup')
      window.history.replaceState(null, '', `${url.pathname}${url.search}`)
    }
  }, [searchParams])

  return null
}

// useSearchParams (the ?step= in the URL) needs a Suspense boundary.
export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingFlow />
    </Suspense>
  )
}

function OnboardingFlow() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { getToken } = useAuth()
  const { user, loading, refetch } = useUser()
  const { pageReady } = useNavigationLoader()
  // new / full (prefilled) / single (one missing step) / done: see onboardingMode.
  const mode = user ? onboardingMode(user) : 'new'
  const missing = user ? missingSteps(user) : []
  const next = safeNext(searchParams.get('next'))
  const [prefilled, setPrefilled] = useState(false)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [amountToBet, setAmountToBet] = useState('')
  const [customAmount, setCustomAmount] = useState(false)
  const [timeToSpend, setTimeToSpend] = useState('3 hours')
  const [oddsAlerts, setOddsAlerts] = useState(true)
  const [alerts, setAlerts] = useState(true)
  const [sportsAlerts, setSportsAlerts] = useState(true)
  const [weeklyDigest, setWeeklyDigest] = useState(true)
  const [promotions, setPromotions] = useState(true)
  const [existingAccounts, setExistingAccounts] = useState<string[]>([])
  const [phoneCountry, setPhoneCountry] = useState<CountryCode>(DEFAULT_PHONE_COUNTRY)
  const [phoneInput, setPhoneInput] = useState('')
  const [phoneTouched, setPhoneTouched] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showSuccess, setShowSuccess] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [stepComplete, setStepComplete] = useState(false)
  const [displayAmount, setDisplayAmount] = useState(0)
  const [bellShake, setBellShake] = useState(false)
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | null>(null)
  const animFrameRef = useRef<number>(0)

  // Signal page ready on mount
  useEffect(() => {
    pageReady()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps


  // Geolocation on mount
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCoordinates({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        },
        () => {
          // Denied or unavailable — fallback to Intl timezone only
        }
      )
    }
  }, [])

  // Full flow for a user who onboarded before: start from the answers they gave then.
  useEffect(() => {
    if (loading || prefilled) return
    if (user && mode === 'full') {
      const p = prefillFromUser(user, { budgetPresets: BUDGET_PRESETS.map((b) => b.value), timeOptions: TIME_STEPS })
      setAmountToBet(p.amountToBet)
      setCustomAmount(p.customAmount)
      setExistingAccounts(p.existingAccounts)
      setTimeToSpend(p.timeToSpend)
      setOddsAlerts(p.oddsAlerts)
      setAlerts(p.alerts)
      setSportsAlerts(p.sportsAlerts)
      setWeeklyDigest(p.weeklyDigest)
      setPromotions(p.promotions)
      setPhoneCountry(p.phoneCountry)
      setPhoneInput(p.phoneInput)
    }
    setPrefilled(true)
  }, [loading, prefilled, user, mode])

  // Animated counter for budget display
  useEffect(() => {
    const target = parseFloat(amountToBet) || 0
    const start = displayAmount
    const diff = target - start
    if (diff === 0) return

    const duration = 400
    const startTime = performance.now()

    const animate = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(elapsed / duration, 1)
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplayAmount(Math.round(start + diff * eased))
      if (progress < 1) {
        animFrameRef.current = requestAnimationFrame(animate)
      }
    }

    animFrameRef.current = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(animFrameRef.current)
  }, [amountToBet])

  const timeIndex = TIME_STEPS.findIndex((t) => t.value === timeToSpend)
  // Required by the API; checked here with the same rules, sent as E.164.
  const phoneE164 = toE164(phoneInput, phoneCountry)
  const showPhoneError = phoneTouched && phoneInput.trim() !== '' && !phoneE164

  // The step comes from the URL (?step=<id>), corrected when it can't be shown yet
  // (an earlier required answer is missing) or, in single mode, to the one missing step.
  const requestedStep = searchParams.get('step')
  const stepId = resolveStep(requestedStep, mode === 'done' ? 'new' : mode, missing, {
    budget: isValidBudget(amountToBet),
    phone: phoneE164 !== null,
  })
  const step = ONBOARDING_STEPS.indexOf(stepId) + 1
  const ready = !loading && prefilled

  /** This page's URL for `id`, keeping the other params (next, gtm_signup). */
  const urlFor = useCallback(
    (id: OnboardingStep) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('step', id)
      return `/onboarding?${params.toString()}`
    },
    [searchParams]
  )

  // Keep the URL on the step actually shown (a missing, unknown or too-early ?step=).
  useEffect(() => {
    if (ready && mode !== 'done' && requestedStep !== stepId) router.replace(urlFor(stepId), { scroll: false })
  }, [ready, mode, requestedStep, stepId, router, urlFor])

  const goNext = useCallback(() => {
    if (stepId === 'budget') {
      if (!isValidBudget(amountToBet)) {
        setErrors(['Ingresa un monto válido (máximo $1,000,000)'])
        return
      }
    }
    if (stepId === 'phone' && !phoneE164) {
      setPhoneTouched(true)
      setErrors([phoneInput.trim() ? 'Ingresa un número de teléfono válido' : 'Ingresa tu número de teléfono'])
      return
    }
    setErrors([])
    // Celebration burst before transition
    setStepComplete(true)
    setTimeout(() => {
      setStepComplete(false)
      setDirection('forward')
      router.push(urlFor(ONBOARDING_STEPS[Math.min(step, ONBOARDING_STEPS.length - 1)]), { scroll: false })
    }, 400)
  }, [stepId, step, amountToBet, phoneE164, phoneInput, router, urlFor])

  const goBack = useCallback(() => {
    setDirection('back')
    setErrors([])
    router.push(urlFor(ONBOARDING_STEPS[Math.max(step - 2, 0)]), { scroll: false })
  }, [step, router, urlFor])

  if (loading || !prefilled) return null

  if (mode === 'done' && !showSuccess) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#050505]">
        <div className="text-center">
          <div className="text-6xl font-black text-white mb-4">LISTO</div>
          <p className="text-[#52525B] mb-8">Ya completaste el setup.</p>
          <Button onClick={() => router.push('/dashboard')}>
            Ir al Dashboard
          </Button>
        </div>
      </div>
    )
  }

  const handleBudgetPreset = (value: number) => {
    setAmountToBet(value.toString())
    setCustomAmount(false)
  }

  const handleSubmit = async () => {
    setErrors([])
    setIsSubmitting(true)

    const amount = parseFloat(amountToBet)
    if (mode !== 'single' && !isValidBudget(amountToBet)) {
      setErrors(['Ingresa un monto válido (máximo $1,000,000)'])
      setIsSubmitting(false)
      return
    }

    if ((mode !== 'single' || stepId === 'phone') && !phoneE164) {
      setPhoneTouched(true)
      setErrors([phoneInput.trim() ? 'Ingresa un número de teléfono válido' : 'Ingresa tu número de teléfono'])
      setIsSubmitting(false)
      return
    }

    try {
      const token = await getToken()
      if (!token) {
        setErrors(['Sesión expirada. Vuelve a iniciar sesión.'])
        setIsSubmitting(false)
        return
      }

      const timeToSpendMinutes = TIME_STEPS.find((t) => t.value === timeToSpend)?.minutes || 180

      const emailPreferences = { sportsAlerts, weeklyDigest, promotions }
      // New users finish onboarding (POST). Users who onboarded before save only what
      // they answer here through the profile update (PATCH /me), which keeps the rest.
      let request: { method: 'POST' | 'PATCH'; url: string; body: Record<string, unknown> }
      if (mode === 'new') {
        request = {
          method: 'POST',
          url: '/api/user/onboarding',
          body: {
            amountToBet: amount,
            timeToSpendMinutes,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            coordinates,
            oddsAlerts,
            alerts,
            existingAccounts,
            phoneNumber: phoneE164,
            phoneCountry,
            emailPreferences,
          },
        }
      } else if (mode === 'single') {
        const fields: Partial<Record<OnboardingStep, Record<string, unknown>>> = {
          time: { timeToSpendMinutes },
          phone: { phoneNumber: phoneE164, phoneCountry },
          alerts: { oddsAlerts, alerts, emailPreferences },
        }
        request = { method: 'PATCH', url: '/api/user/me', body: fields[stepId] ?? {} }
      } else {
        request = {
          method: 'PATCH',
          url: '/api/user/me',
          body: { amountToBet: amount, timeToSpendMinutes, oddsAlerts, alerts, existingAccounts, phoneNumber: phoneE164, phoneCountry, emailPreferences },
        }
      }

      const response = await fetch(request.url, {
        method: request.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request.body),
      })

      const data = await response.json()

      if (data.success) {
        setShowSuccess(true)
        setTimeout(async () => {
          await refetch()
          router.replace(next ?? '/dashboard')
        }, mode === 'single' ? 1000 : 2000)
      } else {
        setErrors((data.details || [data.error || 'Error al completar']).map(phoneErrorToSpanish))
      }
    } catch (err) {
      console.error('Onboarding error:', err)
      setErrors(['Error de conexión'])
    } finally {
      setIsSubmitting(false)
    }
  }

  const currentStep = STEPS[step - 1]

  return (
    <div className="min-h-screen bg-[#050505] relative overflow-hidden">
      <Suspense fallback={null}>
        <GtmSignupEvent />
      </Suspense>
      {/* Animated gradient mesh */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          className="absolute top-[-20%] left-[-15%] w-[55%] h-[55%] rounded-full blur-[140px] animate-drift-1 transition-colors duration-1000"
          style={{ backgroundColor: `${currentStep.accent}15` }}
        />
        <div
          className="absolute bottom-[-15%] right-[-10%] w-[45%] h-[45%] rounded-full blur-[140px] animate-drift-2 transition-colors duration-1000"
          style={{ backgroundColor: `${STEPS[step === STEPS.length ? 0 : step].accent}10` }}
        />
      </div>

      {/* Grain texture */}
      <div
        className="absolute inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
          backgroundSize: '128px 128px',
        }}
      />

      {/* Floating sport icons */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
        <span className="absolute text-3xl opacity-[0.06] animate-float-1" style={{ top: '10%', left: '5%' }}>⚽</span>
        <span className="absolute text-2xl opacity-[0.05] animate-float-2" style={{ top: '20%', right: '8%', animationDelay: '1s' }}>🏀</span>
        <span className="absolute text-2xl opacity-[0.04] animate-float-3" style={{ bottom: '15%', left: '8%', animationDelay: '2s' }}>🎾</span>
        <span className="absolute text-2xl opacity-[0.04] animate-float-1" style={{ bottom: '25%', right: '5%', animationDelay: '3s' }}>🏈</span>
      </div>

      {/* Step completion burst */}
      {stepComplete && (
        <div className="fixed inset-0 z-40 flex items-center justify-center pointer-events-none">
          <div className="relative">
            <span className="absolute animate-confetti-1" style={{ animationDuration: '0.5s' }}><Check className="w-8 h-8 text-green-400" /></span>
            <span className="absolute animate-confetti-2" style={{ animationDuration: '0.5s' }}><Sparkles className="w-6 h-6 text-yellow-400" /></span>
            <span className="absolute animate-confetti-3" style={{ animationDuration: '0.5s' }}><Zap className="w-6 h-6 text-yellow-500" /></span>
          </div>
        </div>
      )}

      {/* Success Overlay */}
      {showSuccess && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050505]/95 backdrop-blur-md">
          <div className="text-center relative">
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <span className="absolute animate-confetti-1" style={{ animationDelay: '0.1s' }}><PartyPopper className="w-6 h-6 text-yellow-500" /></span>
              <span className="absolute text-xl animate-confetti-2" style={{ animationDelay: '0.2s' }}>⚽</span>
              <span className="absolute animate-confetti-3" style={{ animationDelay: '0.15s' }}><Flame className="w-6 h-6 text-orange-500" /></span>
              <span className="absolute text-xl animate-confetti-4" style={{ animationDelay: '0.25s' }}>🏀</span>
              <span className="absolute animate-confetti-5" style={{ animationDelay: '0.1s' }}><Sparkles className="w-6 h-6 text-yellow-400" /></span>
              <span className="absolute text-xl animate-confetti-6" style={{ animationDelay: '0.3s' }}>🎾</span>
            </div>
            <div className="animate-scale-bounce">
              <div
                className="text-8xl sm:text-9xl font-black text-transparent bg-clip-text font-display mb-4"
                style={{ backgroundImage: 'linear-gradient(90deg, #FF6B35, #CF3E81)' }}
              >
                LISTO
              </div>
              <p className="text-[#A1A1AA] text-lg tracking-wide">Entrando a La Neta...</p>
            </div>
          </div>
        </div>
      )}

      <div className="relative z-10 flex min-h-screen items-center justify-center px-4 py-8">
        <div className="w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-8">
            <h1 className="text-5xl sm:text-6xl font-black tracking-tight leading-[0.9] mb-3 font-display">
              <span className="text-white">LA </span>
              <span
                className="text-transparent bg-clip-text"
                style={{ backgroundImage: 'linear-gradient(90deg, #FF6B35, #CF3E81)' }}
              >
                NETA
              </span>
            </h1>
            <p className="text-[#71717A] text-sm">Configura tu perfil en 30 segundos</p>
          </div>

          {/* XP-style Level Bar (not in single mode: only one step to fill) */}
          {mode !== 'single' && (
          <div className="mb-8">
            <div className="flex items-center justify-between mb-3">
              {STEPS.map((s) => (
                <button
                  key={s.number}
                  onClick={() => {
                    if (s.number < step) {
                      setDirection('back')
                      setErrors([])
                      router.push(urlFor(s.id), { scroll: false })
                    }
                  }}
                  className={cn(
                    'flex items-center gap-1.5 transition-all duration-300',
                    s.number <= step ? 'opacity-100' : 'opacity-30',
                    s.number < step && 'cursor-pointer hover:opacity-80',
                    s.number === step && 'scale-110'
                  )}
                >
                  <span
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-500',
                      s.number < step
                        ? 'bg-[#2DD4A0] text-white shadow-[0_0_12px_rgba(45,212,160,0.5)]'
                        : s.number === step
                          ? 'text-white shadow-[0_0_16px_rgba(255,107,53,0.4)]'
                          : 'bg-white/[0.06] text-[#52525B]'
                    )}
                    style={s.number === step ? { background: `linear-gradient(135deg, ${s.accent}, ${s.accent}CC)` } : undefined}
                  >
                    {s.number < step ? <Check className="w-4 h-4" /> : <s.icon className="w-4 h-4" style={{ color: s.iconColor }} />}
                  </span>
                  <span
                    className={cn(
                      // Only the current step's name: with 5 steps, every name doesn't fit the card.
                      'text-xs font-bold uppercase tracking-wider transition-colors duration-300',
                      s.number === step ? 'hidden xs:inline text-white' : 'hidden'
                    )}
                  >
                    {s.title}
                  </span>
                </button>
              ))}
            </div>

            {/* Animated XP bar */}
            <div className="relative h-2 bg-white/[0.06] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700 ease-out relative"
                style={{
                  width: `${((step - 1) / (STEPS.length - 1)) * 100}%`,
                  background: `linear-gradient(90deg, #FF6B35, ${currentStep.accent})`,
                  boxShadow: `0 0 16px ${currentStep.accent}60`,
                }}
              >
                {/* Shimmer overlay on the bar */}
                <div
                  className="absolute inset-0 rounded-full"
                  style={{
                    background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent)',
                    animation: 'shimmer 1.5s infinite',
                  }}
                />
              </div>
            </div>
            <div className="flex justify-between mt-1.5">
              <span className="text-[10px] text-[#52525B] font-mono">NIVEL {step}/{STEPS.length}</span>
              <span className="text-[10px] font-mono transition-colors duration-300" style={{ color: currentStep.accent }}>
                {Math.round(((step - 1) / STEPS.length) * 100)}% completado
              </span>
            </div>
          </div>
          )}

          {/* Step content card */}
          <div className="bg-white/[0.03] backdrop-blur-xl border border-white/[0.08] rounded-2xl p-6 sm:p-8 shadow-[0_8px_40px_rgba(0,0,0,0.3)]">
            {/* Step 1: Budget */}
            {stepId === 'budget' && (
              <div
                key="step1"
                className={cn(direction === 'forward' ? 'animate-step-in-right' : 'animate-step-in-left')}
              >
                <div className="text-center mb-6">
                  <span className="mb-2 block"><Coins className="w-10 h-10 mx-auto text-yellow-500" /></span>
                  <h2 className="text-xl font-bold text-white mb-1 font-display">¿Cuánto apuestas al mes?</h2>
                  <p className="text-sm text-[#71717A]">Esto nos ayuda a personalizar tu experiencia</p>
                </div>

                {/* Animated amount display */}
                {amountToBet && !customAmount && (
                  <div className="text-center mb-5">
                    <div
                      className="text-5xl font-black font-mono text-transparent bg-clip-text inline-block transition-all duration-300"
                      style={{ backgroundImage: `linear-gradient(90deg, ${currentStep.accent}, #CF3E81)` }}
                    >
                      ${displayAmount.toLocaleString()}
                    </div>
                    <p className="text-[#52525B] text-xs mt-1">MXN / mes</p>
                  </div>
                )}

                {/* Budget chips */}
                <div className="grid grid-cols-2 gap-2.5 mb-3">
                  {BUDGET_PRESETS.map((preset) => {
                    const isSelected = amountToBet === preset.value.toString() && !customAmount
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => handleBudgetPreset(preset.value)}
                        className={cn(
                          'relative py-4 px-3 rounded-xl font-bold text-sm transition-all duration-200',
                          'border focus:outline-none active:scale-[0.93]',
                          isSelected
                            ? 'bg-[#FF6B35]/15 text-white border-[#FF6B35]/50 shadow-[0_0_24px_rgba(255,107,53,0.25)]'
                            : 'bg-white/[0.04] text-white border-white/[0.08] hover:border-white/20 hover:bg-white/[0.08]'
                        )}
                        style={isSelected ? { transform: 'scale(1.03)' } : undefined}
                      >
                        <span className="block mb-1"><preset.icon className="w-5 h-5 mx-auto" style={{ color: preset.iconColor }} /></span>
                        <span className="text-lg font-black">{preset.label}</span>
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCustomAmount(true)
                    setAmountToBet('')
                    setDisplayAmount(0)
                  }}
                  className={cn(
                    'w-full py-3 rounded-xl text-sm transition-all duration-200 border active:scale-[0.97]',
                    customAmount
                      ? 'bg-white/[0.08] text-white border-white/20'
                      : 'bg-transparent text-[#71717A] border-white/[0.06] hover:border-white/[0.12] hover:text-white'
                  )}
                >
                  Otro monto
                </button>

                {customAmount && (
                  <div className="mt-3 relative animate-slide-up">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#52525B] font-bold text-lg">$</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={amountToBet}
                      onChange={(e) => setAmountToBet(e.target.value)}
                      placeholder="0"
                      className="w-full pl-10 pr-4 py-4 bg-white/[0.04] border border-white/[0.1] rounded-xl text-white text-2xl font-bold placeholder-white/15 focus:outline-none focus:ring-2 focus:ring-[#FF6B35]/30 focus:border-[#FF6B35]/50 transition-all"
                      autoFocus
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[#52525B] text-xs font-semibold uppercase tracking-wider">
                      MXN
                    </span>
                  </div>
                )}

                {errors.length > 0 && (
                  <div className="mt-4 p-3 bg-[#EF4444]/10 border border-[#EF4444]/20 rounded-xl">
                    {errors.map((error, index) => (
                      <p key={index} className="text-sm text-[#EF4444] font-medium">
                        {error}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Existing Accounts */}
            {stepId === 'accounts' && (
              <div
                key="step2"
                className={cn(direction === 'forward' ? 'animate-step-in-right' : 'animate-step-in-left')}
              >
                <div className="text-center mb-6">
                  <span className="mb-2 block"><Building2 className="w-10 h-10 mx-auto text-indigo-400" /></span>
                  <h2 className="text-xl font-bold text-white mb-1 font-display">¿Dónde tienes cuenta?</h2>
                  <p className="text-sm text-[#71717A]">Selecciona las casas de apuestas donde ya tienes cuenta</p>
                </div>

                <div className="mb-3">
                  <BrandSelector
                    value={existingAccounts}
                    onChange={setExistingAccounts}
                  />
                </div>

                <p className="text-center text-xs text-[#52525B] mt-4">
                  {existingAccounts.length === 0
                    ? 'Si no tienes cuenta, sáltate este paso'
                    : `${existingAccounts.length} seleccionada${existingAccounts.length > 1 ? 's' : ''}`}
                </p>
              </div>
            )}

            {/* Step 3: Time - Slider */}
            {stepId === 'time' && (
              <div
                key="step3"
                className={cn(direction === 'forward' ? 'animate-step-in-right' : 'animate-step-in-left')}
              >
                <div className="text-center mb-6">
                  <span className="mb-2 block"><Timer className="w-10 h-10 mx-auto text-pink-500" /></span>
                  <h2 className="text-xl font-bold text-white mb-1 font-display">¿Cuánto tiempo a la semana?</h2>
                  <p className="text-sm text-[#71717A]">Para calibrar la frecuencia de alertas</p>
                </div>

                {/* Current selection display */}
                <div className="text-center mb-8">
                  <span className="block mb-2">{(() => { const Icon = TIME_STEPS[timeIndex].icon; return <Icon className="w-12 h-12 mx-auto" style={{ color: TIME_STEPS[timeIndex].iconColor }} />; })()}</span>
                  <div
                    className="text-4xl font-black font-display text-transparent bg-clip-text inline-block"
                    style={{ backgroundImage: `linear-gradient(90deg, ${currentStep.accent}, #FF6B35)` }}
                  >
                    {TIME_STEPS[timeIndex].label}
                  </div>
                  <p className="text-[#A1A1AA] text-sm mt-1 font-medium">{TIME_STEPS[timeIndex].tag}</p>
                </div>

                {/* Custom slider */}
                <div className="px-2 mb-6">
                  <div className="relative">
                    {/* Track background */}
                    <div className="h-2 bg-white/[0.06] rounded-full">
                      {/* Filled track */}
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${(timeIndex / (TIME_STEPS.length - 1)) * 100}%`,
                          background: `linear-gradient(90deg, #CF3E81, #FF6B35)`,
                          boxShadow: `0 0 12px #CF3E8160`,
                        }}
                      />
                    </div>
                    {/* Range input (invisible, on top for interaction) */}
                    <input
                      type="range"
                      min={0}
                      max={TIME_STEPS.length - 1}
                      step={1}
                      value={timeIndex}
                      onChange={(e) => setTimeToSpend(TIME_STEPS[parseInt(e.target.value)].value)}
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                      style={{ height: '2rem', top: '-0.75rem' }}
                    />
                    {/* Custom thumb */}
                    <div
                      className="absolute top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white border-2 border-[#CF3E81] shadow-[0_0_16px_rgba(207,62,129,0.5)] transition-all duration-300 pointer-events-none"
                      style={{ left: `calc(${(timeIndex / (TIME_STEPS.length - 1)) * 100}% - 12px)` }}
                    />
                  </div>

                  {/* Snap point labels */}
                  <div className="flex justify-between mt-4">
                    {TIME_STEPS.map((t, i) => (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() => setTimeToSpend(t.value)}
                        className={cn(
                          'text-xs font-bold transition-all duration-300 active:scale-[0.9]',
                          i === timeIndex ? 'text-white scale-110' : 'text-[#52525B] hover:text-[#71717A]'
                        )}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Step 4: Phone number (required) */}
            {stepId === 'phone' && (
              <div
                key="step-phone"
                className={cn(direction === 'forward' ? 'animate-step-in-right' : 'animate-step-in-left')}
              >
                <div className="text-center mb-6">
                  <span className="mb-2 block"><Phone className="w-10 h-10 mx-auto text-sky-400" /></span>
                  <h2 className="text-xl font-bold text-white mb-1 font-display">
                    {mode === 'single' ? 'Completa tu perfil' : 'Tu número de teléfono'}
                  </h2>
                  <p className="text-sm text-[#71717A]">
                    {mode === 'single' ? 'Solo falta tu número de teléfono para continuar' : 'Lo necesitamos para tu cuenta'}
                  </p>
                </div>

                {/* Phone number (required) */}
                <div className="mb-5">
                  <label htmlFor="onboarding-phone" className="flex items-center gap-2 text-sm font-semibold text-white mb-2">
                    <Phone className="w-4 h-4 text-emerald-400" />
                    <span>Tu número de teléfono</span>
                  </label>
                  <div
                    className={cn(
                      'flex rounded-xl border bg-white/[0.04] transition-colors focus-within:border-[#2DD4A0]/60',
                      showPhoneError ? 'border-[#EF4444]/60' : 'border-white/[0.08]'
                    )}
                  >
                    <CountryPhonePicker value={phoneCountry} onChange={setPhoneCountry} />
                    <input
                      id="onboarding-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="55 1234 5678"
                      value={phoneInput}
                      onChange={(e) => {
                        const next = e.target.value
                        setPhoneInput(next)
                        // A number typed with "+" picks its own country, when the picker has it.
                        const typed = countryOfTypedNumber(next)
                        if (typed && typed !== phoneCountry && PHONE_COUNTRIES.some((c) => c.code === typed)) setPhoneCountry(typed)
                      }}
                      onBlur={() => setPhoneTouched(true)}
                      aria-invalid={showPhoneError}
                      aria-describedby="onboarding-phone-hint"
                      className="flex-1 min-w-0 bg-transparent text-white text-sm px-3 py-3 rounded-r-xl outline-none placeholder:text-[#52525B]"
                    />
                  </div>
                  <p
                    id="onboarding-phone-hint"
                    className={cn('text-xs mt-1.5', showPhoneError ? 'text-[#EF4444]' : 'text-[#71717A]')}
                  >
                    <span>
                      {showPhoneError
                        ? 'Ingresa un número de teléfono válido'
                        : 'Lo usamos para tu cuenta. Puedes escribirlo con o sin código de país.'}
                    </span>
                  </p>
                </div>

                {errors.length > 0 && (
                  <div className="mt-4 p-3 bg-[#EF4444]/10 border border-[#EF4444]/20 rounded-xl">
                    {errors.map((error, index) => (
                      <p key={index} className="text-sm text-[#EF4444] font-medium">
                        {error}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Step 5: Alerts */}
            {stepId === 'alerts' && (
              <div
                key="step-alerts"
                className={cn(direction === 'forward' ? 'animate-step-in-right' : 'animate-step-in-left')}
              >
                <div className="text-center mb-6">
                  <span
                    className={cn('mb-2 block transition-transform', bellShake && 'animate-[wiggle_0.4s_ease-in-out]')}
                  >
                    <Bell className="w-10 h-10 mx-auto text-emerald-400" />
                  </span>
                  <h2 className="text-xl font-bold text-white mb-1 font-display">¿Activar alertas?</h2>
                  <p className="text-sm text-[#71717A]">Te avisamos cuando encuentres la mejor cuota</p>
                </div>

                {/* Big animated toggle */}
                <button
                  type="button"
                  onClick={() => {
                    const next = !oddsAlerts
                    setOddsAlerts(next)
                    if (next) {
                      setBellShake(true)
                      setTimeout(() => setBellShake(false), 500)
                    }
                  }}
                  className={cn(
                    'w-full p-6 rounded-xl border transition-all duration-300 text-left active:scale-[0.98]',
                    oddsAlerts
                      ? 'bg-[#2DD4A0]/[0.08] border-[#2DD4A0]/30 shadow-[0_0_30px_rgba(45,212,160,0.15)]'
                      : 'bg-white/[0.03] border-white/[0.08]'
                  )}
                >
                  <div className="flex items-center justify-between mb-4">
                    <span>{oddsAlerts ? <CheckCircle className="w-6 h-6 text-emerald-400" /> : <BellOff className="w-6 h-6 text-zinc-500" />}</span>
                    <div
                      className={cn(
                        'relative w-14 h-8 rounded-full transition-all duration-300',
                        oddsAlerts ? 'bg-[#2DD4A0] shadow-[0_0_20px_rgba(45,212,160,0.4)]' : 'bg-white/10'
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-1 left-1 w-6 h-6 rounded-full bg-white transition-transform duration-300 shadow-lg',
                          oddsAlerts && 'translate-x-6'
                        )}
                      />
                    </div>
                  </div>
                  <div className="text-lg font-bold text-white mb-1">
                    {oddsAlerts ? 'Alertas de cuotas activadas' : 'Alertas de cuotas desactivadas'}
                  </div>
                  <p className={cn('text-sm transition-colors', oddsAlerts ? 'text-[#2DD4A0]/70' : 'text-[#52525B]')}>
                    {oddsAlerts
                      ? 'Recibirás notificaciones de las mejores cuotas en tiempo real'
                      : 'No recibirás alertas de cuotas. Puedes activarlas después.'}
                  </p>
                </button>

                {/* Email preferences (always shown; sports needs email alerts on) */}
                <div className="mt-4 space-y-1">
                    {[
                      { key: 'alerts', label: 'Alertas por correo', desc: 'Correos de juegos calientes y novedades de La Neta', value: alerts, setter: setAlerts, disabled: false, delay: '0ms' },
                      { key: 'sportsAlerts', label: 'Alertas deportivas', desc: isSportsAlertsDisabled(alerts) ? SPORTS_ALERTS_NEEDS_EMAIL_HINT : 'Actualizaciones de tus deportes favoritos', value: sportsAlerts, setter: setSportsAlerts, disabled: isSportsAlertsDisabled(alerts), delay: '60ms' },
                      { key: 'weeklyDigest', label: 'Resumen semanal', desc: 'Email con las mejores oportunidades', value: weeklyDigest, setter: setWeeklyDigest, disabled: false, delay: '120ms' },
                      { key: 'promotions', label: 'Promociones', desc: 'Ofertas exclusivas y bonos', value: promotions, setter: setPromotions, disabled: false, delay: '180ms' },
                    ].map((pref) => (
                      <button
                        key={pref.key}
                        type="button"
                        role="switch"
                        aria-checked={pref.value}
                        disabled={pref.disabled}
                        aria-disabled={pref.disabled}
                        onClick={() => pref.setter(!pref.value)}
                        className={cn(
                          'w-full flex items-center justify-between py-3 px-1 text-left animate-slide-up active:scale-[0.98]',
                          pref.disabled && 'opacity-50 cursor-not-allowed active:scale-100'
                        )}
                        style={{ animationDelay: pref.delay }}
                      >
                        <div className="flex-1">
                          <div className="text-sm font-medium text-white">{pref.label}</div>
                          <div className="text-xs text-[#71717A]">{pref.desc}</div>
                        </div>
                        <div
                          className={cn(
                            'relative w-11 h-6 rounded-full transition-all duration-200 flex-shrink-0 ml-3',
                            pref.value ? 'bg-[#2DD4A0]' : 'bg-white/10'
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform duration-200 shadow',
                              pref.value && 'translate-x-5'
                            )}
                          />
                        </div>
                      </button>
                    ))}
                </div>

                {errors.length > 0 && (
                  <div className="mt-4 p-3 bg-[#EF4444]/10 border border-[#EF4444]/20 rounded-xl">
                    {errors.map((error, index) => (
                      <p key={index} className="text-sm text-[#EF4444] font-medium">
                        {error}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Navigation buttons */}
          <div className="flex gap-3 mt-6">
            {step > 1 && mode !== 'single' && (
              <button
                type="button"
                onClick={goBack}
                className="px-6 py-3.5 rounded-xl text-sm font-semibold text-[#A1A1AA] bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] hover:text-white transition-all duration-200 active:scale-[0.95]"
              >
                Atrás
              </button>
            )}

            {step < STEPS.length && mode !== 'single' ? (
              <button
                type="button"
                onClick={goNext}
                disabled={stepComplete}
                className="flex-1 py-3.5 rounded-xl text-sm font-bold text-white transition-all duration-300 active:scale-[0.95] relative overflow-hidden"
                style={{
                  background: `linear-gradient(90deg, ${currentStep.accent}, ${STEPS[step].accent})`,
                  boxShadow: `0 0 30px ${currentStep.accent}40`,
                }}
              >
                {/* Pulsing glow */}
                <span
                  className="absolute inset-0 rounded-xl animate-pulse"
                  style={{ boxShadow: `inset 0 0 20px rgba(255,255,255,0.1)` }}
                />
                <span className="relative">{currentStep.cta} →</span>
              </button>
            ) : (
              <Button
                type="button"
                onClick={handleSubmit}
                isLoading={isSubmitting}
                disabled={(mode !== 'single' || stepId === 'phone') && !phoneE164}
                className="flex-1 !py-3.5 !text-sm !font-bold !tracking-wide !rounded-xl !shadow-[0_0_25px_rgba(45,212,160,0.3)] active:!scale-[0.95]"
                style={{
                  background: 'linear-gradient(90deg, #2DD4A0, #22B88A)',
                }}
              >
                {mode === 'single' ? 'GUARDAR' : currentStep.cta}
              </Button>
            )}
          </div>

          {/* Footer */}
          <p className="text-center text-[11px] text-[#3F3F46] mt-6">
            Puedes cambiar todo esto cuando quieras en ajustes
          </p>
        </div>
      </div>

      {/* Inline keyframes for wiggle */}
      <style jsx>{`
        @keyframes wiggle {
          0%, 100% { transform: rotate(0deg); }
          20% { transform: rotate(-15deg); }
          40% { transform: rotate(12deg); }
          60% { transform: rotate(-8deg); }
          80% { transform: rotate(5deg); }
        }
      `}</style>
    </div>
  )
}

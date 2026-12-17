'use client'

export const dynamic = 'force-dynamic'

import { EMAIL_ALERTS_DESCRIPTION, ODDS_ALERTS_DESCRIPTION, SPORTS_ALERTS_NEEDS_EMAIL_HINT, isSportsAlertsDisabled } from '@/lib/alert-preferences'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { useUser } from '@/contexts/UserContext'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Header } from '@/components/organisms/Header'
import { BottomNav } from '@/components/organisms/BottomNav'
import { cn } from '@/lib/utils'
import {
  ArrowLeft,
  User,
  Bell,
  Mail,
  ChevronRight,
  Eye,
  Trash2,
  ExternalLink,
  Gift,
  Star,
  Lock,
  Pencil,
  Check,
  X,
  Building2,
  Coins,
  Timer,
  Target,
  Flame,
  Diamond,
  Rocket,
  Coffee,
  Zap,
  Trophy,
} from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { useWatchlist } from '@/contexts/WatchlistContext'
import { BrandSelector } from '@/components/molecules/BrandSelector'
import { BETTING_BRANDS, brandById } from '@/lib/bettingBrands'

const BUDGET_PRESETS = [
  { value: 500, label: '$500', icon: Target, iconColor: '#3B82F6' },
  { value: 1000, label: '$1K', icon: Flame, iconColor: '#F97316' },
  { value: 2500, label: '$2.5K', icon: Diamond, iconColor: '#A855F7' },
  { value: 5000, label: '$5K+', icon: Rocket, iconColor: '#EF4444' },
]

const TIME_STEPS = [
  { minutes: 60, label: '1H', tag: 'Casual', icon: Coffee, iconColor: '#92400E' },
  { minutes: 180, label: '3H', tag: 'Regular', icon: Zap, iconColor: '#FACC15' },
  { minutes: 360, label: '6H', tag: 'Dedicado', icon: Flame, iconColor: '#F97316' },
  { minutes: 720, label: '12H+', tag: 'Pro', icon: Trophy, iconColor: '#F59E0B' },
]

export default function ProfilePage() {
  const router = useRouter()
  const { getToken } = useAuth()
  const { user, refetch } = useUser()
  const { navigateTo, pageReady } = useNavigationLoader()
  const { items: watchlistItems, finished: watchlistFinished, loading: watchlistLoading, removeWatch, refetch: refetchWatchlist } = useWatchlist()

  // Tab state
  const [activeTab, setActiveTab] = useState<'profile' | 'watchlist'>('profile')

  // Form states
  const [alerts, setAlerts] = useState(false)
  const [oddsAlerts, setOddsAlerts] = useState(false)
  const [sportsAlerts, setSportsAlerts] = useState(false)
  const [weeklyDigest, setWeeklyDigest] = useState(false)
  const [promotions, setPromotions] = useState(false)

  // Editable profile-data states
  const [editingIdentity, setEditingIdentity] = useState(false)
  const [firstNameDraft, setFirstNameDraft] = useState('')
  const [lastNameDraft, setLastNameDraft] = useState('')
  const [languageDraft, setLanguageDraft] = useState<'spanish' | 'english'>('spanish')
  const [savingIdentity, setSavingIdentity] = useState(false)

  const [editingBudget, setEditingBudget] = useState(false)
  const [budgetDraft, setBudgetDraft] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)

  const [editingTime, setEditingTime] = useState(false)
  const [timeDraft, setTimeDraft] = useState<number>(180)
  const [savingTime, setSavingTime] = useState(false)

  const [editingProviders, setEditingProviders] = useState(false)
  const [providersDraft, setProvidersDraft] = useState<string[]>([])
  const [savingProviders, setSavingProviders] = useState(false)

  // Contact form states
  const [contactSubject, setContactSubject] = useState('')
  const [contactMessage, setContactMessage] = useState('')

  // UI states
  const [isSendingContact, setIsSendingContact] = useState(false)

  // Rewards disabled — state + fetch commented out
  // const [rewardsProgress, setRewardsProgress] = useState<{
  //   totalPoints: number
  //   stations: Array<{ id: string; name: string; pointsRequired: number; unlocked: boolean; status: string; prizeName: string }>
  //   nextStation: { name: string; pointsRequired: number; pointsRemaining: number } | null
  // } | null>(null)
  //
  // useEffect(() => {
  //   if (!user) return
  //   let cancelled = false
  //   ;(async () => {
  //     try {
  //       const token = await getToken()
  //       if (!token || cancelled) return
  //       const res = await fetch('/api/rewards/progress', {
  //         headers: { Authorization: `Bearer ${token}` },
  //       })
  //       const data = await res.json()
  //       if (!cancelled && data.success) setRewardsProgress(data.data)
  //     } catch {}
  //   })()
  //   return () => { cancelled = true }
  // }, [user, getToken])

  // Initialize form values from user data
  useEffect(() => {
    if (user) {
      setAlerts(user.alerts ?? false)
      setOddsAlerts(user.oddsAlerts ?? false)
      setSportsAlerts(user.emailPreferences?.sportsAlerts ?? false)
      setWeeklyDigest(user.emailPreferences?.weeklyDigest ?? false)
      setPromotions(user.emailPreferences?.promotions ?? false)
      setFirstNameDraft(user.firstName ?? '')
      setLastNameDraft(user.lastName ?? '')
      setLanguageDraft((user.language as 'spanish' | 'english') ?? 'spanish')
      setBudgetDraft(String(user.amountToBet ?? 0))
      setTimeDraft(user.timeToSpendMinutes ?? 180)
      setProvidersDraft(user.existingAccounts ?? [])
      pageReady()
    }
  }, [user, pageReady])

  const savePreferences = async (updates: {
    alerts?: boolean
    oddsAlerts?: boolean
    emailPreferences?: { sportsAlerts?: boolean; weeklyDigest?: boolean; promotions?: boolean }
    firstName?: string
    lastName?: string
    language?: 'spanish' | 'english'
    amountToBet?: number
    timeToSpendMinutes?: number
    existingAccounts?: string[]
    timeZone?: string
  }) => {
    try {
      const token = await getToken()
      if (!token) {
        toast.error('Sesion expirada. Vuelve a iniciar sesion.')
        return false
      }

      const response = await fetch('/api/user/me', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(updates),
      })

      const data = await response.json()

      if (data.success) {
        toast.success('Guardado')
        await refetch()
        return true
      } else {
        toast.error(data.error || 'Error al guardar')
        return false
      }
    } catch (err) {
      console.error('Save error:', err)
      toast.error('Error de conexion')
      return false
    }
  }

  const saveIdentity = async () => {
    const first = firstNameDraft.trim()
    if (first.length < 1) {
      toast.error('El nombre no puede estar vacio')
      return
    }
    setSavingIdentity(true)
    const ok = await savePreferences({
      firstName: first,
      lastName: lastNameDraft.trim(),
      language: languageDraft,
    })
    setSavingIdentity(false)
    if (ok) setEditingIdentity(false)
  }

  const saveBudget = async () => {
    const parsed = parseFloat(budgetDraft)
    if (isNaN(parsed) || parsed < 0 || parsed > 1000000) {
      toast.error('Ingresa un monto valido (hasta $1,000,000)')
      return
    }
    setSavingBudget(true)
    const ok = await savePreferences({ amountToBet: parsed })
    setSavingBudget(false)
    if (ok) setEditingBudget(false)
  }

  const saveTime = async () => {
    if (!Number.isFinite(timeDraft) || timeDraft < 0) {
      toast.error('Selecciona un tiempo valido')
      return
    }
    setSavingTime(true)
    const ok = await savePreferences({ timeToSpendMinutes: timeDraft })
    setSavingTime(false)
    if (ok) setEditingTime(false)
  }

  const saveProviders = async () => {
    setSavingProviders(true)
    const ok = await savePreferences({ existingAccounts: providersDraft })
    setSavingProviders(false)
    if (ok) setEditingProviders(false)
  }

  const cancelIdentity = () => {
    setFirstNameDraft(user?.firstName ?? '')
    setLastNameDraft(user?.lastName ?? '')
    setLanguageDraft((user?.language as 'spanish' | 'english') ?? 'spanish')
    setEditingIdentity(false)
  }

  const cancelBudget = () => {
    setBudgetDraft(String(user?.amountToBet ?? 0))
    setEditingBudget(false)
  }

  const cancelTime = () => {
    setTimeDraft(user?.timeToSpendMinutes ?? 180)
    setEditingTime(false)
  }

  const cancelProviders = () => {
    setProvidersDraft(user?.existingAccounts ?? [])
    setEditingProviders(false)
  }

  const handleToggleEmailAlerts = async (value: boolean) => {
    setAlerts(value)
    if (!await savePreferences({ alerts: value })) setAlerts(!value)
  }

  const handleToggleOddsAlerts = async (value: boolean) => {
    setOddsAlerts(value)
    if (!await savePreferences({ oddsAlerts: value })) setOddsAlerts(!value)
  }

  const handleToggleSportsAlerts = async (value: boolean) => {
    setSportsAlerts(value)
    if (!await savePreferences({ emailPreferences: { sportsAlerts: value } })) setSportsAlerts(!value)
  }

  const handleToggleWeeklyDigest = async (value: boolean) => {
    setWeeklyDigest(value)
    if (!await savePreferences({ emailPreferences: { weeklyDigest: value } })) setWeeklyDigest(!value)
  }

  const handleTogglePromotions = async (value: boolean) => {
    setPromotions(value)
    if (!await savePreferences({ emailPreferences: { promotions: value } })) setPromotions(!value)
  }

  const handleSendContact = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSendingContact(true)

    if (!contactSubject.trim() || !contactMessage.trim()) {
      toast.error('Por favor completa todos los campos')
      setIsSendingContact(false)
      return
    }

    try {
      const token = await getToken()
      if (!token) {
        toast.error('Sesion expirada. Vuelve a iniciar sesion.')
        setIsSendingContact(false)
        return
      }

      const response = await fetch('/api/user/contact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject: contactSubject,
          message: contactMessage,
        }),
      })

      const data = await response.json()

      if (data.success) {
        toast.success('Mensaje enviado correctamente')
        setContactSubject('')
        setContactMessage('')
      } else {
        toast.error(data.error || 'Error al enviar mensaje')
      }
    } catch (err) {
      console.error('Contact error:', err)
      toast.error('Error de conexion')
    } finally {
      setIsSendingContact(false)
    }
  }

  const ToggleSwitch = ({
    checked,
    onChange,
    label,
    description,
    disabled = false
  }: {
    checked: boolean
    onChange: (value: boolean) => void
    label: string
    description?: string
    disabled?: boolean
  }) => (
    <div className={cn("flex items-center justify-between gap-3 py-3 xs:py-4", disabled && "opacity-50")}>
      <div className="flex-1 min-w-0">
        <div className="text-xs xs:text-sm font-semibold text-text-primary">
          {label}
        </div>
        {description && (
          <p className="text-[11px] xs:text-xs text-text-muted mt-0.5 leading-tight">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-disabled={disabled}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        style={{ width: 44, height: 24, minWidth: 44, minHeight: 24, borderRadius: 9999 }}
        className={cn(
          "relative shrink-0 transition-all duration-200",
          disabled && "cursor-not-allowed",
          "focus:outline-none focus:ring-2 focus:ring-accent-primary focus:ring-offset-2 focus:ring-offset-bg-primary",
          checked
            ? "bg-accent-primary"
            : "bg-bg-tertiary"
        )}
      >
        <span
          style={{ width: 20, height: 20, top: 2, left: 2, borderRadius: 9999, transform: checked ? 'translateX(20px)' : 'translateX(0)' }}
          className="absolute bg-white transition-transform duration-200 shadow-md"
        />
      </button>
    </div>
  )

  return (
    <div className="min-h-screen bg-bg-primary pb-bottom-nav">
      <Header />

      <main className="max-w-2xl mx-auto px-4 py-4 xs:py-6">
        {/* Back button */}
        <button
          onClick={() => navigateTo('/dashboard')}
          className="flex items-center gap-2 text-text-secondary hover:text-text-primary transition-colors mb-4 xs:mb-6"
        >
          <ArrowLeft className="w-5 h-5" />
          <span className="text-sm font-medium">Volver</span>
        </button>

        {/* Page Title */}
        <h1 className="text-xl xs:text-2xl md:text-3xl font-display font-bold text-text-primary mb-4">
          Perfil
        </h1>

        {/* Tabs */}
        <div className="flex gap-1 bg-bg-secondary rounded-2xl p-1 border border-border mb-6">
          <button
            onClick={() => setActiveTab('profile')}
            className={cn(
              'flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200',
              activeTab === 'profile'
                ? 'bg-bg-primary text-text-primary shadow-md border border-border/50'
                : 'text-text-tertiary hover:text-text-secondary'
            )}
          >
            <User className="w-4 h-4" />
            Perfil
          </button>
          <button
            onClick={() => { setActiveTab('watchlist'); refetchWatchlist() }}
            className={cn(
              'flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200',
              activeTab === 'watchlist'
                ? 'bg-bg-primary text-text-primary shadow-md border border-border/50'
                : 'text-text-tertiary hover:text-text-secondary'
            )}
          >
            <Eye className="w-4 h-4" />
            Mis Cuotas
            {watchlistItems.length > 0 && (
              <span className={cn(
                'min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full text-[11px] font-bold',
                activeTab === 'watchlist'
                  ? 'bg-accent-primary text-white'
                  : 'bg-accent-primary/15 text-accent-primary'
              )}>
                {watchlistItems.length}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'profile' && (
        <>
        {/* General Data Section */}
        <section className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-accent-primary/10 flex items-center justify-center">
              <User className="w-5 h-5 text-accent-primary" />
            </div>
            <h2 className="text-lg font-bold text-text-primary">Datos Generales</h2>
          </div>

          <div className="bg-bg-secondary rounded-2xl border border-border overflow-hidden">
            {/* User Identity (name + email + language) */}
            <div className="p-4 border-b border-border">
              <div className="flex items-start gap-4">
                {user?.imageUrl ? (
                  <img
                    src={user.imageUrl}
                    alt={user.firstName || 'Usuario'}
                    className="w-12 h-12 xs:w-16 xs:h-16 rounded-full object-cover border-2 border-border shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 xs:w-16 xs:h-16 rounded-full bg-bg-tertiary flex items-center justify-center shrink-0">
                    <User className="w-6 h-6 xs:w-8 xs:h-8 text-text-muted" />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  {!editingIdentity ? (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-lg font-semibold text-text-primary truncate">
                            {user?.firstName} {user?.lastName}
                          </h3>
                          <p className="text-sm text-text-secondary truncate">{user?.email}</p>
                          <p className="text-[11px] text-text-muted mt-1">
                            Idioma: <span className="font-medium text-text-secondary">{user?.language === 'english' ? 'Ingles' : 'Espanol'}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingIdentity(true)}
                          className="shrink-0 p-2 -mr-1 rounded-lg text-text-tertiary hover:text-accent-primary hover:bg-accent-primary/10 transition-colors"
                          aria-label="Editar datos"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="text-[11px] font-medium text-text-muted">Nombre</span>
                          <input
                            type="text"
                            value={firstNameDraft}
                            onChange={(e) => setFirstNameDraft(e.target.value)}
                            maxLength={50}
                            className="mt-1 w-full px-3 py-2 bg-bg-primary border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-primary"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[11px] font-medium text-text-muted">Apellido</span>
                          <input
                            type="text"
                            value={lastNameDraft}
                            onChange={(e) => setLastNameDraft(e.target.value)}
                            maxLength={50}
                            className="mt-1 w-full px-3 py-2 bg-bg-primary border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-primary"
                          />
                        </label>
                      </div>
                      <label className="block">
                        <span className="text-[11px] font-medium text-text-muted">Idioma</span>
                        <select
                          value={languageDraft}
                          onChange={(e) => setLanguageDraft(e.target.value as 'spanish' | 'english')}
                          className="mt-1 w-full px-3 py-2 bg-bg-primary border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-primary"
                        >
                          <option value="spanish">Espanol</option>
                          <option value="english">Ingles</option>
                        </select>
                      </label>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={saveIdentity}
                          disabled={savingIdentity}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-accent-primary text-white text-sm font-semibold rounded-lg hover:bg-accent-primary-hover transition-colors disabled:opacity-50"
                        >
                          <Check className="w-4 h-4" />
                          {savingIdentity ? 'Guardando...' : 'Guardar'}
                        </button>
                        <button
                          type="button"
                          onClick={cancelIdentity}
                          disabled={savingIdentity}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-border text-text-secondary text-sm font-semibold rounded-lg hover:bg-bg-tertiary transition-colors disabled:opacity-50"
                        >
                          <X className="w-4 h-4" />
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Account Info */}
            <div className="divide-y divide-border">
              {/* Presupuesto */}
              <div className="px-4 py-3">
                {!editingBudget ? (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-text-secondary">Presupuesto mensual</span>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        ${user?.amountToBet?.toLocaleString() ?? '0'} MXN
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingBudget(true)}
                        className="p-1.5 rounded-md text-text-tertiary hover:text-accent-primary hover:bg-accent-primary/10 transition-colors"
                        aria-label="Editar presupuesto"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Coins className="w-4 h-4 text-accent-warning" />
                      <span className="text-sm font-medium text-text-primary">Presupuesto mensual</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {BUDGET_PRESETS.map((preset) => {
                        const selected = parseFloat(budgetDraft) === preset.value
                        const Icon = preset.icon
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => setBudgetDraft(String(preset.value))}
                            className={cn(
                              'py-2 px-2 rounded-lg border transition-all text-xs font-bold',
                              selected
                                ? 'border-accent-primary/60 bg-accent-primary/10 text-text-primary'
                                : 'border-border bg-bg-primary text-text-secondary hover:border-border/60'
                            )}
                          >
                            <Icon className="w-3.5 h-3.5 mx-auto mb-0.5" style={{ color: preset.iconColor }} />
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    <label className="block">
                      <span className="text-[11px] font-medium text-text-muted">O escribe un monto</span>
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        value={budgetDraft}
                        onChange={(e) => setBudgetDraft(e.target.value)}
                        className="mt-1 w-full px-3 py-2 bg-bg-primary border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:border-accent-primary"
                      />
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={saveBudget}
                        disabled={savingBudget}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-accent-primary text-white text-sm font-semibold rounded-lg hover:bg-accent-primary-hover transition-colors disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        {savingBudget ? 'Guardando...' : 'Guardar'}
                      </button>
                      <button
                        type="button"
                        onClick={cancelBudget}
                        disabled={savingBudget}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-border text-text-secondary text-sm font-semibold rounded-lg hover:bg-bg-tertiary transition-colors disabled:opacity-50"
                      >
                        <X className="w-4 h-4" />
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Tiempo semanal */}
              <div className="px-4 py-3">
                {!editingTime ? (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-text-secondary">Tiempo semanal</span>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">
                        {user?.timeToSpendMinutes
                          ? user.timeToSpendMinutes >= 60
                            ? `${Math.floor(user.timeToSpendMinutes / 60)}h`
                            : `${user.timeToSpendMinutes}min`
                          : 'No configurado'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingTime(true)}
                        className="p-1.5 rounded-md text-text-tertiary hover:text-accent-primary hover:bg-accent-primary/10 transition-colors"
                        aria-label="Editar tiempo semanal"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Timer className="w-4 h-4 text-pink-400" />
                      <span className="text-sm font-medium text-text-primary">Tiempo semanal</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {TIME_STEPS.map((step) => {
                        const selected = timeDraft === step.minutes
                        const Icon = step.icon
                        return (
                          <button
                            key={step.minutes}
                            type="button"
                            onClick={() => setTimeDraft(step.minutes)}
                            className={cn(
                              'py-2 px-1 rounded-lg border transition-all text-xs font-bold',
                              selected
                                ? 'border-accent-primary/60 bg-accent-primary/10 text-text-primary'
                                : 'border-border bg-bg-primary text-text-secondary hover:border-border/60'
                            )}
                          >
                            <Icon className="w-3.5 h-3.5 mx-auto mb-0.5" style={{ color: step.iconColor }} />
                            {step.label}
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={saveTime}
                        disabled={savingTime}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-accent-primary text-white text-sm font-semibold rounded-lg hover:bg-accent-primary-hover transition-colors disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        {savingTime ? 'Guardando...' : 'Guardar'}
                      </button>
                      <button
                        type="button"
                        onClick={cancelTime}
                        disabled={savingTime}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-border text-text-secondary text-sm font-semibold rounded-lg hover:bg-bg-tertiary transition-colors disabled:opacity-50"
                      >
                        <X className="w-4 h-4" />
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-sm text-text-secondary">Plan</span>
                <span className={cn(
                  "text-sm font-semibold",
                  user?.subscription ? "text-accent-premium" : "text-text-primary"
                )}>
                  {user?.subscription?.name ?? 'Gratis'}
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3">
                <span className="text-sm text-text-secondary">Miembro desde</span>
                <span className="text-sm font-semibold text-text-primary">
                  {user?.createdAt
                    ? new Date(user.createdAt).toLocaleDateString('es-MX', {
                        month: 'long',
                        year: 'numeric'
                      })
                    : '-'
                  }
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Providers Section */}
        <section className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-indigo-400/10 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-indigo-400" />
            </div>
            <h2 className="text-lg font-bold text-text-primary">Mis Casas de Apuestas</h2>
          </div>

          <div className="bg-bg-secondary rounded-2xl border border-border overflow-hidden p-4">
            {!editingProviders ? (
              <div className="space-y-3">
                {(user?.existingAccounts ?? []).length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <div className="w-12 h-12 rounded-xl bg-indigo-400/10 flex items-center justify-center mb-3">
                      <Building2 className="w-6 h-6 text-indigo-400/70" />
                    </div>
                    <p className="text-sm font-medium text-text-secondary mb-1">
                      Sin casas seleccionadas
                    </p>
                    <p className="text-xs text-text-tertiary max-w-xs">
                      Agrega las casas donde tienes cuenta para recibir mejores alertas.
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] font-medium text-text-muted uppercase tracking-wider mb-2">
                      {(user?.existingAccounts ?? []).length} {((user?.existingAccounts ?? []).length === 1 ? 'casa' : 'casas')}
                    </p>
                    <div className="grid grid-cols-3 xs:grid-cols-4 gap-2">
                      {(user?.existingAccounts ?? []).map((id) => {
                        const brand = brandById(id)
                        if (!brand) return null
                        return (
                          <div
                            key={id}
                            className="relative h-14 rounded-xl border border-border/70 overflow-hidden flex items-center justify-center"
                            style={{
                              background: `linear-gradient(135deg, ${brand.color}22, ${brand.color}08)`,
                            }}
                            title={brand.name}
                          >
                            {brand.logo ? (
                              <img
                                src={brand.logo}
                                alt={brand.name}
                                className="max-h-8 max-w-[80%] w-auto object-contain"
                              />
                            ) : (
                              <span
                                className="text-xs font-bold tracking-tight"
                                style={{ color: brand.color === '#FFFFFF' ? '#E5E5E5' : brand.color }}
                              >
                                {brand.name}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setEditingProviders(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-border text-text-secondary text-sm font-semibold rounded-lg hover:bg-bg-tertiary transition-colors"
                >
                  <Pencil className="w-4 h-4" />
                  Editar casas
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-text-muted">
                  Selecciona las casas donde tienes cuenta. Esto mejora nuestras alertas.
                </p>
                <BrandSelector
                  value={providersDraft}
                  onChange={setProvidersDraft}
                  disabled={savingProviders}
                />
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={saveProviders}
                    disabled={savingProviders}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-accent-primary text-white text-sm font-semibold rounded-lg hover:bg-accent-primary-hover transition-colors disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    {savingProviders ? 'Guardando...' : 'Guardar'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelProviders}
                    disabled={savingProviders}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-border text-text-secondary text-sm font-semibold rounded-lg hover:bg-bg-tertiary transition-colors disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Rewards Section — disabled */}
        {/* {rewardsProgress && (
          <section className="mb-8">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-accent-primary/10 flex items-center justify-center">
                <Gift className="w-5 h-5 text-accent-primary" />
              </div>
              <h2 className="text-lg font-bold text-text-primary">Recompensas</h2>
            </div>

            <button
              onClick={() => navigateTo('/rewards')}
              className="w-full bg-bg-secondary rounded-2xl border border-border overflow-hidden hover:border-accent-primary/30 transition-all text-left"
            >
              <div className="p-4 border-b border-border">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <p className="text-2xl font-black text-text-primary">
                      {rewardsProgress.totalPoints.toLocaleString()}
                      <span className="text-sm font-medium text-text-muted ml-1">pts</span>
                    </p>
                    {rewardsProgress.nextStation && (
                      <p className="text-xs text-text-muted mt-0.5">
                        {rewardsProgress.nextStation.pointsRemaining.toLocaleString()} pts para{' '}
                        <span className="text-accent-primary font-semibold">{rewardsProgress.nextStation.name}</span>
                      </p>
                    )}
                  </div>
                  <ChevronRight className="w-5 h-5 text-text-muted" />
                </div>

                {(() => {
                  const maxPts = rewardsProgress.stations.length > 0
                    ? rewardsProgress.stations[rewardsProgress.stations.length - 1].pointsRequired
                    : 1
                  const pct = Math.min((rewardsProgress.totalPoints / maxPts) * 100, 100)
                  return (
                    <div className="relative">
                      <div className="h-2 bg-bg-tertiary rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-accent-primary to-[#CF3E81] rounded-full transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex justify-between mt-1">
                        {rewardsProgress.stations.map((station) => (
                          <div key={station.id} className="flex flex-col items-center" style={{ width: 0 }}>
                            <div
                              className={cn(
                                'w-2 h-2 rounded-full -mt-[7px]',
                                station.unlocked ? 'bg-accent-primary' : 'bg-bg-tertiary border border-border'
                              )}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </div>

              <div className="px-4 py-3 flex items-center gap-2 text-xs text-text-muted">
                {(() => {
                  const unlocked = rewardsProgress.stations.filter(s => s.unlocked).length
                  const total = rewardsProgress.stations.length
                  const claimable = rewardsProgress.stations.filter(s => s.status === 'available').length
                  return (
                    <>
                      <Star className="w-3.5 h-3.5 text-accent-primary" />
                      <span>{unlocked}/{total} estaciones desbloqueadas</span>
                      {claimable > 0 && (
                        <span className="ml-auto text-accent-primary font-semibold">
                          {claimable} premio{claimable > 1 ? 's' : ''} por reclamar
                        </span>
                      )}
                    </>
                  )
                })()}
              </div>
            </button>
          </section>
        )} */}

        {/* Alerts Section */}
        <section className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-xl bg-accent-warning/10 flex items-center justify-center">
              <Bell className="w-5 h-5 text-accent-warning" />
            </div>
            <h2 className="text-lg font-bold text-text-primary">Alertas y Notificaciones</h2>
          </div>

          <div className="bg-bg-secondary rounded-2xl border border-border overflow-hidden">
            <div className="px-4 divide-y divide-border">
              <ToggleSwitch
                checked={oddsAlerts}
                onChange={handleToggleOddsAlerts}
                label="Alertas de cuotas"
                description={ODDS_ALERTS_DESCRIPTION}
              />
              <ToggleSwitch
                checked={alerts}
                onChange={handleToggleEmailAlerts}
                label="Alertas por correo"
                description={EMAIL_ALERTS_DESCRIPTION}
              />
              <ToggleSwitch
                checked={sportsAlerts}
                onChange={handleToggleSportsAlerts}
                label="Alertas deportivas"
                description={isSportsAlertsDisabled(alerts) ? SPORTS_ALERTS_NEEDS_EMAIL_HINT : 'Actualizaciones de tus deportes favoritos'}
                disabled={isSportsAlertsDisabled(alerts)}
              />
              <ToggleSwitch
                checked={weeklyDigest}
                onChange={handleToggleWeeklyDigest}
                label="Resumen semanal"
                description="Recibe un email con las mejores oportunidades"
              />
              <ToggleSwitch
                checked={promotions}
                onChange={handleTogglePromotions}
                label="Promociones"
                description="Ofertas exclusivas y bonos de casas de apuestas"
              />
            </div>
          </div>
        </section>

        {/* Quick Links */}
        <section>
          <div className="bg-bg-secondary rounded-2xl border border-border overflow-hidden divide-y divide-border">
            <a
              href="mailto:notifications@laneta.ai"
              className="flex items-center justify-between px-4 py-4 hover:bg-bg-tertiary transition-colors"
            >
              <div className="flex items-center gap-3">
                <Mail className="w-5 h-5 text-text-secondary" />
                <span className="text-sm font-medium text-text-primary">notifications@laneta.ai</span>
              </div>
              <ChevronRight className="w-5 h-5 text-text-muted" />
            </a>
          </div>
        </section>
        </>
        )}

        {activeTab === 'watchlist' && (
          <WatchlistTab
            items={watchlistItems}
            finished={watchlistFinished}
            loading={watchlistLoading}
            removeWatch={removeWatch}
            navigateTo={navigateTo}
          />
        )}
      </main>

      <BottomNav liveCount={0} />
    </div>
  )
}

const SPORT_ICONS: Record<string, string> = {
  FOOT: '\u26BD',
  BASK: '\uD83C\uDFC0',
  BASE: '\u26BE',
  TENN: '\uD83C\uDFBE',
  AMFO: '\uD83C\uDFC8',
  BOXI: '\uD83E\uDD4A',
}

function getTimeUntil(date: Date): string {
  const now = new Date()
  const diff = date.getTime() - now.getTime()
  if (diff <= 0) return 'En curso'
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))
  if (days > 0) return `${days}d ${hours}h`
  const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

type WatchlistItemType = { id: string; eventId: string; eventName: string; sportCode: string; selectionName: string; initialOdds: number; targetOdds: number | null; startTime: string }

function WatchlistTab({
  items,
  finished,
  loading,
  removeWatch,
  navigateTo,
}: {
  items: WatchlistItemType[]
  finished: WatchlistItemType[]
  loading: boolean
  removeWatch: (eventId: string, selectionName: string) => Promise<void>
  navigateTo: (href: string) => void
}) {
  // Group items by event
  const groupedByEvent = items.reduce<Record<string, typeof items>>((acc, item) => {
    if (!acc[item.eventId]) acc[item.eventId] = []
    acc[item.eventId].push(item)
    return acc
  }, {})

  if (!loading && items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="relative w-20 h-20 mb-6">
          <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-accent-primary/20 to-accent-primary/5 border border-accent-primary/20" />
          <div className="absolute inset-0 flex items-center justify-center">
            <Eye className="w-9 h-9 text-accent-primary/40" />
          </div>
        </div>
        <h2 className="text-lg font-bold text-text-primary mb-2">
          Sin cuotas en seguimiento
        </h2>
        <p className="text-sm text-text-tertiary max-w-xs mb-6 leading-relaxed">
          Toca el icono <Eye className="w-3.5 h-3.5 inline-block mx-0.5 text-text-secondary -mt-0.5" /> en cualquier cuota para recibir alertas cuando se mueva.
        </p>
        <button
          onClick={() => navigateTo('/futbol')}
          className="px-5 py-2.5 bg-gradient-to-r from-accent-primary to-accent-primary-hover text-white rounded-xl text-sm font-semibold shadow-lg shadow-accent-primary/20 hover:shadow-accent-primary/30 hover:scale-[1.02] active:scale-[0.98] transition-all"
        >
          Explorar eventos
        </button>
      </div>
    )
  }

  if (loading && items.length === 0) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-28 bg-bg-secondary rounded-2xl animate-pulse border border-border" />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {Object.entries(groupedByEvent).map(([eventId, eventItems]) => {
        const firstItem = eventItems[0]
        const sportIcon = SPORT_ICONS[firstItem.sportCode] || '\u26BD'
        const startDate = new Date(firstItem.startTime)
        const timeUntil = getTimeUntil(startDate)
        const isUpcoming = startDate > new Date()

        return (
          <div
            key={eventId}
            className="relative bg-bg-secondary rounded-2xl border border-border overflow-hidden group"
          >
            {/* Top accent */}
            <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-accent-primary via-accent-primary-hover to-accent-success opacity-60" />

            {/* Event header */}
            <Link href={`/event/${eventId}`} className="block">
              <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-bg-tertiary flex items-center justify-center shrink-0">
                    <span className="text-base">{sportIcon}</span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-text-primary truncate group-hover:text-accent-primary transition-colors">
                      {firstItem.eventName}
                    </p>
                    <p className="text-[11px] text-text-tertiary mt-0.5">
                      {startDate.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })}
                      {' \u00B7 '}
                      {startDate.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>
                <div className={cn(
                  'shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider',
                  isUpcoming
                    ? 'bg-accent-success/10 text-accent-success border border-accent-success/20'
                    : 'bg-accent-danger/10 text-accent-danger border border-accent-danger/20'
                )}>
                  {timeUntil}
                </div>
              </div>
            </Link>

            {/* Selections */}
            <div className="px-3 pb-3 space-y-1.5">
              {eventItems.map(item => {
                const probability = item.initialOdds > 0 ? (100 / item.initialOdds).toFixed(0) : '0'

                return (
                  <div
                    key={item.id}
                    className="flex items-center gap-2.5 px-3 py-2.5 bg-bg-tertiary/60 rounded-xl border border-border/40 hover:border-border transition-colors"
                  >
                    {/* Selection info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-text-primary truncate">
                          {item.selectionName}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1">
                        {/* Odds badge */}
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-bg-elevated text-[11px] font-mono font-bold text-accent-primary border border-accent-primary/15">
                          x{item.initialOdds.toFixed(2)}
                        </span>
                        {/* Probability */}
                        <span className="text-[11px] text-text-tertiary">
                          {probability}%
                        </span>
                        {/* Target */}
                        {item.targetOdds && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-accent-success/10 text-[10px] font-bold text-accent-success border border-accent-success/15">
                            \uD83C\uDFAF {item.targetOdds.toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Remove button */}
                    <button
                      onClick={() => removeWatch(item.eventId, item.selectionName)}
                      className="p-2 -mr-1 rounded-lg text-text-tertiary/50 hover:text-red-400 hover:bg-red-500/10 transition-all active:scale-90 shrink-0"
                      title="Eliminar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      {/* Finished events */}
      {finished.length > 0 && (
        <>
          <div className="flex items-center gap-3 mt-6 mb-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-[11px] font-semibold text-text-tertiary uppercase tracking-widest">
              Finalizados
            </span>
            <div className="h-px flex-1 bg-border" />
          </div>

          {(() => {
            const groupedFinished = finished.reduce<Record<string, WatchlistItemType[]>>((acc, item) => {
              if (!acc[item.eventId]) acc[item.eventId] = []
              acc[item.eventId].push(item)
              return acc
            }, {})

            return Object.entries(groupedFinished).map(([eventId, eventItems]) => {
              const firstItem = eventItems[0]
              const sportIcon = SPORT_ICONS[firstItem.sportCode] || '\u26BD'

              return (
                <div
                  key={eventId}
                  className="relative bg-bg-secondary/50 rounded-2xl border border-border/50 overflow-hidden opacity-60"
                >
                  {/* Event header */}
                  <div className="px-4 pt-3 pb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-bg-tertiary/50 flex items-center justify-center shrink-0">
                        <span className="text-sm">{sportIcon}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-text-secondary truncate">
                          {firstItem.eventName}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-bg-tertiary text-text-tertiary border border-border/30">
                      Finalizado
                    </span>
                  </div>

                  {/* Selections */}
                  <div className="px-3 pb-3 space-y-1">
                    {eventItems.map(item => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2.5 px-3 py-2 bg-bg-tertiary/30 rounded-lg"
                      >
                        <p className="text-xs text-text-tertiary truncate flex-1">
                          {item.selectionName}
                        </p>
                        <span className="text-[11px] font-mono text-text-tertiary">
                          x{item.initialOdds.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })
          })()}
        </>
      )}
    </div>
  )
}

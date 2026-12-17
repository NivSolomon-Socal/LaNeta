'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect } from 'react'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { Header } from '@/components/organisms/Header'
import { BottomNav } from '@/components/organisms/BottomNav'
import { cn } from '@/lib/utils'
import {
  Gift,
  Copy,
  Check,
  Lock,
  CheckCircle2,
  Users,
  Mail,
  MessageSquare,
  Share2,
  Send,
  ChevronRight,
  Loader2,
  X,
  Sparkles,
  Trophy,
  Target,
  CreditCard,
  Medal,
  Crown,
  ArrowRight,
} from 'lucide-react'
import { toast } from 'sonner'
import { useRewards, type RewardTask, type Station } from '@/hooks/useRewards'
import { useRewardsAvailability } from '@/contexts/RewardsAvailabilityContext'
import { REWARDS_WRITE_TASK_TYPES } from '@/lib/rewards-fallback'
import { visibleMissions } from '@/lib/rewards-missions'

const LA_NETA_ORGANIC_URL = process.env.NEXT_PUBLIC_LA_NETA_ORGANIC_URL
// ── Task meta (mission cards inherit icon / color / routing from here) ──

type TaskMeta = {
  icon: React.ElementType
  color: string        // hex for glow/accent
  iconBg: string       // tailwind class
  iconColor: string    // tailwind class
  accent: string       // tailwind class
  title: string
  cta: string
  where: string
}

const TASK_META: Record<string, TaskMeta> = {
  referral:      { icon: Users,         color: '#a855f7', iconBg: 'bg-violet-500/15',  iconColor: 'text-violet-400',  accent: 'text-violet-400',  title: 'Invita un amigo',      cta: 'Copiar link',  where: '' },
  email_reply:   { icon: Mail,          color: '#60a5fa', iconBg: 'bg-blue-500/15',    iconColor: 'text-blue-400',    accent: 'text-blue-400',    title: 'Responde un email',    cta: 'Automático',   where: '' },
  feedback:      { icon: MessageSquare, color: '#34d399', iconBg: 'bg-emerald-500/15', iconColor: 'text-emerald-400', accent: 'text-emerald-400', title: 'Envía tu opinión',     cta: 'Dar feedback', where: '/feedback' },
  social_follow: { icon: Share2,        color: '#ff3b8e', iconBg: 'bg-pink-500/15',    iconColor: 'text-pink-400',    accent: 'text-pink-400',    title: 'Síguenos en redes',    cta: 'Verificar',    where: '' },
  comment:       { icon: MessageSquare, color: '#ff6b35', iconBg: 'bg-orange-500/15',  iconColor: 'text-orange-400',  accent: 'text-orange-400',  title: 'Comenta en un evento', cta: 'Ver eventos',  where: '/' },
  telegram_join: { icon: Send,          color: '#22d3ee', iconBg: 'bg-cyan-500/15',    iconColor: 'text-cyan-400',    accent: 'text-cyan-400',    title: 'Únete al Telegram',    cta: 'Unirse',       where: '' },
}

const getTaskMeta = (type: string): TaskMeta => TASK_META[type] || TASK_META.comment

// ── Tier visual config — station index → color / icon ──

const TIER_PALETTE = [
  { color: '#22c55e', Icon: Gift },
  { color: '#fbbf24', Icon: Gift },
  { color: '#ff6b35', Icon: CreditCard },
  { color: '#ff3b8e', Icon: Medal },
  { color: '#a855f7', Icon: Trophy },
  { color: '#FFD700', Icon: Crown },
] as const

const getTierVisual = (index: number) => TIER_PALETTE[index % TIER_PALETTE.length]

// ── Missions grid ──

function MissionCard({
  task,
  onAction,
  submitting,
  blocked = false,
  blockedText,
}: {
  task: RewardTask
  onAction: () => void
  submitting: boolean
  blocked?: boolean
  blockedText?: string
}) {
  const meta = getTaskMeta(task.type)
  const Icon = meta.icon
  const isComingSoon = !task.isActive
  const isDone = task.isMaxed
  const hasCap = task.maxPerUser != null && task.maxPerUser > 0
  const pct = hasCap ? Math.min(100, (task.completedCount / task.maxPerUser!) * 100) : 0

  return (
    <button
      onClick={() => !isComingSoon && !isDone && !submitting && !blocked && onAction()}
      disabled={isComingSoon || isDone || submitting || blocked}
      aria-disabled={isComingSoon || isDone || submitting || blocked}
      title={blocked ? blockedText : undefined}
      className={cn(
        'relative rounded-2xl border p-4 xs:p-5 text-left flex flex-col gap-3 min-h-[156px] overflow-hidden transition-all duration-200',
        isComingSoon
          ? 'bg-bg-secondary/50 border-border/30 cursor-default'
          : isDone
            ? 'bg-bg-secondary/50 border-emerald-500/20 opacity-60 cursor-default'
            : 'bg-bg-secondary border-border/50 hover:border-border-hover active:scale-[0.98]',
      )}
    >
      {isComingSoon && (
        <div className="absolute inset-0 z-10 flex items-center justify-center backdrop-blur-[6px] bg-bg-primary/40 rounded-2xl">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-bg-secondary/80 border border-border/50 shadow-lg">
            <Lock className="w-3.5 h-3.5 text-accent-primary" />
            <span className="text-xs font-bold text-text-primary">Próximamente</span>
          </div>
        </div>
      )}

      <div className="flex items-start justify-between gap-2">
        <div
          className={cn(
            'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border',
            meta.iconBg,
            meta.iconColor,
          )}
          style={{ borderColor: `${meta.color}40` }}
        >
          <Icon className="w-5 h-5" />
        </div>
        <span
          className={cn(
            'text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded-full border',
            isDone ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' : `${meta.iconBg} ${meta.accent}`,
          )}
          style={!isDone ? { borderColor: `${meta.color}40` } : undefined}
        >
          {isDone ? 'Listo' : `+${task.points} PTS`}
        </span>
      </div>

      <div className="flex-1">
        <div className="text-sm xs:text-[15px] font-bold text-text-primary leading-tight mb-1">
          {meta.title}
        </div>
        <div className="text-[10px] font-mono uppercase tracking-widest text-text-muted">
          {hasCap
            ? `${task.completedCount}/${task.maxPerUser}`
            : task.cooldownHours
              ? `Cada ${task.cooldownHours}h`
              : 'Siempre'}
        </div>
      </div>

      <div>
        <div className="h-1 bg-bg-tertiary rounded-full overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              isDone ? 'bg-emerald-400' : 'bg-gradient-to-r from-accent-primary to-accent-premium',
            )}
            style={{ width: `${isDone ? 100 : hasCap ? pct : 0}%` }}
          />
        </div>
        <div className="flex items-center justify-between mt-1.5 text-[10px] font-mono">
          <span className="text-text-muted">
            {hasCap ? `${task.completedCount}/${task.maxPerUser}` : '—'}
          </span>
          {isDone ? (
            <span className="text-emerald-400 font-bold uppercase tracking-wider">Completado</span>
          ) : isComingSoon ? (
            <span className="text-text-muted uppercase tracking-wider">—</span>
          ) : (
            <span className="text-accent-primary font-bold inline-flex items-center gap-0.5">
              {meta.cta} <ArrowRight className="w-3 h-3" />
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

function MissionsSection({
  tasks: allTasks,
  onTaskAction,
  submitting,
  isBlocked,
  blockedText,
}: {
  tasks: RewardTask[]
  onTaskAction: (task: RewardTask) => void
  submitting: boolean
  /** Missions whose action calls a rewards write API that isn't available. */
  isBlocked: (task: RewardTask) => boolean
  blockedText: string
}) {
  const tasks = visibleMissions(allTasks)
  if (!tasks.length) return null
  return (
    <section className="mb-10">
      <div className="flex items-end justify-between mb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Target className="w-4 h-4 text-accent-primary" />
            <h2 className="text-lg font-black text-text-primary tracking-tight">Misiones activas</h2>
          </div>
          <p className="text-xs text-text-muted">
            Completa para ganar puntos extra.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2.5 xs:gap-3">
        {tasks.map((task) => (
          <MissionCard
            key={task.id}
            task={task}
            submitting={submitting}
            blocked={isBlocked(task)}
            blockedText={blockedText}
            onAction={() => onTaskAction(task)}
          />
        ))}
      </div>
    </section>
  )
}

// ── Zigzag Tier Path ──

function TierNode({
  station,
  index,
  total,
  userPoints,
  prevPointsRequired,
  onClaim,
  submitting,
}: {
  station: Station
  index: number
  total: number
  userPoints: number
  prevPointsRequired: number
  onClaim: (s: Station) => void
  submitting: boolean
}) {
  const visual = getTierVisual(index)
  const TierIcon = visual.Icon
  const color = visual.color

  const unlocked = station.unlocked
  // Next actionable: first locked station whose previous tier is reached
  const prevReached = userPoints >= prevPointsRequired
  const isNext = !unlocked && prevReached
  const left = index % 2 === 0

  const span = Math.max(1, station.pointsRequired - prevPointsRequired)
  const inTier = Math.max(0, Math.min(span, userPoints - prevPointsRequired))
  const pct = Math.round((inTier / span) * 100)

  // Line fill — from prev node up to this node, colored by whether user has passed through
  const lineAboveFilled = index > 0 && userPoints >= prevPointsRequired
  const lineBelowFilled = index < total - 1 && unlocked

  const statusPill =
    station.status === 'fulfilled' ? { label: 'Recibido',   cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' } :
    station.status === 'claimed'   ? { label: 'Procesando', cls: 'bg-accent-warning/15 text-accent-warning border-accent-warning/30' } :
    station.status === 'available' ? { label: 'Desbloqueado', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' } :
    isNext                         ? { label: 'A la vista', cls: 'bg-accent-primary/15 text-accent-primary border-accent-primary/30' } :
                                     { label: 'Bloqueado', cls: 'bg-bg-tertiary text-text-muted border-border/50' }

  return (
    <div className="grid grid-cols-[1fr_56px_1fr] xs:grid-cols-[1fr_72px_1fr] items-center min-h-[168px]">
      {/* LEFT slot */}
      <div
        className={cn('pr-3 xs:pr-4 flex justify-end', !left && 'invisible')}
        aria-hidden={!left}
      >
        <TierCard
          station={station}
          unlocked={unlocked}
          isNext={isNext}
          color={color}
          pct={pct}
          align="right"
          statusPill={statusPill}
          onClaim={onClaim}
          submitting={submitting}
        />
      </div>

      {/* Center column: connecting lines + node */}
      <div className="relative h-full flex flex-col items-center">
        {/* line above */}
        {index > 0 && (
          <div
            className="absolute top-0 bottom-1/2 w-[2px]"
            style={{
              background: lineAboveFilled
                ? 'linear-gradient(180deg, var(--accent-premium), var(--accent-primary))'
                : 'var(--border-default)',
            }}
          />
        )}
        {/* line below */}
        {index < total - 1 && (
          <div
            className="absolute top-1/2 bottom-0 w-[2px]"
            style={{
              background: lineBelowFilled
                ? 'linear-gradient(180deg, var(--accent-primary), var(--accent-premium))'
                : 'var(--border-default)',
            }}
          />
        )}

        {/* Node */}
        <div className="relative z-10" style={{ top: 'calc(50% - 28px)' }}>
          <div
            className={cn(
              'w-14 h-14 xs:w-16 xs:h-16 rounded-full flex items-center justify-center border-2 transition-all duration-300',
            )}
            style={{
              background: unlocked
                ? `linear-gradient(135deg, ${color}, ${color}bb)`
                : isNext
                  ? 'linear-gradient(135deg, rgba(255,107,53,0.15), rgba(207,62,129,0.15))'
                  : 'var(--bg-secondary)',
              borderColor: unlocked ? color : isNext ? 'var(--accent-primary)' : 'var(--border-default)',
              color: unlocked ? '#0a0a0a' : isNext ? 'var(--accent-primary)' : 'var(--text-muted)',
              boxShadow: unlocked
                ? `0 0 28px ${color}55`
                : isNext
                  ? '0 0 28px rgba(255,107,53,0.3)'
                  : 'none',
            }}
          >
            {unlocked || isNext ? (
              <TierIcon className="w-6 h-6 xs:w-7 xs:h-7" strokeWidth={2} />
            ) : (
              <Lock className="w-5 h-5 xs:w-6 xs:h-6" strokeWidth={1.8} />
            )}
          </div>

          {/* pulsing ring for "next" */}
          {isNext && (
            <div
              className="absolute inset-0 rounded-full border-2 pointer-events-none animate-ping"
              style={{ borderColor: 'rgba(255,107,53,0.35)', animationDuration: '2s' }}
            />
          )}

          {/* tier number label */}
          <div
            className="absolute left-1/2 -translate-x-1/2 text-[10px] font-mono font-bold tracking-[0.15em]"
            style={{
              bottom: '-18px',
              color: unlocked ? color : 'var(--text-muted)',
            }}
          >
            #{String(index + 1).padStart(2, '0')}
          </div>
        </div>
      </div>

      {/* RIGHT slot */}
      <div
        className={cn('pl-3 xs:pl-4 flex justify-start', left && 'invisible')}
        aria-hidden={left}
      >
        <TierCard
          station={station}
          unlocked={unlocked}
          isNext={isNext}
          color={color}
          pct={pct}
          align="left"
          statusPill={statusPill}
          onClaim={onClaim}
          submitting={submitting}
        />
      </div>
    </div>
  )
}

function TierCard({
  station,
  unlocked,
  isNext,
  color,
  pct,
  align,
  statusPill,
  onClaim,
  submitting,
}: {
  station: Station
  unlocked: boolean
  isNext: boolean
  color: string
  pct: number
  align: 'left' | 'right'
  statusPill: { label: string; cls: string }
  onClaim: (s: Station) => void
  submitting: boolean
}) {
  const alignClass = align === 'right' ? 'text-right items-end' : 'text-left items-start'
  const clickable = station.status === 'available'

  return (
    <div
      onClick={() => clickable && !submitting && onClaim(station)}
      className={cn(
        'w-full max-w-[280px] rounded-2xl border p-3.5 xs:p-4 flex flex-col gap-2.5 transition-all duration-200',
        alignClass,
        clickable
          ? 'cursor-pointer hover:-translate-y-0.5'
          : 'cursor-default',
        isNext
          ? 'border-accent-primary/35'
          : unlocked
            ? 'opacity-100'
            : 'opacity-60',
      )}
      style={{
        background: isNext
          ? 'linear-gradient(135deg, rgba(255,107,53,0.06), rgba(207,62,129,0.04))'
          : 'var(--bg-tertiary)',
        borderColor: !isNext && unlocked ? `${color}40` : undefined,
      }}
    >
      <div className={cn('flex items-center gap-2 w-full', align === 'right' ? 'justify-end' : 'justify-start')}>
        <span className={cn('px-1.5 py-0.5 rounded border text-[9px] font-black uppercase tracking-wider', statusPill.cls)}>
          {statusPill.label}
        </span>
      </div>

      <div className="w-full">
        <div className="text-[15px] xs:text-base font-black text-text-primary leading-tight">
          {station.name}
        </div>
        <div
          className="text-2xl xs:text-3xl font-black tracking-tight leading-none mt-1 font-mono"
          style={{ color: unlocked || isNext ? color : 'var(--text-tertiary)' }}
        >
          {station.prizeName || '—'}
        </div>
      </div>

      {isNext && (
        <div className="w-full">
          <div className="h-1 bg-bg-primary/60 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-accent-primary to-accent-premium relative overflow-hidden"
              style={{ width: `${pct}%` }}
            >
              <div
                className="absolute inset-0 opacity-50"
                style={{
                  background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent)',
                  backgroundSize: '200% 100%',
                  animation: 'shimmer 2s infinite',
                }}
              />
            </div>
          </div>
          <div className="text-[10px] font-mono font-bold text-accent-primary mt-1.5">
            {pct}% completado
          </div>
        </div>
      )}

      {/* Action row */}
      <div className={cn('w-full flex', align === 'right' ? 'justify-end' : 'justify-start')}>
        {station.status === 'available' && (
          <button
            onClick={(e) => { e.stopPropagation(); onClaim(station) }}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider text-white shadow-lg disabled:opacity-50"
            style={{
              background: `linear-gradient(135deg, ${color}, ${color}cc)`,
              boxShadow: `0 0 16px ${color}55`,
            }}
          >
            Canjear <ArrowRight className="w-3 h-3" />
          </button>
        )}
        {station.status === 'fulfilled' && (
          <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-emerald-400">
            <Check className="w-3 h-3" /> Recibido
          </span>
        )}
        {station.status === 'claimed' && (
          <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-accent-warning">
            <Loader2 className="w-3 h-3 animate-spin" style={{ animationDuration: '2s' }} /> Procesando
          </span>
        )}
        {!unlocked && !isNext && (
          <span className="text-[11px] font-mono text-text-muted/70">Falta camino.</span>
        )}
      </div>
    </div>
  )
}

function TierPath({
  stations,
  totalPoints,
  onClaim,
  submitting,
}: {
  stations: Station[]
  totalPoints: number
  onClaim: (s: Station) => void
  submitting: boolean
}) {
  return (
    <section className="mb-10">
      <div className="text-center mb-6">
        <div className="flex items-center justify-center gap-2 mb-2">
          <Trophy className="w-4 h-4 text-accent-primary" />
          <h2 className="text-xl xs:text-2xl font-black tracking-tight">La Ruta de Premios</h2>
        </div>
        <p className="text-xs xs:text-sm text-text-muted max-w-sm mx-auto leading-snug">
          {stations.length} estaciones. Entre más lejos llegues, más pesado el premio.
        </p>
      </div>

      <div className="relative">
        {stations.map((station, i) => {
          const prev = i === 0 ? 0 : stations[i - 1].pointsRequired
          return (
            <TierNode
              key={station.id}
              station={station}
              index={i}
              total={stations.length}
              userPoints={totalPoints}
              prevPointsRequired={prev}
              onClaim={onClaim}
              submitting={submitting}
            />
          )
        })}
      </div>

      <div className="text-center mt-4 text-[10px] font-mono font-bold tracking-[0.25em] text-text-muted/60">
        — FIN DE LA RUTA —
      </div>
    </section>
  )
}

// ── "Cómo ganar más puntos" static breakdown ──

function EarnBreakdown({ tasks }: { tasks: RewardTask[] }) {
  // Pull actual point values from tasks when available, fall back to defaults
  const pointFor = (type: string, fallback: number) =>
    tasks.find((t) => t.type === type)?.points ?? fallback

  const rows = [
    { label: 'Comenta en un evento',           pts: pointFor('comment', 1) },
    { label: 'Responde un email de Laneta',    pts: pointFor('email_reply', 5) },
    { label: 'Envía tu opinión',               pts: pointFor('feedback', 10) },
    { label: 'Síguenos en redes',              pts: pointFor('social_follow', 50) },
    { label: 'Únete al Telegram',              pts: pointFor('telegram_join', 30) },
    { label: 'Invita a un amigo',              pts: pointFor('referral', 100) },
  ]

  return (
    <section className="mb-10">
      <div className="rounded-2xl border border-border/50 bg-bg-secondary p-5">
        <div className="flex items-center gap-2 mb-4">
          <Sparkles className="w-4 h-4 text-accent-warning" />
          <h3 className="text-base font-black text-text-primary">Cómo ganar más puntos</h3>
        </div>
        <div className="flex flex-col divide-y divide-border/40">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between py-2.5 text-sm">
              <span className="text-text-secondary">{row.label}</span>
              <span className="font-mono font-black text-emerald-400">+{row.pts} pts</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

// ── Main Page ──

export default function RewardsPage() {
  const { navigateTo, pageReady } = useNavigationLoader()
  const {
    progress, tasks, referral, loading, error, refetch,
    claimStation, claimSocialFollow, claimTelegramJoin,
  } = useRewards()
  const { available: rewardsAvailable, status: rewardsStatus, unavailableText: rewardsUnavailableText } = useRewardsAvailability()

  const [copiedRef, setCopiedRef] = useState(false)
  const [showSocialModal, setShowSocialModal] = useState(false)
  const [socialPlatform, setSocialPlatform] = useState('')
  const [socialUsername, setSocialUsername] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [pendingRedeem, setPendingRedeem] = useState<Station | null>(null)

  useEffect(() => {
    if (!loading) pageReady()
  }, [loading, pageReady])

  const getReferralLink = () => `${window.location.origin}/sign-up?ref=${referral?.code || ''}`

  const handleCopyReferral = () => {
    if (!referral?.code) return
    navigator.clipboard.writeText(getReferralLink())
    setCopiedRef(true)
    toast.success('Link copiado')
    setTimeout(() => setCopiedRef(false), 2000)
  }

  const handleShareReferral = async () => {
    if (!referral?.code) return
    const link = getReferralLink()
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'LA NETA — Compara cuotas deportivas',
          text: 'Encontré esta app que compara cuotas de TODAS las casas de apuestas en México en tiempo real. Se llama LA NETA y es gratis. Regístrate:',
          url: link,
        })
      } catch (err: any) {
        if (err.name !== 'AbortError') handleCopyReferral()
      }
    } else {
      handleCopyReferral()
    }
  }

  const handleClaimStation = (station: Station) => {
    if (!rewardsAvailable || station.status !== 'available') return
    setPendingRedeem(station)
  }

  const confirmRedeem = async () => {
    if (!pendingRedeem) return
    const station = pendingRedeem
    try {
      setSubmitting(true)
      await claimStation(station.id)
      toast.success(`Premio reclamado: ${station.prizeName || station.name}`)
      setPendingRedeem(null)
    } catch (err: any) {
      toast.error(err.message || 'Error al reclamar')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSocialFollow = async () => {
    if (!rewardsAvailable) return
    if (!socialUsername.trim()) {
      toast.error('Ingresa tu nombre de usuario')
      return
    }
    try {
      setSubmitting(true)
      await claimSocialFollow(socialPlatform, socialUsername)
      toast.success('Solicitud enviada, será verificada por un administrador')
      setSocialUsername('')
      setShowSocialModal(false)
      refetch()
    } catch (err: any) {
      toast.error(err.message || 'Error al enviar')
    } finally {
      setSubmitting(false)
    }
  }

  const handleTelegramJoin = async () => {
    if (!rewardsAvailable) return
    try {
      setSubmitting(true)
      const res = await claimTelegramJoin()
      toast.success(`+${res.data.points} puntos`)
      refetch()
    } catch (err: any) {
      toast.error(err.message || 'Ya reclamaste este premio')
    } finally {
      setSubmitting(false)
    }
  }

  const handleTaskAction = (task: RewardTask) => {
    if (task.isMaxed) return
    switch (task.type) {
      case 'referral': handleShareReferral(); break
      case 'feedback': window.dispatchEvent(new CustomEvent('open-feedback')); break
      case 'social_follow': setShowSocialModal(true); break
      case 'telegram_join': handleTelegramJoin(); break
      case 'comment': navigateTo('/'); break
      case 'email_reply': break
    }
  }

  const totalPoints = progress?.totalPoints || 0
  const stations = progress?.stations || []
  const nextStation = progress?.nextStation

  // The rewards API had a temporary failure; the availability context probes it again every 30 s
  // and the page fills in once it answers.
  if (!loading && rewardsStatus === 'error') {
    return (
      <div className="min-h-screen bg-bg-primary pb-bottom-nav">
        <Header />
        <main className="max-w-2xl mx-auto px-4 py-16 flex flex-col items-center justify-center gap-3 text-center">
          <div className="w-12 h-12 rounded-2xl bg-accent-primary/20 flex items-center justify-center">
            <Gift className="w-6 h-6 text-accent-primary" />
          </div>
          <p className="text-sm font-semibold text-text-primary">No pudimos cargar tus recompensas</p>
          <p className="text-xs text-text-muted">Lo intentaremos de nuevo en unos segundos.</p>
        </main>
        <BottomNav />
      </div>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-bg-primary pb-bottom-nav">
        <Header />
        <main className="max-w-2xl mx-auto px-4 py-16 flex flex-col items-center justify-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-accent-primary/20 flex items-center justify-center animate-pulse">
            <Gift className="w-6 h-6 text-accent-primary" />
          </div>
          <p className="text-sm text-text-muted">Cargando recompensas...</p>
        </main>
        <BottomNav />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-bg-primary pb-bottom-nav">
      <Header />

      {/* ── Hero ── */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-accent-primary/8 via-transparent to-accent-premium/8" />
        <div className="absolute top-0 left-1/4 w-[500px] h-[300px] bg-accent-primary/15 rounded-full blur-[120px] pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 w-[400px] h-[250px] bg-accent-premium/10 rounded-full blur-[100px] pointer-events-none" />

        <div className="relative max-w-2xl mx-auto px-4 pt-6 pb-4">
          <div className="mb-4 fade-in-up">
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-accent-primary/10 border border-accent-primary/30 text-[10px] font-bold text-accent-primary uppercase tracking-wider">
                <Sparkles className="w-2.5 h-2.5" />
                Temporada 01 · Abril
              </span>
            </div>
            <h1 className="text-3xl xs:text-4xl font-black tracking-tight leading-none mb-2">
              Recompensas <span className="gradient-text">La Neta</span>
            </h1>
            <p className="text-xs xs:text-sm text-text-muted leading-relaxed max-w-md">
              Gana puntos comparando cuotas, completa misiones y canjea premios reales en MXN.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 items-stretch fade-in-up">
            {/* Points card */}
            <div className="relative rounded-2xl overflow-hidden p-4 xs:p-5 bg-bg-tertiary">
              <div className="absolute -top-8 -right-8 w-24 h-24 rounded-full bg-accent-primary/20 blur-2xl pointer-events-none" />

              <div className="relative flex items-center gap-1.5 mb-3">
                <Sparkles className="w-3 h-3 text-accent-primary" />
                <span className="text-[10px] font-black text-accent-primary uppercase tracking-widest">Puntos</span>
              </div>

              <p className="relative text-4xl xs:text-5xl font-black tracking-tight leading-none">
                <span className="gradient-text">{totalPoints.toLocaleString()}</span>
              </p>
              <p className="relative text-[10px] uppercase tracking-[0.15em] font-bold text-text-muted mt-2">
                acumulados
              </p>
            </div>

            {/* Next station card */}
            <div
              className={cn(
                'relative rounded-2xl overflow-hidden p-4 xs:p-5 bg-bg-tertiary',
                nextStation ? 'ring-1 ring-accent-premium/25' : '',
              )}
            >
              <div className="absolute -bottom-8 -left-8 w-24 h-24 rounded-full bg-accent-premium/20 blur-2xl pointer-events-none" />

              {nextStation ? (() => {
                const totalForNext = totalPoints + nextStation.pointsRemaining
                const pct = totalForNext > 0 ? Math.min((totalPoints / totalForNext) * 100, 100) : 0
                return (
                  <div className="relative flex flex-col h-full">
                    <div className="flex items-center gap-1.5 mb-3">
                      <Trophy className="w-3 h-3 text-accent-premium" />
                      <span className="text-[10px] font-black text-accent-premium uppercase tracking-widest">Siguiente</span>
                    </div>

                    <p className="text-sm xs:text-base font-black text-text-primary leading-tight line-clamp-2">
                      {nextStation.name}
                    </p>

                    <div className="mt-auto pt-3">
                      <div className="h-1.5 bg-bg-primary/60 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-1000 ease-out relative overflow-hidden"
                          style={{
                            width: `${pct}%`,
                            background: 'linear-gradient(90deg, var(--accent-primary), var(--accent-premium))',
                          }}
                        >
                          <div
                            className="absolute inset-0 opacity-60"
                            style={{
                              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)',
                              backgroundSize: '200% 100%',
                              animation: 'shimmer 2s infinite',
                            }}
                          />
                        </div>
                      </div>
                      <div className="flex items-baseline gap-1 mt-2">
                        <span className="text-sm font-black text-accent-primary">
                          {nextStation.pointsRemaining.toLocaleString()}
                        </span>
                        <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">pts restantes</span>
                      </div>
                    </div>
                  </div>
                )
              })() : (
                <div className="relative flex flex-col h-full items-start">
                  <div className="flex items-center gap-1.5 mb-3">
                    <Trophy className="w-3 h-3 text-accent-premium" />
                    <span className="text-[10px] font-black text-accent-premium uppercase tracking-widest">Completado</span>
                  </div>
                  <p className="text-sm xs:text-base font-black gradient-text leading-tight">
                    ¡Todas las estaciones!
                  </p>
                  <p className="text-[10px] text-text-muted mt-auto pt-3">Has llegado a la meta</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <main className="max-w-2xl mx-auto px-4 pb-6 mt-6">
       

        {/* Tier Path */}
        {stations.length > 0 && (
          <TierPath
            stations={stations}
            totalPoints={totalPoints}
            onClaim={handleClaimStation}
            submitting={submitting || !rewardsAvailable}
          />
        )}
         {/* Missions */}
         <MissionsSection
          tasks={tasks}
          onTaskAction={handleTaskAction}
          submitting={submitting}
          isBlocked={(task) => !rewardsAvailable && REWARDS_WRITE_TASK_TYPES.has(task.type)}
          blockedText={rewardsUnavailableText}
        />

        {/* Invite & Earn */}
        {/* <section className="mb-8">
          <div
            className="relative rounded-2xl overflow-hidden p-5 xs:p-6 border"
            style={{
              background: 'linear-gradient(135deg, rgba(168,85,247,0.10), rgba(207,62,129,0.08))',
              borderColor: 'rgba(168,85,247,0.25)',
            }}
          >
            <div className="absolute -top-10 -right-10 w-32 h-32 rounded-full bg-accent-premium/20 blur-3xl pointer-events-none" />

            <div className="relative flex items-center gap-2 mb-2">
              <Users className="w-4 h-4 text-violet-400" />
              <h3 className="text-base font-black text-text-primary">Invita y gana doble</h3>
            </div>
            <p className="relative text-xs xs:text-sm text-text-muted leading-relaxed mb-4">
              Por cada amigo que se registre con tu código, ambos ganan{' '}
              <span className="font-bold text-violet-400">100 pts</span> al instante.
            </p>

            {referral?.code && (
              <div className="relative flex items-center justify-between gap-3 rounded-xl bg-bg-primary/60 border border-dashed border-border-hover px-3.5 py-2.5 mb-3">
                <span className="font-mono text-sm font-bold tracking-[0.15em] text-text-primary truncate">
                  {LA_NETA_ORGANIC_URL}&ref={referral.code.toUpperCase()}
                </span>
                <button
                  onClick={handleCopyReferral}
                  className="shrink-0 text-[11px] font-bold text-violet-400 hover:text-violet-300 uppercase tracking-wider transition-colors inline-flex items-center gap-1"
                >
                  {copiedRef ? <><Check className="w-3 h-3" /> Copiado</> : <><Copy className="w-3 h-3" /> Copiar</>}
                </button>
              </div>
            )}

            <button
              onClick={handleShareReferral}
              disabled={!referral?.code}
              className="relative w-full py-2.5 rounded-xl bg-gradient-to-r from-violet-500 to-accent-premium text-white font-bold text-sm shadow-lg shadow-accent-premium/20 hover:brightness-110 transition-all active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              Compartir código
              <ChevronRight className="w-4 h-4" />
            </button>

            {referral && (referral.signupCount > 0 || referral.pointsEarned > 0) && (
              <div className="relative flex items-center gap-4 mt-4 pt-4 border-t border-border/40">
                <div>
                  <p className="text-lg font-black text-text-primary">{referral.signupCount}</p>
                  <p className="text-[10px] uppercase tracking-wider text-text-muted font-bold">amigos</p>
                </div>
                <div className="h-8 w-px bg-border/40" />
                <div>
                  <p className="text-lg font-black text-violet-400">+{referral.pointsEarned}</p>
                  <p className="text-[10px] uppercase tracking-wider text-text-muted font-bold">pts ganados</p>
                </div>
              </div>
            )}
          </div>
        </section> */}

        {/* Earn Breakdown */}
        <EarnBreakdown tasks={tasks} />
      </main>

      {/* ── Social Follow Modal ── */}
      {showSocialModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
          <div className="bg-bg-secondary rounded-t-3xl sm:rounded-2xl border border-border w-full max-w-md p-6 animate-in slide-in-from-bottom">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-lg font-bold text-text-primary">Seguir en redes</h3>
                <p className="text-xs text-text-muted mt-0.5">Elige una plataforma y comparte tu usuario</p>
              </div>
              <button onClick={() => setShowSocialModal(false)} className="p-2 rounded-xl bg-bg-tertiary text-text-muted hover:text-text-primary transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2 mb-5">
              {[
                { id: 'twitter', label: 'X' },
                { id: 'instagram', label: 'IG' },
                { id: 'tiktok', label: 'TikTok' },
                { id: 'facebook', label: 'FB' },
                { id: 'youtube', label: 'YT' },
              ].map((platform) => (
                <button
                  key={platform.id}
                  onClick={() => setSocialPlatform(platform.id)}
                  className={cn(
                    'py-2.5 rounded-xl text-xs font-bold border transition-all duration-200',
                    socialPlatform === platform.id
                      ? 'bg-accent-primary/20 border-accent-primary text-accent-primary scale-105'
                      : 'bg-bg-primary border-border text-text-muted hover:border-border-hover hover:text-text-secondary'
                  )}
                >
                  {platform.label}
                </button>
              ))}
            </div>

            {socialPlatform && (
              <>
                <input
                  type="text"
                  value={socialUsername}
                  onChange={(e) => setSocialUsername(e.target.value)}
                  placeholder={`Tu usuario en ${socialPlatform}`}
                  className="w-full rounded-xl bg-bg-primary border border-border p-3 text-sm text-text-primary placeholder:text-text-muted mb-4 focus:outline-none focus:ring-2 focus:ring-accent-primary/50 transition-shadow"
                  autoFocus
                />
                <div className="flex items-center justify-end mb-3">
                  <p className="text-[10px] text-pink-400 font-semibold">+150 pts</p>
                </div>
                <button
                  onClick={handleSocialFollow}
                  disabled={!rewardsAvailable || submitting || !socialUsername.trim()}
                  title={rewardsAvailable ? undefined : rewardsUnavailableText}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-accent-primary to-accent-premium text-white font-bold text-sm shadow-lg shadow-accent-primary/20 hover:brightness-110 transition-all disabled:opacity-40 active:scale-[0.98]"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Enviar'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Redeem Confirmation Modal ── */}
      {pendingRedeem && (
        <div
          onClick={() => !submitting && setPendingRedeem(null)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-bg-secondary rounded-t-3xl sm:rounded-2xl border border-border w-full max-w-md overflow-hidden animate-in slide-in-from-bottom"
            style={{ boxShadow: '0 40px 80px rgba(0,0,0,0.6), 0 0 60px rgba(255,107,53,0.15)' }}
          >
            <div
              className="relative p-6 border-b border-border/60"
              style={{ background: 'linear-gradient(135deg, rgba(255,107,53,0.15), transparent)' }}
            >
              <button
                onClick={() => !submitting && setPendingRedeem(null)}
                disabled={submitting}
                className="absolute top-4 right-4 w-8 h-8 rounded-lg bg-bg-primary/60 border border-border text-text-muted hover:text-text-primary flex items-center justify-center transition-colors disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-4">
                <div
                  className="w-16 h-16 rounded-2xl bg-gradient-to-br from-accent-primary to-accent-premium flex items-center justify-center shrink-0"
                  style={{ boxShadow: '0 0 40px rgba(255,107,53,0.35)' }}
                >
                  <Gift className="w-7 h-7 text-white" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-mono font-bold uppercase tracking-widest text-text-muted mb-0.5">
                    ESTACIÓN
                  </p>
                  <h3 className="text-lg font-black text-text-primary leading-tight truncate">
                    {pendingRedeem.name}
                  </h3>
                  {pendingRedeem.prizeName && (
                    <p className="text-xs text-text-muted truncate">{pendingRedeem.prizeName}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="p-6">
              <div className="text-center mb-5">
                <p className="text-[10px] font-mono font-bold uppercase tracking-widest text-text-muted mb-1">
                  TU PREMIO
                </p>
                <p className="text-4xl xs:text-5xl font-black tracking-tight leading-none gradient-text">
                  {pendingRedeem.prizeName || pendingRedeem.name}
                </p>
              </div>

              <div className="rounded-xl bg-bg-primary/60 border border-border p-4 mb-5 space-y-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-text-muted">Costo</span>
                  <span className="font-mono font-bold text-text-primary">
                    {pendingRedeem.pointsRequired.toLocaleString()} pts
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-text-muted">Balance actual</span>
                  <span className="font-mono font-bold text-text-primary">
                    {totalPoints.toLocaleString()} pts
                  </span>
                </div>
                <div className="h-px bg-border/60" />
                <div className="flex items-center justify-between text-sm">
                  <span className="text-text-muted">Balance después</span>
                  <span className="font-mono font-bold text-accent-primary">
                    {Math.max(0, totalPoints - pendingRedeem.pointsRequired).toLocaleString()} pts
                  </span>
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  onClick={() => setPendingRedeem(null)}
                  disabled={submitting}
                  className="flex-1 py-3 rounded-xl bg-bg-primary border border-border text-text-secondary font-bold text-sm hover:text-text-primary hover:border-border-hover transition-colors disabled:opacity-40"
                >
                  Cancelar
                </button>
                <button
                  onClick={confirmRedeem}
                  disabled={!rewardsAvailable || submitting}
                  title={rewardsAvailable ? undefined : rewardsUnavailableText}
                  className="flex-[2] py-3 rounded-xl bg-gradient-to-r from-accent-primary to-accent-premium text-white font-bold text-sm shadow-lg shadow-accent-primary/25 hover:brightness-110 transition-all active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Gift className="w-4 h-4" />
                      Canjear ahora
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  )
}

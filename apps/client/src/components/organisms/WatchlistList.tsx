'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import {
  Bell,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  Minus,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useWatchlist } from '@/contexts/WatchlistContext'
import type { WatchlistItem } from '@/services/watchlist'
import {
  formatPercent,
  groupByEvent,
  oddsMovement,
  parseTargetOdds,
  passedTargetNotice,
  selectionLabel,
  sportIcon,
  startsSoon,
  targetStatus,
  timeUntil,
  updatedAgo,
  upcomingCount,
} from '@/lib/watchlist'

/**
 * The user's watched odds: a summary (count against the limit, when alerts are sent),
 * upcoming events with each selection's price movement and target, and the events
 * that finished in the last 24 hours. Used by /watchlist and the profile's "Mis Cuotas" tab.
 */
export function WatchlistList({ onExplore }: { onExplore: () => void }) {
  const { items, finished, loading, loaded, failed, limit, alertThreshold, refetch } = useWatchlist()

  // The list never loaded: an error, not "0/10" and the empty state, which would be wrong.
  // It stays up during retries (the button shows the retry) instead of flashing the skeleton.
  if (!loaded && failed) {
    return <LoadError retrying={loading} onRetry={() => void refetch()} />
  }

  // Skeleton until the first answer: otherwise "0/10" and the empty state flash before the data.
  if (!loaded || (loading && items.length === 0 && finished.length === 0)) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Cargando tus cuotas">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-28 bg-bg-secondary rounded-2xl animate-pulse border border-border" />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <Summary count={upcomingCount(items)} limit={limit} alertThreshold={alertThreshold} />

      {items.length === 0 ? (
        <EmptyState onExplore={onExplore} />
      ) : (
        groupByEvent(items).map(([eventId, eventItems]) => (
          <EventGroup key={eventId} eventId={eventId} items={eventItems} />
        ))
      )}

      {finished.length > 0 && <FinishedSection finished={finished} />}
    </div>
  )
}

function Summary({ count, limit, alertThreshold }: { count: number; limit: number; alertThreshold: number }) {
  const full = count >= limit
  return (
    <div className="rounded-2xl border border-border bg-bg-secondary px-4 py-3 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-text-primary">
          <span className={cn('font-mono', full ? 'text-accent-danger' : 'text-accent-primary')}>
            {count}/{limit}
          </span>{' '}
          en seguimiento
        </p>
        {full && <span className="text-xs text-accent-danger">Límite alcanzado</span>}
      </div>
      {/* The bar is decorative; the count above says the same. */}
      <div className="h-1.5 rounded-full bg-bg-tertiary overflow-hidden" aria-hidden="true">
        <div
          className={cn('h-full rounded-full transition-all', full ? 'bg-accent-danger' : 'bg-accent-primary')}
          style={{ width: `${Math.min(100, (count / Math.max(limit, 1)) * 100)}%` }}
        />
      </div>
      <p className="flex items-start gap-1.5 text-xs text-text-secondary leading-relaxed">
        <Bell className="w-3.5 h-3.5 mt-0.5 shrink-0 text-accent-primary" aria-hidden="true" />
        <span>
          Te avisamos cuando una cuota se mueve {alertThreshold.toFixed(2)} o más, o llega a tu objetivo: en la app
          si estás conectado, si no por email.
        </span>
      </p>
    </div>
  )
}

function LoadError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center py-14 text-center">
      <h2 className="text-lg font-bold text-text-primary mb-2">No pudimos cargar tus cuotas</h2>
      <p className="text-sm text-text-secondary max-w-xs mb-6 leading-relaxed">
        Revisa tu conexión e inténtalo de nuevo.
      </p>
      <button
        onClick={onRetry}
        disabled={retrying}
        className="px-5 py-2.5 bg-accent-primary text-white rounded-xl text-sm font-semibold hover:bg-accent-primary-hover active:scale-[0.98] transition-all disabled:opacity-60 disabled:pointer-events-none"
      >
        {retrying ? 'Reintentando…' : 'Reintentar'}
      </button>
    </div>
  )
}

function EmptyState({ onExplore }: { onExplore: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-14 text-center">
      <div className="w-16 h-16 rounded-2xl bg-accent-primary/10 border border-accent-primary/20 flex items-center justify-center mb-4">
        <Eye className="w-8 h-8 text-accent-primary/60" aria-hidden="true" />
      </div>
      <h2 className="text-lg font-bold text-text-primary mb-2">Sin cuotas en seguimiento</h2>
      <p className="text-sm text-text-secondary max-w-xs mb-6 leading-relaxed">
        Toca el icono <Eye className="w-3.5 h-3.5 inline-block mx-0.5 -mt-0.5" aria-label="del ojo" /> en cualquier
        cuota para recibir alertas cuando se mueva.
      </p>
      <button
        onClick={onExplore}
        className="px-5 py-2.5 bg-accent-primary text-white rounded-xl text-sm font-semibold hover:bg-accent-primary-hover active:scale-[0.98] transition-all"
      >
        Explorar eventos
      </button>
    </div>
  )
}

function EventGroup({ eventId, items }: { eventId: string; items: WatchlistItem[] }) {
  const first = items[0]
  const start = new Date(first.startTime)
  const soon = startsSoon(start)

  return (
    <section
      aria-label={first.eventName}
      className="relative bg-bg-secondary rounded-2xl border border-border overflow-hidden"
    >
      <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-3">
        <Link href={`/event/${eventId}`} className="flex items-center gap-2.5 min-w-0 group">
          <div className="w-8 h-8 rounded-lg bg-bg-tertiary flex items-center justify-center shrink-0" aria-hidden="true">
            <span className="text-base">{sportIcon(first.sportCode)}</span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-primary truncate group-hover:text-accent-primary transition-colors">
              {first.eventName}
            </p>
            <p className="text-xs text-text-secondary mt-0.5">
              {start.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })}
              {' · '}
              {start.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
        </Link>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={cn(
              'px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider border',
              soon
                ? 'bg-accent-primary/10 text-accent-primary border-accent-primary/30'
                : 'bg-accent-success/10 text-accent-success border-accent-success/20'
            )}
            title={soon ? 'Empieza pronto' : 'Tiempo para el inicio'}
          >
            {/* On phones the colour alone marks it, so the event name keeps its room. */}
            {soon && <span className="hidden sm:inline">Pronto · </span>}
            {soon && <span className="sr-only sm:hidden">Pronto: </span>}
            {timeUntil(start)}
          </span>
          <Link
            href={`/event/${eventId}`}
            className="p-1.5 rounded-lg hover:bg-bg-tertiary transition-colors"
            aria-label={`Abrir ${first.eventName}`}
          >
            <ExternalLink className="w-3.5 h-3.5 text-text-secondary" aria-hidden="true" />
          </Link>
        </div>
      </div>

      <ul className="px-3 pb-3 space-y-1.5">
        {items.map(item => (
          <SelectionRow key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}

function SelectionRow({ item }: { item: WatchlistItem }) {
  const { removeWatch } = useWatchlist()
  const pending = item.id.startsWith('pending:')
  const movement = oddsMovement(item.initialOdds, item.currentOdds)
  const label = selectionLabel(item.selectionName)

  return (
    <li
      className={cn(
        'px-3 py-2.5 bg-bg-tertiary/60 rounded-xl border border-border/40',
        pending && 'opacity-60'
      )}
    >
      <div className="flex items-start gap-2.5">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-text-primary truncate">{label}</p>
          <OddsLine item={item} />
        </div>
        <button
          onClick={() => removeWatch(item.eventId, item.selectionName)}
          disabled={pending}
          className="p-2 -mr-1 rounded-lg text-text-secondary hover:text-red-400 hover:bg-red-500/10 transition-all active:scale-90 shrink-0 disabled:opacity-40"
          aria-label={`Dejar de seguir ${label}`}
          title="Dejar de seguir"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
        <TargetEditor item={item} disabled={pending} />
        {item.snapshotAt ? (
          <span className="text-[11px] text-text-secondary">Actualizado {updatedAgo(item.snapshotAt)}</span>
        ) : (
          !movement && <span className="text-[11px] text-text-secondary">Sin movimiento aún</span>
        )}
      </div>
    </li>
  )
}

function OddsLine({ item }: { item: WatchlistItem }) {
  const movement = oddsMovement(item.initialOdds, item.currentOdds)
  const showCurrent = movement && movement.direction !== 'flat'
  const Icon = !movement || movement.direction === 'flat' ? Minus : movement.direction === 'up' ? TrendingUp : TrendingDown

  return (
    <div className="flex items-center gap-1.5 mt-1 flex-wrap text-xs">
      <span className="font-mono text-text-secondary" title="Cuota cuando empezaste a seguirla">
        {item.initialOdds.toFixed(2)}
      </span>
      {showCurrent && (
        <>
          <span className="text-text-secondary" aria-hidden="true">→</span>
          <span className="font-mono font-bold text-text-primary" title="Cuota actual">
            {item.currentOdds!.toFixed(2)}
          </span>
        </>
      )}
      {movement && (
        <span
          className={cn(
            'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-semibold',
            movement.direction === 'up' && 'bg-accent-success/10 text-accent-success',
            movement.direction === 'down' && 'bg-accent-danger/10 text-accent-danger',
            movement.direction === 'flat' && 'bg-bg-elevated text-text-secondary'
          )}
          aria-label={
            movement.direction === 'flat'
              ? 'Sin cambios'
              : `${movement.direction === 'up' ? 'Subió' : 'Bajó'} ${formatPercent(movement.changePercent)}`
          }
        >
          <Icon className="w-3 h-3" aria-hidden="true" />
          {movement.direction === 'flat' ? 'Sin cambios' : formatPercent(movement.changePercent)}
        </span>
      )}
    </div>
  )
}

function TargetEditor({ item, disabled }: { item: WatchlistItem; disabled: boolean }) {
  const { setTarget } = useWatchlist()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // A target the price already passed is saved only after the user has read why it
  // won't alert right away: `notice` holds that text, `confirmed` the value it was for.
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<number | null>(null)
  const status = targetStatus(item.initialOdds, item.currentOdds, item.targetOdds)
  const inputId = `target-${item.id}`

  const open = () => {
    setValue(item.targetOdds ? item.targetOdds.toFixed(2) : '')
    setError(null)
    setNotice(null)
    setConfirmed(null)
    setEditing(true)
  }

  const save = async (target: number | null) => {
    setSaving(true)
    const saved = await setTarget(item.eventId, item.selectionName, target)
    setSaving(false)
    if (saved) setEditing(false)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = parseTargetOdds(value)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    if (parsed.value === (item.targetOdds ?? null)) {
      setEditing(false)
      return
    }
    if (parsed.value !== null && confirmed !== parsed.value) {
      const passed = passedTargetNotice(item.initialOdds, item.currentOdds, parsed.value)
      if (passed) {
        setNotice(passed)
        setConfirmed(parsed.value)
        return
      }
    }
    void save(parsed.value)
  }

  if (!editing) {
    return (
      <button
        onClick={open}
        disabled={disabled}
        className={cn(
          'inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border transition-colors disabled:opacity-40',
          item.targetOdds
            ? status === 'reached'
              ? 'bg-accent-success/15 text-accent-success border-accent-success/30'
              : 'bg-accent-primary/10 text-accent-primary border-accent-primary/20 hover:bg-accent-primary/20'
            : 'text-text-secondary border-dashed border-border hover:text-text-primary hover:border-text-secondary'
        )}
        aria-label={
          item.targetOdds
            ? `Objetivo ${item.targetOdds.toFixed(2)}${status === 'reached' ? ', alcanzado' : ''}. Cambiar objetivo`
            : 'Poner cuota objetivo'
        }
      >
        <Target className="w-3 h-3" aria-hidden="true" />
        {item.targetOdds
          ? `Objetivo ${item.targetOdds.toFixed(2)}${status === 'reached' ? ' ✓' : ''}`
          : 'Avísame en una cuota'}
      </button>
    )
  }

  return (
    <form onSubmit={submit} className="flex items-center gap-1.5 flex-wrap">
      <label htmlFor={inputId} className="text-xs text-text-secondary">
        Avísame en
      </label>
      <input
        id={inputId}
        autoFocus
        inputMode="decimal"
        placeholder={(item.currentOdds ?? item.initialOdds).toFixed(2)}
        value={value}
        onChange={e => {
          setValue(e.target.value)
          setError(null)
          setNotice(null)
          setConfirmed(null)
        }}
        onKeyDown={e => e.key === 'Escape' && setEditing(false)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : notice ? `${inputId}-notice` : undefined}
        // 16px on phones so iOS doesn't zoom the page when the field gets focus.
        className="w-20 px-2 py-1 rounded-md bg-bg-elevated border border-border text-base sm:text-sm font-mono text-text-primary focus:outline-none focus:border-accent-primary"
      />
      <button
        type="submit"
        disabled={saving}
        className="p-1.5 rounded-md bg-accent-primary text-white disabled:opacity-50"
        aria-label={notice ? 'Guardar objetivo de todos modos' : 'Guardar objetivo'}
      >
        <Check className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      {item.targetOdds && (
        <button
          type="button"
          disabled={saving}
          onClick={() => save(null)}
          className="px-2 py-1 rounded-md text-xs text-text-secondary hover:text-accent-danger disabled:opacity-50"
        >
          Quitar
        </button>
      )}
      <button
        type="button"
        onClick={() => setEditing(false)}
        className="p-1.5 rounded-md text-text-secondary hover:text-text-primary"
        aria-label="Cancelar"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      {notice && !error && (
        <p id={`${inputId}-notice`} role="status" className="basis-full text-xs text-text-secondary">
          {notice} Toca <Check className="w-3 h-3 inline-block -mt-0.5" aria-label="guardar" /> otra vez para guardarlo.
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} role="alert" className="basis-full text-xs text-accent-danger">
          {error}
        </p>
      )}
    </form>
  )
}

function FinishedSection({ finished }: { finished: WatchlistItem[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="pt-3">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls="watchlist-finished"
        className="w-full flex items-center gap-3 py-2 text-xs font-semibold text-text-secondary uppercase tracking-widest hover:text-text-primary"
      >
        <span className="h-px flex-1 bg-border" />
        Finalizados (últimas 24 h) · {finished.length}
        <ChevronDown className={cn('w-4 h-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
        <span className="h-px flex-1 bg-border" />
      </button>

      {open && (
        <div id="watchlist-finished" className="space-y-2 mt-2">
          {groupByEvent(finished).map(([eventId, eventItems]) => (
            <section
              key={eventId}
              aria-label={eventItems[0].eventName}
              className="bg-bg-secondary/60 rounded-2xl border border-border/60 px-4 py-3"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <p className="text-xs font-medium text-text-secondary truncate">
                  <span aria-hidden="true">{sportIcon(eventItems[0].sportCode)} </span>
                  {eventItems[0].eventName}
                </p>
                <span className="shrink-0 px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wider bg-bg-tertiary text-text-secondary">
                  Finalizado
                </span>
              </div>
              <ul className="space-y-1">
                {eventItems.map(item => (
                  <li key={item.id} className="flex items-center justify-between text-xs text-text-secondary">
                    <span className="truncate">{selectionLabel(item.selectionName)}</span>
                    <span className="font-mono">{item.initialOdds.toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

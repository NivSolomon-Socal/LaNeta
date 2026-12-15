import { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { BarChart3, Users, Gift, ArrowRight, Heart, MessageCircle } from 'lucide-react'
import { getTeamLogo } from '@/utils/teamLogoResolver'
import { getLeagueImage } from '@/utils/leagueImages'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://app.laneta.ai'
const ORGANIC_LINK = process.env.NEXT_PUBLIC_LA_NETA_ORGANIC_LINK

interface CommentData {
  id: string
  eventId: string
  eventName: string
  eventLeague: string
  eventDate: string | null
  content: string
  likesCount: number
  repliesCount: number
  createdAt: string
  user: {
    id: string
    firstName: string
    lastName: string
    imageUrl: string
  }
}

interface MarketSelection {
  seln_id: string
  name: string
  Price: { dec_prc: string }
}

interface MarketData {
  homeTeam: string
  awayTeam: string
  selections: MarketSelection[]
  isLive: boolean
}

async function getComment(id: string): Promise<CommentData | null> {
  try {
    const res = await fetch(`${API_URL}/api/comments/${id}`, {
      next: { revalidate: 60 },
    })
    if (!res.ok) return null
    const json = await res.json()
    if (!json.success) return null
    return json.data
  } catch {
    return null
  }
}

async function getEventMarket(eventId: string): Promise<MarketData | null> {
  try {
    const res = await fetch(`${API_URL}/api/sports/event/${eventId}/markets`, {
      next: { revalidate: 180 },
    })
    if (!res.ok) return null
    const json = await res.json()
    if (!json.success || !json.data?.Sport?.SBClass) return null

    const sport = json.data.Sport
    const sbClasses = Array.isArray(sport.SBClass) ? sport.SBClass : [sport.SBClass]

    for (const sbClass of sbClasses) {
      if (!sbClass.SBType) continue
      const sbTypes = Array.isArray(sbClass.SBType) ? sbClass.SBType : [sbClass.SBType]
      for (const sbType of sbTypes) {
        if (!sbType.Ev) continue
        const events = Array.isArray(sbType.Ev) ? sbType.Ev : [sbType.Ev]
        const event = events[0]
        if (!event) continue

        let homeTeam = ''
        let awayTeam = ''
        if (event.Teams?.Team) {
          const teams = Array.isArray(event.Teams.Team) ? event.Teams.Team : [event.Teams.Team]
          homeTeam = teams.find((t: any) => t.team_order === '0')?.name || teams[0]?.name || ''
          awayTeam = teams.find((t: any) => t.team_order === '1')?.name || teams[1]?.name || ''
        } else {
          const parts = (event.name || '').split(/\s*[-]\s*/)
          homeTeam = parts[0]?.trim() || ''
          awayTeam = parts[1]?.trim() || ''
        }

        const mkts = event.Mkt ? (Array.isArray(event.Mkt) ? event.Mkt : [event.Mkt]) : []
        const heroMkt = mkts.find((m: any) => m.Seln)
        const selections = heroMkt
          ? (Array.isArray(heroMkt.Seln) ? heroMkt.Seln : [heroMkt.Seln])
              .filter((s: any) => s.Price?.dec_prc)
              .slice(0, 3)
          : []

        return {
          homeTeam,
          awayTeam,
          selections,
          isLive: event.inplay_now === 'Y' || event.status === 'I',
        }
      }
    }
    return null
  } catch {
    return null
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const comment = await getComment(id)

  if (!comment) {
    return { title: 'Comentario no encontrado — LA NETA' }
  }

  const title = `${comment.user.firstName} sobre ${comment.eventName || 'un evento'} — LA NETA`
  const description = comment.content.slice(0, 160)

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'article',
      siteName: 'LA NETA',
      images: [
        {
          url: `${BASE_URL}/api/og/comment/${id}`,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [`${BASE_URL}/api/og/comment/${id}`],
    },
  }
}

function formatDate(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('es-MX', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return ''
  }
}

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000)
  if (seconds < 60) return 'ahora'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `hace ${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `hace ${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `hace ${days}d`
  return formatDate(dateStr)
}

function ValueProp({
  icon: Icon,
  title,
  desc,
}: {
  icon: typeof BarChart3
  title: string
  desc: string
}) {
  return (
    <div className="flex gap-3 items-start">
      <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-accent-primary/15 to-accent-premium/15 border border-accent-primary/25 flex items-center justify-center flex-shrink-0">
        <Icon className="h-4 w-4 text-accent-primary" strokeWidth={2.25} />
      </div>
      <div className="flex-1 min-w-0 pt-0.5">
        <div className="text-[14px] font-semibold text-text-primary">{title}</div>
        <div className="text-[12.5px] text-text-secondary leading-snug">{desc}</div>
      </div>
    </div>
  )
}

export default async function CommentPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const comment = await getComment(id)
  if (!comment) notFound()

  const market = await getEventMarket(comment.eventId)
  const leagueImg = comment.eventLeague ? getLeagueImage(comment.eventLeague) : null

  const homeTeam = market?.homeTeam || comment.eventName.split(/[-]/)[0]?.trim() || ''
  const awayTeam = market?.awayTeam || comment.eventName.split(/[-]/)[1]?.trim() || ''
  const homeLogo = homeTeam ? getTeamLogo(homeTeam, comment.eventLeague) : null
  const awayLogo = awayTeam ? getTeamLogo(awayTeam, comment.eventLeague) : null

  return (
    <div className="min-h-screen bg-bg-primary text-text-primary">
      {/* Subtle gradient glow behind the hero */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-[380px] bg-[radial-gradient(ellipse_at_top,_rgba(255,107,53,0.12),_transparent_60%)]" />

      <header className="relative px-4 xs:px-6 py-5">
        <div className="max-w-xl mx-auto">
          <Link href="/" className="inline-block">
            <span className="text-xl font-display font-bold gradient-text">
              LA NETA
            </span>
          </Link>
        </div>
      </header>

      <main className="relative px-4 xs:px-6 pb-16">
        <div className="max-w-xl mx-auto">

          {/* ── Event card: league meta + matchup ── */}
          {comment.eventName && (
            <div className="mb-7 rounded-xl border border-border bg-bg-secondary overflow-hidden">
              {/* Meta bar */}
              <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-bg-primary">
                {leagueImg && (
                  <img src={leagueImg} alt="" className="h-4 w-4 object-contain opacity-70" />
                )}
                <span className="text-[11px] text-text-secondary font-semibold uppercase tracking-wider">
                  {comment.eventLeague}
                </span>
                {market?.isLive ? (
                  <span className="ml-auto flex-shrink-0 flex items-center gap-1.5 text-[10px] font-bold text-accent-danger uppercase tracking-wider">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-danger animate-pulse" />
                    En vivo
                  </span>
                ) : comment.eventDate ? (
                  <span className="ml-auto flex-shrink-0 text-[11px] text-text-muted">
                    {formatDate(comment.eventDate)}
                  </span>
                ) : null}
              </div>

              {/* Matchup */}
              <div className="flex items-center gap-3 px-4 py-4">
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <div className="h-10 w-10 rounded-lg bg-bg-tertiary border border-border-hover flex items-center justify-center overflow-hidden flex-shrink-0">
                    {homeLogo ? (
                      <img src={homeLogo} alt={homeTeam} className="h-7 w-7 object-contain" />
                    ) : (
                      <span className="text-sm font-bold text-text-muted">
                        {(homeTeam || '?').charAt(0)}
                      </span>
                    )}
                  </div>
                  <span className="text-[13px] font-medium text-text-primary truncate">
                    {homeTeam}
                  </span>
                </div>

                <span className="text-[11px] font-bold text-text-muted flex-shrink-0">VS</span>

                <div className="flex items-center gap-2.5 flex-1 min-w-0 justify-end">
                  <span className="text-[13px] font-medium text-text-primary truncate text-right">
                    {awayTeam}
                  </span>
                  <div className="h-10 w-10 rounded-lg bg-bg-tertiary border border-border-hover flex items-center justify-center overflow-hidden flex-shrink-0">
                    {awayLogo ? (
                      <img src={awayLogo} alt={awayTeam} className="h-7 w-7 object-contain" />
                    ) : (
                      <span className="text-sm font-bold text-text-muted">
                        {(awayTeam || '?').charAt(0)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── Hero pull-quote ── */}
          <div className="relative mb-6">
            <span
              aria-hidden
              className="absolute -top-10 -left-3 text-[140px] leading-none font-serif text-accent-primary/20 select-none pointer-events-none"
            >
              “
            </span>
            <p className="relative text-[22px] xs:text-[28px] leading-[1.4] font-medium text-text-primary whitespace-pre-wrap break-words">
              {comment.content}
            </p>
          </div>

          {/* ── Author + engagement ── */}
          <div className="flex items-center gap-3 mb-10">
            <img
              src={comment.user.imageUrl || '/default-avatar.png'}
              alt={comment.user.firstName}
              className="h-10 w-10 rounded-full object-cover ring-2 ring-border"
            />
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-semibold text-text-primary truncate">
                {comment.user.firstName} {comment.user.lastName?.[0]}.
              </div>
              <div className="text-[12px] text-text-tertiary flex items-center gap-3">
                <span>{timeAgo(comment.createdAt)}</span>
                {comment.likesCount > 0 && (
                  <span className="flex items-center gap-1">
                    <Heart className="h-3 w-3 text-accent-danger/80 fill-accent-danger/80" />
                    {comment.likesCount}
                  </span>
                )}
                {comment.repliesCount > 0 && (
                  <span className="flex items-center gap-1">
                    <MessageCircle className="h-3 w-3" />
                    {comment.repliesCount}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* ── Conversion section ── */}
          <div className="relative rounded-2xl border border-border bg-gradient-to-b from-bg-secondary to-bg-primary p-6 xs:p-7 overflow-hidden">
            <div className="absolute -top-16 -right-16 h-40 w-40 rounded-full bg-accent-primary/10 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-16 h-40 w-40 rounded-full bg-accent-premium/10 blur-3xl pointer-events-none" />

            <div className="relative">
              <div className="text-center mb-7">
                <h2 className="text-[22px] xs:text-[26px] font-display font-bold text-text-primary leading-tight mb-2">
                  Únete a <span className="gradient-text">LA NETA</span>
                </h2>
                <p className="text-[13.5px] text-text-secondary">
                  El comparador #1 de cuotas deportivas en México
                </p>
              </div>

              <div className="space-y-4 mb-7">
                <ValueProp
                  icon={BarChart3}
                  title="Compara 8 casas en segundos"
                  desc="Caliente, Codere, Betway, bet365 y más — todas en un lugar"
                />
                <ValueProp
                  icon={Users}
                  title="Comunidad de apostadores"
                  desc="Lee picks y análisis de miembros reales, como el de arriba"
                />
                <ValueProp
                  icon={Gift}
                  title="Gana puntos y recompensas"
                  desc="Por comparar cuotas, comentar y compartir tus picks"
                />
              </div>

              <div className="space-y-2.5">
                <a
                  href={ORGANIC_LINK}
                  className="group flex items-center justify-center gap-2 w-full py-4 rounded-xl font-semibold text-[15px] text-white transition-all active:scale-[0.98] bg-gradient-to-r from-accent-primary to-accent-premium shadow-lg shadow-accent-primary/25 hover:shadow-accent-primary/40"
                >
                  Crear cuenta gratis
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </a>
                <Link
                  href={`/event/${comment.eventId}`}
                  className="flex items-center justify-center gap-2 w-full py-3 rounded-xl text-[13.5px] text-text-secondary hover:text-text-primary border border-border hover:border-border-hover hover:bg-bg-tertiary transition-all"
                >
                  Ver evento primero
                </Link>
              </div>

              <p className="text-center text-[11px] text-text-muted pt-4">
                Gratis · Sin tarjeta · Sin spam
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}

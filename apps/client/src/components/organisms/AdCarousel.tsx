'use client'

import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselDots,
} from '@/components/atoms/Carousel'
import Autoplay from 'embla-carousel-autoplay'

import { useTrackingParams } from '@/hooks/useTrackingParams'

const baseUrl = process.env.NEXT_PUBLIC_CALIENTE_BASE_URL
const winnerTrackingUrl = process.env.NEXT_PUBLIC_WINNER_TRACKING_URL || 'https://www.winner.mx'

function CalienteAd({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="block group h-full"
    >
      <div className="relative overflow-hidden rounded-2xl h-full bg-[#1a0000] shadow-2xl hover:shadow-[0_0_60px_rgba(255,0,0,0.2)] transition-all duration-500 border border-red-900/40">
        {/* Layered background */}
        <div className="absolute inset-0 bg-gradient-to-br from-[#FF0000]/20 via-transparent to-[#FF6B00]/10" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(255,200,0,0.12)_0%,_transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,_rgba(255,0,0,0.15)_0%,_transparent_60%)]" />

        {/* Subtle grid pattern */}
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
        />

        {/* Shimmer on hover */}
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.06] to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000 ease-in-out" />

        {/* Decorative flame accent */}
        <div className="absolute -top-10 -right-10 w-40 h-40 bg-gradient-to-bl from-orange-500/20 to-transparent rounded-full blur-3xl" />
        <div className="absolute -bottom-6 -left-6 w-32 h-32 bg-gradient-to-tr from-red-600/20 to-transparent rounded-full blur-2xl" />

        <div className="relative flex flex-col lg:flex-row items-center justify-between gap-4 xs:gap-6 p-4 xs:p-6 md:p-10">
          <div className="text-center lg:text-left flex-1 min-w-0">
            {/* Brand tag */}
            <div className="inline-flex items-center gap-1.5 xs:gap-2 px-2.5 xs:px-3 py-1 xs:py-1.5 bg-red-600/30 backdrop-blur-sm text-red-300 rounded-full text-[10px] xs:text-xs font-semibold mb-3 xs:mb-4 border border-red-500/20">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-400" />
              </span>
              PATROCINADOR OFICIAL
            </div>

            <h3 className="text-xl xs:text-2xl sm:text-3xl md:text-4xl font-black text-white mb-2 leading-tight">
              Apuesta con{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-yellow-300 via-orange-400 to-red-500">
                Caliente
              </span>
            </h3>

            {/* Bonus highlight */}
            <div className="inline-flex items-baseline gap-1.5 xs:gap-2 bg-white/[0.06] backdrop-blur-sm rounded-lg xs:rounded-xl px-3 xs:px-5 py-2 xs:py-3 mb-3 xs:mb-4 border border-white/[0.08]">
              <span className="text-yellow-400 text-lg xs:text-2xl md:text-3xl font-black tracking-tight">
                $1,000 MXN
              </span>
              <span className="text-white/60 text-xs xs:text-sm">de bono</span>
            </div>

            <p className="text-white/50 text-xs xs:text-sm max-w-md hidden xs:block">
              La casa de apuestas #1 en Mexico. Mejores cuotas, pagos instantaneos.
            </p>

            {/* Trust row */}
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 xs:gap-3 mt-2 xs:mt-3 text-white/40 text-[10px] xs:text-xs">
              <span className="flex items-center gap-1">
                <span className="text-yellow-400/80">★★★★★</span> 4.8
              </span>
              <span className="w-px h-3 bg-white/10" />
              <span>🔒 Seguro</span>
              <span className="w-px h-3 bg-white/10 hidden xs:block" />
              <span className="hidden xs:inline">⚡ Pagos rapidos</span>
            </div>
          </div>

          {/* CTA */}
          <div className="shrink-0 flex flex-col items-center gap-1.5 xs:gap-2 w-full xs:w-auto">
            <span className="inline-flex items-center justify-center gap-2 w-full xs:w-auto px-5 xs:px-8 py-3 xs:py-4 bg-gradient-to-r from-yellow-400 to-orange-500 text-black font-bold text-sm xs:text-base rounded-xl group-hover:from-yellow-300 group-hover:to-orange-400 group-hover:scale-105 transition-all duration-300 shadow-lg shadow-yellow-500/20">
              Registrarme Ahora
              <svg
                className="w-4 h-4 xs:w-5 xs:h-5 group-hover:translate-x-1 transition-transform duration-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M13 7l5 5m0 0l-5 5m5-5H6"
                />
              </svg>
            </span>
            <span className="text-white/30 text-[10px]">
              +18 | Juega responsablemente
            </span>
          </div>
        </div>
      </div>
    </a>
  )
}

function WinnerAd({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="block group h-full"
    >
      <div className="relative overflow-hidden rounded-2xl h-full bg-[#0a0a1a] shadow-2xl hover:shadow-[0_0_60px_rgba(0,200,150,0.15)] transition-all duration-500 border border-emerald-900/40">
        {/* Layered background */}
        <div className="absolute inset-0 bg-gradient-to-br from-emerald-600/15 via-transparent to-cyan-500/10" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(16,185,129,0.12)_0%,_transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,_rgba(6,182,212,0.1)_0%,_transparent_60%)]" />

        {/* Subtle grid pattern */}
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.1) 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
        />

        {/* Shimmer on hover */}
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.06] to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000 ease-in-out" />

        {/* Decorative accents */}
        <div className="absolute -top-10 -left-10 w-40 h-40 bg-gradient-to-br from-emerald-500/15 to-transparent rounded-full blur-3xl" />
        <div className="absolute -bottom-6 -right-6 w-32 h-32 bg-gradient-to-tl from-cyan-500/15 to-transparent rounded-full blur-2xl" />

        <div className="relative flex flex-col lg:flex-row items-center justify-between gap-4 xs:gap-6 p-4 xs:p-6 md:p-10">
          <div className="text-center lg:text-left flex-1 min-w-0">
            {/* Brand tag */}
            <div className="inline-flex items-center gap-1.5 xs:gap-2 px-2.5 xs:px-3 py-1 xs:py-1.5 bg-emerald-600/25 backdrop-blur-sm text-emerald-300 rounded-full text-[10px] xs:text-xs font-semibold mb-3 xs:mb-4 border border-emerald-500/20">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
              </span>
              NUEVO EN MEXICO
            </div>

            <h3 className="text-xl xs:text-2xl sm:text-3xl md:text-4xl font-black text-white mb-2 leading-tight">
              Apuesta con{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 via-green-400 to-cyan-400">
                Winner
              </span>
            </h3>

            {/* Bonus highlight */}
            <div className="inline-flex items-baseline gap-1.5 xs:gap-2 bg-white/[0.06] backdrop-blur-sm rounded-lg xs:rounded-xl px-3 xs:px-5 py-2 xs:py-3 mb-3 xs:mb-4 border border-white/[0.08]">
              <span className="text-emerald-400 text-lg xs:text-2xl md:text-3xl font-black tracking-tight">
                100% BONO
              </span>
              <span className="text-white/60 text-xs xs:text-sm">primer deposito</span>
            </div>

            <p className="text-white/50 text-xs xs:text-sm max-w-md hidden xs:block">
              La nueva casa de apuestas que esta cambiando el juego en Mexico.
            </p>

            {/* Trust row */}
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 xs:gap-3 mt-2 xs:mt-3 text-white/40 text-[10px] xs:text-xs">
              <span className="flex items-center gap-1">
                <span className="text-emerald-400/80">★★★★★</span> 4.9
              </span>
              <span className="w-px h-3 bg-white/10" />
              <span>🏆 Mejor bono</span>
              <span className="w-px h-3 bg-white/10 hidden xs:block" />
              <span className="hidden xs:inline">💳 Depositos SPEI</span>
            </div>
          </div>

          {/* CTA */}
          <div className="shrink-0 flex flex-col items-center gap-1.5 xs:gap-2 w-full xs:w-auto">
            <span className="inline-flex items-center justify-center gap-2 w-full xs:w-auto px-5 xs:px-8 py-3 xs:py-4 bg-gradient-to-r from-emerald-400 to-cyan-500 text-black font-bold text-sm xs:text-base rounded-xl group-hover:from-emerald-300 group-hover:to-cyan-400 group-hover:scale-105 transition-all duration-300 shadow-lg shadow-emerald-500/20">
              Unirme a Winner
              <svg
                className="w-4 h-4 xs:w-5 xs:h-5 group-hover:translate-x-1 transition-transform duration-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M13 7l5 5m0 0l-5 5m5-5H6"
                />
              </svg>
            </span>
            <span className="text-white/30 text-[10px]">
              +18 | Juega responsablemente
            </span>
          </div>
        </div>
      </div>
    </a>
  )
}

export function AdCarousel() {
  const { appendTrackingParams } = useTrackingParams()

  return (
    <Carousel
      opts={{
        align: 'start',
        loop: true,
      }}
      plugins={[
        Autoplay({
          delay: 6000,
          stopOnInteraction: true,
        }),
      ]}
      className="w-full"
    >
      <CarouselContent className="-ml-4">
        <CarouselItem className="pl-4 basis-full">
          <CalienteAd href={appendTrackingParams(baseUrl || '')} />
        </CarouselItem>
        <CarouselItem className="pl-4 basis-full">
          <WinnerAd href={appendTrackingParams(winnerTrackingUrl)} />
        </CarouselItem>
      </CarouselContent>
      <CarouselDots className="mt-4" />
    </Carousel>
  )
}

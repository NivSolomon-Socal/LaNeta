import { SignUp } from '@clerk/nextjs'
import Link from 'next/link'
import { BarChart3, Zap, Shield } from 'lucide-react'
import { CaptureRefCode } from '@/components/atoms/CaptureRefCode'
import { Suspense } from 'react'

export const dynamic = 'force-dynamic'

export default function SignUpPage() {
  return (
    <div className="min-h-screen bg-[#050505] relative overflow-hidden">
      <Suspense><CaptureRefCode /></Suspense>
      {/* Animated gradient mesh background */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-[-20%] left-[-10%] w-[60%] h-[60%] bg-[#FF6B35]/[0.12] rounded-full blur-[140px] animate-drift-1" />
        <div className="absolute bottom-[-15%] right-[-10%] w-[50%] h-[50%] bg-[#CF3E81]/[0.12] rounded-full blur-[140px] animate-drift-2" />
        <div className="absolute top-[30%] left-[55%] w-[35%] h-[35%] bg-[#2DD4A0]/[0.06] rounded-full blur-[120px] animate-drift-3" />
      </div>

      {/* Grain texture overlay */}
      <div
        className="absolute inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
          backgroundSize: '128px 128px',
        }}
      />

      {/* Diagonal accent lines */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-[18%] w-px h-[200%] bg-gradient-to-b from-transparent via-[#FF6B35]/20 to-transparent rotate-[22deg] origin-top" />
        <div className="absolute top-0 left-[82%] w-px h-[200%] bg-gradient-to-b from-transparent via-[#CF3E81]/15 to-transparent rotate-[-18deg] origin-top" />
        <div className="absolute top-0 left-[50%] w-px h-[200%] bg-gradient-to-b from-transparent via-white/[0.04] to-transparent rotate-[35deg] origin-top" />
      </div>

      {/* Floating sport icons */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
        <span className="absolute text-4xl opacity-[0.08] animate-float-1" style={{ top: '8%', left: '4%' }}>⚽</span>
        <span className="absolute text-3xl opacity-[0.06] animate-float-2" style={{ top: '15%', right: '7%', animationDelay: '1s' }}>🏀</span>
        <span className="absolute text-4xl opacity-[0.07] animate-float-3" style={{ top: '55%', left: '2%', animationDelay: '2s' }}>🎾</span>
        <span className="absolute text-3xl opacity-[0.06] animate-float-1" style={{ bottom: '12%', right: '4%', animationDelay: '3s' }}>🏈</span>
        <span className="absolute text-2xl opacity-[0.05] animate-float-2" style={{ top: '40%', right: '12%', animationDelay: '0.5s' }}>🥊</span>
        <span className="absolute text-2xl opacity-[0.05] animate-float-3" style={{ bottom: '25%', left: '10%', animationDelay: '1.5s' }}>⚽</span>
      </div>

      {/* Top ticker bar */}
      <div className="relative z-10 border-b border-white/[0.06] bg-white/[0.015] backdrop-blur-sm">
        <div className="overflow-hidden py-2.5">
          <div className="animate-marquee whitespace-nowrap flex gap-10 text-[11px] font-mono tracking-wide items-center">
            <span className="text-white/30">⚽ LIGA MX — Cuotas en vivo</span>
            <span className="text-[#2DD4A0]/60">▲ 2,847 usuarios esta semana</span>
            <span className="text-white/30">🏀 NBA — Temporada activa</span>
            <span className="text-[#FF6B35]/60">★ 100% GRATIS</span>
            <span className="text-white/30">🎾 ATP — Próximos torneos</span>
            <span className="text-[#CF3E81]/60">♦ Compara +10 casas</span>
            <span className="text-white/30">🥊 BOX — Peleas destacadas</span>
            <span className="text-[#FACC15]/50 inline-flex items-center gap-1"><Zap className="w-3 h-3 inline" /> Alertas inteligentes</span>
            {/* Duplicate for seamless loop */}
            <span className="text-white/30">⚽ LIGA MX — Cuotas en vivo</span>
            <span className="text-[#2DD4A0]/60">▲ 2,847 usuarios esta semana</span>
            <span className="text-white/30">🏀 NBA — Temporada activa</span>
            <span className="text-[#FF6B35]/60">★ 100% GRATIS</span>
            <span className="text-white/30">🎾 ATP — Próximos torneos</span>
            <span className="text-[#CF3E81]/60">♦ Compara +10 casas</span>
            <span className="text-white/30">🥊 BOX — Peleas destacadas</span>
            <span className="text-[#FACC15]/50 inline-flex items-center gap-1"><Zap className="w-3 h-3 inline" /> Alertas inteligentes</span>
          </div>
        </div>
      </div>

      <div className="relative z-10 flex flex-col lg:flex-row min-h-[calc(100vh-44px)]">
        {/* Left side - Branding (desktop) */}
        <div className="hidden lg:flex lg:w-1/2 flex-col justify-center px-12 xl:px-20">
          <div className="max-w-lg">
            {/* Overline with accent line */}
            <div className="flex items-center gap-3 mb-6 fade-in-up">
              <div className="h-px w-12 bg-gradient-to-r from-[#FF6B35] to-transparent" />
              <span className="text-[10px] font-bold tracking-[0.4em] text-[#FF6B35] uppercase">
                Bienvenido a
              </span>
            </div>

            {/* Main title */}
            <Link href="/" className="group inline-block">
              <h1 className="mb-3 leading-[0.85] fade-in-up fade-in-up-delay-1">
                <span className="block text-7xl xl:text-8xl font-black tracking-tight text-white/90 group-hover:text-white transition-colors">LA</span>
                <span
                  className="block text-7xl xl:text-8xl font-black tracking-tight text-transparent bg-clip-text animate-gradient-text"
                  style={{
                    backgroundImage: 'linear-gradient(90deg, #FF6B35, #FF8255, #CF3E81, #FF6B35)',
                    backgroundSize: '200% 100%',
                  }}
                >
                  NETA
                </span>
              </h1>
            </Link>

            {/* Neon accent bar */}
            <div
              className="h-1 w-20 rounded-full mb-8 fade-in-up fade-in-up-delay-2"
              style={{
                background: 'linear-gradient(90deg, #FF6B35, #CF3E81)',
                boxShadow: '0 0 20px rgba(255,107,53,0.4), 0 0 40px rgba(255,107,53,0.15)',
              }}
            />

            <p className="text-lg text-[#A1A1AA] leading-relaxed max-w-sm mb-12 fade-in-up fade-in-up-delay-2">
              Las mejores cuotas de apuestas deportivas en México, comparadas en{' '}
              <span className="text-white font-semibold">tiempo real</span>.
            </p>

            {/* Bold stats row */}
            <div className="flex gap-8 mb-14 fade-in-up fade-in-up-delay-3">
              <div>
                <div className="text-4xl font-black text-white tracking-tight">10+</div>
                <div className="text-[10px] text-[#52525B] uppercase tracking-[0.2em] mt-1.5 font-semibold">Casas</div>
              </div>
              <div className="w-px bg-gradient-to-b from-transparent via-white/10 to-transparent" />
              <div>
                <div className="text-4xl font-black text-white tracking-tight">5</div>
                <div className="text-[10px] text-[#52525B] uppercase tracking-[0.2em] mt-1.5 font-semibold">Deportes</div>
              </div>
              <div className="w-px bg-gradient-to-b from-transparent via-white/10 to-transparent" />
              <div>
                <div className="text-4xl font-black text-[#2DD4A0] tracking-tight">$0</div>
                <div className="text-[10px] text-[#52525B] uppercase tracking-[0.2em] mt-1.5 font-semibold">Costo</div>
              </div>
            </div>

            {/* Feature list */}
            <div className="space-y-5">
              {[
                { icon: <BarChart3 className="w-5 h-5 text-purple-400" />, text: 'Todas las cuotas en un solo lugar' },
                { icon: <Zap className="w-5 h-5 text-yellow-400" />, text: 'Alertas cuando baje o suba una cuota' },
                { icon: <Shield className="w-5 h-5 text-green-400" />, text: '100% gratis — Sin tarjeta requerida' },
              ].map((item, i) => (
                <div key={i} className="flex items-center gap-4 group fade-in-up" style={{ animationDelay: `${0.3 + i * 0.1}s` }}>
                  <div className="w-11 h-11 rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center group-hover:border-white/20 group-hover:bg-white/[0.08] transition-all duration-300">
                    {item.icon}
                  </div>
                  <span className="text-sm text-[#A1A1AA] group-hover:text-white transition-colors duration-300">{item.text}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right side - Sign up form */}
        <div className="w-full lg:w-1/2 flex flex-col items-center justify-center px-4 py-10 lg:py-12">
          {/* Mobile branding */}
          <div className="lg:hidden text-center mb-8">
            <div className="flex items-center justify-center gap-3 mb-4">
              <div className="h-px w-8 bg-gradient-to-r from-transparent to-[#FF6B35]" />
              <span className="text-[10px] font-bold tracking-[0.4em] text-[#FF6B35] uppercase">
                Bienvenido a
              </span>
              <div className="h-px w-8 bg-gradient-to-l from-transparent to-[#FF6B35]" />
            </div>
            <Link href="/">
              <h1 className="text-6xl font-black tracking-tight leading-[0.9]">
                <span className="text-white">LA </span>
                <span
                  className="text-transparent bg-clip-text"
                  style={{ backgroundImage: 'linear-gradient(90deg, #FF6B35, #CF3E81)' }}
                >
                  NETA
                </span>
              </h1>
            </Link>
            <div
              className="h-0.5 w-16 rounded-full mx-auto mt-3"
              style={{ background: 'linear-gradient(90deg, #FF6B35, #CF3E81)', boxShadow: '0 0 12px rgba(255,107,53,0.3)' }}
            />
            {/* Mobile stats */}
            <div className="flex justify-center gap-6 mt-6 text-center">
              <div>
                <div className="text-xl font-black text-white">10+</div>
                <div className="text-[9px] text-[#52525B] uppercase tracking-wider font-semibold">Casas</div>
              </div>
              <div>
                <div className="text-xl font-black text-white">5</div>
                <div className="text-[9px] text-[#52525B] uppercase tracking-wider font-semibold">Deportes</div>
              </div>
              <div>
                <div className="text-xl font-black text-[#2DD4A0]">$0</div>
                <div className="text-[9px] text-[#52525B] uppercase tracking-wider font-semibold">Costo</div>
              </div>
            </div>
          </div>

          <SignUp
            fallbackRedirectUrl="/onboarding?gtm_signup=1"
            appearance={{
              variables: {
                colorBackground: '#121214',
                colorPrimary: '#FF6B35',
                colorForeground: '#ffffff',
                colorMutedForeground: '#A1A1AA',
                colorInput: '#1A1A1D',
                colorInputForeground: '#ffffff',
                borderRadius: '0.75rem',
                colorDanger: '#EF4444',
                colorSuccess: '#2DD4A0',
                colorWarning: '#FACC15',
                colorNeutral: '#ffffff',
              },
              elements: {
                rootBox: "w-full",
                card: "!bg-[#121214] !border !border-[#27272A] !shadow-[0_8px_60px_rgba(0,0,0,0.6),0_0_1px_rgba(255,107,53,0.08)] !rounded-2xl",
                headerTitle: "!text-white !font-bold !text-xl",
                headerSubtitle: "!text-[#71717A] !text-sm",
                socialButtonsBlockButton: "!bg-[#1A1A1D] !border !border-[#27272A] !text-white hover:!bg-[#222226] hover:!border-[#3F3F46] !transition-all !duration-200 !rounded-xl !h-11",
                socialButtonsBlockButtonText: "!text-white/90 !font-medium !text-sm",
                socialButtonsBlockButtonArrow: "!text-[#52525B]",
                dividerLine: "!bg-[#27272A]",
                dividerText: "!text-[#52525B] !text-xs",
                formFieldLabel: "!text-[#A1A1AA] !text-xs !font-medium !tracking-wide !uppercase",
                formFieldInput: "!bg-[#1A1A1D] !border-[#27272A] !text-white placeholder:!text-[#52525B] focus:!border-[#FF6B35]/50 focus:!ring-1 focus:!ring-[#FF6B35]/20 !rounded-xl !h-11 !transition-all !duration-200",
                formButtonPrimary: "!bg-gradient-to-r !from-[#FF6B35] !to-[#CF3E81] !text-white !font-bold !shadow-[0_4px_24px_rgba(255,107,53,0.25)] hover:!shadow-[0_4px_32px_rgba(255,107,53,0.4)] hover:!brightness-110 !transition-all !duration-300 !rounded-xl !h-11",
                footerAction: "!bg-transparent",
                footerActionLink: "!text-[#FF6B35] hover:!text-[#FF8255] !font-semibold !transition-colors",
                footerActionText: "!text-[#52525B]",
                footer: "!bg-transparent !border-t !border-[#27272A]",
                identityPreviewText: "!text-white",
                identityPreviewEditButton: "!text-[#FF6B35] hover:!text-[#FF8255]",
                formFieldInputShowPasswordButton: "!text-[#52525B] hover:!text-[#A1A1AA] !transition-colors",
                otpCodeFieldInput: "!bg-[#1A1A1D] !border-[#27272A] !text-white !rounded-xl",
                formResendCodeLink: "!text-[#FF6B35] hover:!text-[#FF8255]",
                alternativeMethodsBlockButton: "!text-[#FF6B35] hover:!text-[#FF8255]",
                internal: "!bg-transparent",
              },
              options: {
                socialButtonsPlacement: "top",
                showOptionalFields: false,
              }
            }}
          />
        </div>
      </div>
    </div>
  )
}

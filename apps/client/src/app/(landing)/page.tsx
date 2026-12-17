import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { buttonClasses } from '@/components/atoms/button-styles'
import { Badge } from '@/components/atoms/Badge'
import { ThemeToggle } from '@/components/atoms/ThemeToggle'
import { Calculator } from '@/components/landing/Calculator'
import { CtaLink } from '@/components/landing/CtaLink'
import { LandingFooter } from '@/components/landing/LandingFooter'

// Signed-in visitors are redirected to /dashboard in src/proxy.ts, so this page is always
// the signed-out marketing page and renders without waiting for Clerk.

const steps = [
  {
    number: '01',
    title: 'Comparamos las cuotas',
    description: 'Reunimos las cuotas de las casas de apuestas de México en un solo lugar para que veas dónde pagan más.',
  },
  {
    number: '02',
    title: 'Sigue lo que te interesa',
    description: 'Guarda eventos en tu lista de seguimiento y activa las alertas por correo para no perderte los cambios de cuota.',
  },
  {
    number: '03',
    title: 'Tú decides',
    description: 'Con la información en tus manos, tú colocas la apuesta en la casa que prefieras.',
  },
]

const navLinks = [
  { href: '#features', label: 'Calculadora' },
  { href: '#how-it-works', label: 'Cómo Funciona' },
]

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-bg-primary">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 bg-bg-primary/95 backdrop-blur-sm border-b border-border transform-gpu">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-8">
              <Link href="/" className="text-2xl font-display font-bold gradient-text">
                LA NETA
              </Link>
              <div className="hidden md:flex items-center gap-6">
                {navLinks.map((l) => (
                  <a key={l.href} href={l.href} className="text-text-secondary hover:text-text-primary transition-colors">
                    {l.label}
                  </a>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <ThemeToggle size="sm" className="hidden sm:flex" />
              <CtaLink href="/sign-in" ctaId="sign_in" placement="nav" className={buttonClasses('ghost', 'sm')}>Iniciar Sesión</CtaLink>
              <CtaLink href="/sign-up" ctaId="sign_up" placement="nav" className={buttonClasses('primary', 'sm')}>Comenzar Gratis</CtaLink>
            </div>
          </div>
          {/* Section links on small screens, where the desktop menu is hidden */}
          <div className="md:hidden flex items-center gap-6 pb-3 text-sm">
            {navLinks.map((l) => (
              <a key={l.href} href={l.href} className="text-text-secondary hover:text-text-primary transition-colors">
                {l.label}
              </a>
            ))}
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-accent-primary/10 via-bg-primary to-accent-premium/10" />
        <div className="absolute top-20 left-1/2 -translate-x-1/2 w-[600px] h-[600px] bg-accent-primary/20 rounded-full blur-[120px]" />

        {/* Decorative spinning ball (stops for visitors who prefer reduced motion) */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ mixBlendMode: 'hard-light' }}>
          <img
            src="/football.png"
            alt=""
            loading="lazy"
            decoding="async"
            className="spin-slow w-[400px] h-[400px] md:w-[700px] md:h-[700px] lg:w-[798px] lg:h-[798px] opacity-40"
          />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-32">
          <div className="text-center max-w-4xl mx-auto">
            <Badge variant="premium" size="md" className="mb-6">
              🇲🇽 Cuotas deportivas de México
            </Badge>

            <h1 className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-display font-bold text-text-primary mb-6 text-balance leading-tight">
              Compara las mejores <span className="gradient-text">cuotas deportivas</span> en un solo lugar
            </h1>

            <p className="text-lg sm:text-xl text-text-secondary mb-8 max-w-2xl mx-auto text-balance">
              Caliente, Codere, Betway, bet365 y más. Encuentra dónde pagan mejor y apuesta con datos.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
              <CtaLink href="/sign-up" ctaId="sign_up" placement="hero" className={buttonClasses('primary', 'lg', 'w-full sm:w-auto text-lg px-8 py-4')}>Comenzar Gratis
                <ArrowRight className="ml-2 w-5 h-5" />
              </CtaLink>
              <a href="#how-it-works" className={buttonClasses('secondary', 'lg', 'w-full sm:w-auto text-lg px-8 py-4')}>Ver Cómo Funciona</a>
            </div>
          </div>
        </div>
      </section>

      {/* Calculator */}
      <section id="features" className="scroll-mt-32 py-20 md:py-28">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Calculator />
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="scroll-mt-32 py-20 md:py-28 bg-bg-secondary/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <Badge variant="default" size="md" className="mb-4">
              Simple y Efectivo
            </Badge>
            <h2 className="text-3xl md:text-4xl font-display font-bold text-text-primary mb-4">
              Cómo funciona La Neta
            </h2>
            <p className="text-text-secondary text-lg max-w-2xl mx-auto">
              No necesitas ser experto. Nosotros hacemos el trabajo pesado de comparar.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {steps.map((step, index) => (
              <div key={step.number} className="relative">
                {index < steps.length - 1 && (
                  <div className="hidden md:block absolute top-8 left-full w-full h-0.5 bg-gradient-to-r from-border to-transparent -translate-x-8" />
                )}
                <div className="bg-bg-secondary rounded-2xl border border-border p-8">
                  <div className="text-5xl font-display font-bold gradient-text mb-4">
                    {step.number}
                  </div>
                  <h3 className="text-xl font-semibold text-text-primary mb-3">
                    {step.title}
                  </h3>
                  <p className="text-text-secondary">
                    {step.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA Section */}
      <section className="py-20 md:py-28">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="text-3xl md:text-4xl lg:text-5xl font-display font-bold text-text-primary mb-6">
            ¿Listo para apostar de forma <span className="gradient-text">inteligente</span>?
          </h2>
          <p className="text-lg text-text-secondary mb-8 max-w-2xl mx-auto">
            Crea tu cuenta gratis y compara las cuotas antes de apostar.
          </p>
          <CtaLink href="/sign-up" ctaId="sign_up" placement="final_cta" className={buttonClasses('primary', 'lg', 'text-lg px-10 py-4')}>Crear Cuenta Gratis
            <ArrowRight className="ml-2 w-5 h-5" />
          </CtaLink>
        </div>
      </section>

      <LandingFooter />
    </div>
  )
}

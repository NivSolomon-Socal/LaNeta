'use client'

import { useEffect, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronLeft, ChevronRight, X, Share, PlusSquare, MoreVertical, Download, PartyPopper, Flame, Sparkles, Coins, CheckCircle } from 'lucide-react'
import { useTour } from '@/contexts/TourContext'
import { useInstallPrompt } from '@/hooks/useInstallPrompt'

interface SpotlightRect {
  top: number
  left: number
  width: number
  height: number
}

export function GuidedTour() {
  const { isActive, currentStep, steps, nextStep, prevStep, skipTour, showingConfetti, dismissConfetti } = useTour()
  const { canPromptInstall, isIOS, isMobile, isStandalone, promptInstall } = useInstallPrompt()
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null)
  const [tooltipStyle, setTooltipStyle] = useState<React.CSSProperties>({})
  const [targetFound, setTargetFound] = useState(false)

  const step = steps[currentStep]
  const isCard = step?.variant === 'card'
  const isLast = currentStep === steps.length - 1
  const progress = ((currentStep + 1) / steps.length) * 100

  const updateSpotlight = useCallback(() => {
    if (!step || isCard) {
      setSpotlight(null)
      setTargetFound(false)
      return
    }

    const el = document.querySelector(`[data-tour="${step.target}"]`)
    if (!el) {
      setSpotlight(null)
      setTargetFound(false)
      return
    }

    setTargetFound(true)
    const rect = el.getBoundingClientRect()
    const padding = 8

    const newSpotlight = {
      top: rect.top - padding + window.scrollY,
      left: rect.left - padding,
      width: rect.width + padding * 2,
      height: rect.height + padding * 2,
    }
    setSpotlight(newSpotlight)

    // Scroll element into view if needed
    const viewTop = rect.top
    const viewBottom = rect.bottom
    if (viewTop < 80 || viewBottom > window.innerHeight - 80) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }

    // Calculate tooltip position
    const pos = step.position || 'bottom'
    const style: React.CSSProperties = {
      position: 'fixed',
      zIndex: 10002,
      maxWidth: 'min(340px, calc(100vw - 32px))',
    }

    const screenRect = el.getBoundingClientRect()

    if (pos === 'bottom') {
      style.top = Math.min(screenRect.bottom + padding + 12, window.innerHeight - 200)
      style.left = Math.max(16, Math.min(screenRect.left, window.innerWidth - 356))
    } else if (pos === 'top') {
      style.bottom = window.innerHeight - screenRect.top + padding + 12
      style.left = Math.max(16, Math.min(screenRect.left, window.innerWidth - 356))
    } else if (pos === 'right') {
      style.top = Math.max(16, Math.min(screenRect.top, window.innerHeight - 250))
      style.left = Math.min(screenRect.right + padding + 12, window.innerWidth - 356)
    } else {
      style.top = screenRect.top
      style.right = window.innerWidth - screenRect.left + padding + 12
    }

    setTooltipStyle(style)
  }, [step, isCard])

  // Re-run spotlight with retries for elements that appear after actions (sidebar/modal)
  useEffect(() => {
    if (!isActive) return

    let retryCount = 0
    const maxRetries = 10

    const tryUpdate = () => {
      updateSpotlight()
      const el = step ? document.querySelector(`[data-tour="${step.target}"]`) : null
      if (!el && !isCard && retryCount < maxRetries) {
        retryCount++
        setTimeout(tryUpdate, 150)
      }
    }

    const timer = setTimeout(tryUpdate, 100)
    window.addEventListener('resize', updateSpotlight)
    window.addEventListener('scroll', updateSpotlight, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', updateSpotlight)
      window.removeEventListener('scroll', updateSpotlight, true)
    }
  }, [isActive, currentStep, updateSpotlight, step, isCard])

  // Confetti celebration after tour completion
  if (!isActive && showingConfetti) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/85 backdrop-blur-sm"
        onClick={dismissConfetti}
      >
        {/* Confetti particles */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <span className="absolute animate-confetti-1" style={{ animationDelay: '0s' }}><PartyPopper className="w-7 h-7 text-yellow-500" /></span>
          <span className="absolute text-2xl animate-confetti-2" style={{ animationDelay: '0.1s' }}>⚽</span>
          <span className="absolute animate-confetti-3" style={{ animationDelay: '0.05s' }}><Flame className="w-7 h-7 text-orange-500" /></span>
          <span className="absolute text-2xl animate-confetti-4" style={{ animationDelay: '0.15s' }}>🏀</span>
          <span className="absolute animate-confetti-5" style={{ animationDelay: '0.08s' }}><Sparkles className="w-7 h-7 text-yellow-400" /></span>
          <span className="absolute text-2xl animate-confetti-6" style={{ animationDelay: '0.2s' }}>🎾</span>
          <span className="absolute text-2xl animate-confetti-1" style={{ animationDelay: '0.12s' }}>🥊</span>
          <span className="absolute animate-confetti-3" style={{ animationDelay: '0.18s' }}><Coins className="w-7 h-7 text-yellow-500" /></span>
        </div>

        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20, delay: 0.1 }}
          className="relative bg-bg-secondary border border-border rounded-2xl p-8 max-w-sm w-full mx-4 shadow-2xl text-center"
        >
          <div className="animate-scale-bounce">
            <div
              className="text-5xl font-display font-black mb-2"
              style={{
                background: 'linear-gradient(135deg, #FF6B35, #FFD700, #FF6B35)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              LISTO!
            </div>
          </div>
          <p className="text-lg font-bold text-text-primary mb-2">
            Ya conoces LA NETA
          </p>
          <p className="text-sm text-text-secondary mb-6 leading-relaxed">
            Ahora explora los eventos, compara cuotas y encuentra las mejores oportunidades.
          </p>
          <button
            onClick={dismissConfetti}
            className="w-full px-6 py-3 rounded-xl bg-accent-primary text-white font-semibold text-sm hover:bg-accent-primary/90 transition-colors"
          >
            Comenzar a explorar
          </button>
        </motion.div>
      </motion.div>
    )
  }

  if (!isActive || !step) return null

  // For steps targeting overlays (sidebar/modal), render tooltip without our own backdrop
  const isOverlayStep = step.target === 'tour-modal-content' || step.target === 'sidebar-content'

  // Progress bar component used in all tooltip types
  const ProgressBar = () => (
    <div className="mb-3">
      <div className="h-1 bg-bg-tertiary rounded-full overflow-hidden">
        <motion.div
          className="h-full bg-gradient-to-r from-accent-primary to-accent-premium rounded-full"
          animate={{ width: `${progress}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>
      <p className="text-[10px] text-text-tertiary text-center mt-1.5">
        {currentStep + 1} de {steps.length}
      </p>
    </div>
  )

  // Navigation buttons used in all tooltip types
  const NavButtons = ({ showBack = true }: { showBack?: boolean }) => (
    <div className="flex items-center justify-between">
      <button
        onClick={skipTour}
        className="text-xs text-text-tertiary hover:text-text-secondary transition-colors"
      >
        Saltar guia
      </button>
      <div className="flex gap-2">
        {showBack && currentStep > 0 && (
          <button
            onClick={prevStep}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-bg-tertiary text-text-secondary text-xs font-medium hover:bg-bg-elevated transition-colors"
          >
            <ChevronLeft className="w-3 h-3" />
            Atras
          </button>
        )}
        <button
          onClick={nextStep}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent-primary text-white text-xs font-medium hover:bg-accent-primary/90 transition-colors"
        >
          {isLast ? 'Terminar' : currentStep === 0 ? 'Empezar' : 'Siguiente'}
          {!isLast && currentStep > 0 && <ChevronRight className="w-3 h-3" />}
        </button>
      </div>
    </div>
  )

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[10000] pointer-events-none" key="tour-overlay">
        {/* Dark overlay */}
        {isCard ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/80 pointer-events-auto"
            onClick={skipTour}
          />
        ) : !isOverlayStep && spotlight ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 pointer-events-auto"
              onClick={nextStep}
            >
              <svg className="w-full h-full" style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh' }}>
                <defs>
                  <mask id="tour-spotlight-mask">
                    <rect x="0" y="0" width="100%" height="100%" fill="white" />
                    <motion.rect
                      initial={{ opacity: 0 }}
                      animate={{
                        x: spotlight.left,
                        y: spotlight.top - window.scrollY,
                        width: spotlight.width,
                        height: spotlight.height,
                        opacity: 1,
                      }}
                      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                      rx="12"
                      ry="12"
                      fill="black"
                    />
                  </mask>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width="100%"
                  height="100%"
                  fill="rgba(0,0,0,0.75)"
                  mask="url(#tour-spotlight-mask)"
                />
              </svg>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{
                opacity: 1,
                top: spotlight.top - window.scrollY,
                left: spotlight.left,
                width: spotlight.width,
                height: spotlight.height,
              }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              className="fixed rounded-xl"
              style={{
                boxShadow: '0 0 0 2px rgba(255,107,53,0.6), 0 0 20px rgba(255,107,53,0.3)',
                pointerEvents: 'none',
              }}
            />
          </>
        ) : null}

        {/* Tooltip / Card */}
        {isCard ? (
          // Centered card (welcome, watchlist tab, event page info, install)
          <motion.div
            key={currentStep}
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 300, damping: 25 }}
            className="fixed inset-0 flex items-center justify-center px-4 z-[10002] pointer-events-none"
          >
            <div className="bg-bg-secondary border border-border rounded-2xl p-6 max-w-sm w-full shadow-2xl pointer-events-auto">
              {step.target === 'install-app' && isMobile && !isStandalone ? (
                // Install app step — platform-specific
                <div className="text-center mb-4">
                  {step.icon && <span className="block mb-3"><step.icon className="w-12 h-12 mx-auto" style={{ color: step.iconColor }} /></span>}
                  <h2 className="text-xl font-bold text-text-primary mb-2">{step.title}</h2>

                  {canPromptInstall ? (
                    // Android/Chrome — auto-install button
                    <>
                      <p className="text-sm text-text-secondary leading-relaxed mb-4">
                        Agrega LA NETA a tu pantalla de inicio para acceder mas rapido, como una app nativa.
                      </p>
                      <button
                        onClick={async () => {
                          await promptInstall()
                          nextStep()
                        }}
                        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-accent-primary text-white font-semibold text-sm hover:bg-accent-primary/90 transition-colors mb-3"
                      >
                        <Download className="w-4 h-4" />
                        Instalar LA NETA
                      </button>
                    </>
                  ) : isIOS ? (
                    // iOS Safari — manual instructions
                    <>
                      <p className="text-sm text-text-secondary leading-relaxed mb-4">
                        Agrega LA NETA a tu pantalla de inicio para acceder como una app:
                      </p>
                      <div className="space-y-3 text-left mb-4">
                        <div className="flex items-center gap-3 bg-bg-tertiary rounded-xl px-4 py-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-primary/10 flex items-center justify-center shrink-0">
                            <Share className="w-4 h-4 text-accent-primary" />
                          </div>
                          <p className="text-xs text-text-primary">
                            <strong>1.</strong> Toca el boton <strong>Compartir</strong> en Safari
                          </p>
                        </div>
                        <div className="flex items-center gap-3 bg-bg-tertiary rounded-xl px-4 py-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-primary/10 flex items-center justify-center shrink-0">
                            <PlusSquare className="w-4 h-4 text-accent-primary" />
                          </div>
                          <p className="text-xs text-text-primary">
                            <strong>2.</strong> Selecciona <strong>"Agregar a inicio"</strong>
                          </p>
                        </div>
                        <div className="flex items-center gap-3 bg-bg-tertiary rounded-xl px-4 py-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-primary/10 flex items-center justify-center shrink-0">
                            <CheckCircle className="w-4 h-4 text-green-500" />
                          </div>
                          <p className="text-xs text-text-primary">
                            <strong>3.</strong> Toca <strong>"Agregar"</strong> y listo!
                          </p>
                        </div>
                      </div>
                    </>
                  ) : (
                    // Android browser without install prompt
                    <>
                      <p className="text-sm text-text-secondary leading-relaxed mb-4">
                        Agrega LA NETA a tu pantalla de inicio para acceder como una app:
                      </p>
                      <div className="space-y-3 text-left mb-4">
                        <div className="flex items-center gap-3 bg-bg-tertiary rounded-xl px-4 py-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-primary/10 flex items-center justify-center shrink-0">
                            <MoreVertical className="w-4 h-4 text-accent-primary" />
                          </div>
                          <p className="text-xs text-text-primary">
                            <strong>1.</strong> Toca el menu <strong>&#8942;</strong> del navegador
                          </p>
                        </div>
                        <div className="flex items-center gap-3 bg-bg-tertiary rounded-xl px-4 py-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-primary/10 flex items-center justify-center shrink-0">
                            <Download className="w-4 h-4 text-accent-primary" />
                          </div>
                          <p className="text-xs text-text-primary">
                            <strong>2.</strong> Selecciona <strong>"Instalar app"</strong> o <strong>"Agregar a inicio"</strong>
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : step.target === 'install-app' ? (
                // Desktop or already installed — skip-friendly message
                <div className="text-center mb-4">
                  {step.icon && <span className="block mb-3"><step.icon className="w-12 h-12 mx-auto" style={{ color: step.iconColor }} /></span>}
                  <h2 className="text-xl font-bold text-text-primary mb-2">{step.title}</h2>
                  <p className="text-sm text-text-secondary leading-relaxed">
                    {isStandalone
                      ? 'Ya tienes LA NETA instalada. Disfruta la experiencia completa!'
                      : 'Visita LA NETA desde tu celular y podras agregarla a tu pantalla de inicio como una app.'}
                  </p>
                </div>
              ) : (
                // Regular card step
                <div className="text-center mb-4">
                  {step.icon && <span className="block mb-3"><step.icon className="w-12 h-12 mx-auto" style={{ color: step.iconColor }} /></span>}
                  <h2 className="text-xl font-bold text-text-primary mb-2">{step.title}</h2>
                  <p className="text-sm text-text-secondary leading-relaxed">{step.description}</p>
                </div>
              )}

              <ProgressBar />
              <NavButtons showBack={currentStep > 0} />
            </div>
          </motion.div>
        ) : targetFound ? (
          // Positioned tooltip next to spotlight
          <motion.div
            key={currentStep}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 25, delay: 0.15 }}
            style={tooltipStyle}
            className="pointer-events-auto"
          >
            <div className="bg-bg-secondary border border-border rounded-2xl p-4 shadow-2xl relative">
              <button
                onClick={skipTour}
                className="absolute top-2 right-2 p-1 rounded-lg hover:bg-bg-tertiary transition-colors"
              >
                <X className="w-4 h-4 text-text-tertiary" />
              </button>

              <div className="flex items-start gap-3 mb-3 pr-6">
                {step.icon && <step.icon className="w-6 h-6 shrink-0" style={{ color: step.iconColor }} />}
                <div>
                  <h3 className="text-sm font-bold text-text-primary mb-1">{step.title}</h3>
                  <p className="text-xs text-text-secondary leading-relaxed">{step.description}</p>
                </div>
              </div>

              <ProgressBar />
              <NavButtons />
            </div>
          </motion.div>
        ) : null}
      </div>
    </AnimatePresence>
  )
}

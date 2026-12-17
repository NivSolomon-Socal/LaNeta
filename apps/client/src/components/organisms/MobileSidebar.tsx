'use client'

import { useEffect, useCallback } from 'react'
import Link from 'next/link'
import { X, ChevronRight, Home, Trophy, ExternalLink, User, Radio, LogOut, MessageSquare, Gift } from 'lucide-react'
import { useClerk } from '@clerk/nextjs'
import { cn } from '@/lib/utils'
import { sports, getSportRoute } from '@/config/sports'
import { ThemeToggle } from '@/components/atoms/ThemeToggle'
import { useNavigationLoader } from '@/contexts/NavigationLoaderContext'
import { useUser } from '@/contexts/UserContext'

interface MobileSidebarProps {
  isOpen: boolean
  onClose: () => void
}

interface NavSection {
  title: string
  icon: React.ReactNode
  items: { label: string; href: string; icon?: string; isExternal?: boolean }[]
}

const navSections: NavSection[] = [
  {
    title: 'Deportes',
    icon: <Trophy className="w-5 h-5" />,
    items: sports.map((sport) => ({
      label: sport.name,
      href: getSportRoute(sport.id),
      icon: sport.icon,
    })),
  },

 
]

export function MobileSidebar({ isOpen, onClose }: MobileSidebarProps) {
  const { navigateTo } = useNavigationLoader()
  const { signOut } = useClerk()
  const { user } = useUser()

  const handleNav = (href: string) => {
    onClose()
    navigateTo(href)
  }

  // Handle escape key
  const handleEscape = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    },
    [onClose]
  )

  useEffect(() => {
    if (isOpen) {
      document.addEventListener('keydown', handleEscape)
      document.body.style.overflow = 'hidden'
    }
    return () => {
      document.removeEventListener('keydown', handleEscape)
      document.body.style.overflow = ''
    }
  }, [isOpen, handleEscape])

  return (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          'fixed inset-0 bg-black/60 backdrop-blur-sm z-50 transition-opacity duration-300',
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        )}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Sidebar Panel */}
      <aside
        className={cn(
          'fixed top-0 left-0 h-full w-80 max-w-[85vw] bg-bg-secondary z-50',
          'transform transition-transform duration-300 ease-out',
          'flex flex-col',
          'border-r border-border',
          isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Menu de navegacion"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border">
          <Link href="/" className="flex items-center gap-2" onClick={onClose}>
            <span className="text-xl font-display font-bold gradient-text">LA NETA</span>
          </Link>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-bg-tertiary transition-colors"
            aria-label="Cerrar menu"
          >
            <X className="w-5 h-5 text-text-secondary" />
          </button>
        </div>


        {/* Navigation */}
        <nav data-tour="sidebar-content" className="flex-1 overflow-y-auto py-2">
          {/* Home Link */}
          <button
            onClick={() => handleNav('/')}
            className="flex items-center gap-3 px-4 py-3 text-text-primary hover:bg-bg-tertiary transition-colors w-full text-left"
          >
            <Home className="w-5 h-5 text-accent-primary" />
            <span className="font-medium">Inicio</span>
          </button>

          {/* En Vivo Link */}
          <button
            onClick={() => handleNav('/en-vivo')}
            className="flex items-center gap-3 px-4 py-3 text-text-primary hover:bg-bg-tertiary transition-colors w-full text-left"
          >
            <Radio className="w-5 h-5 text-accent-danger" />
            <span className="font-medium">En Vivo</span>
          </button>

          {/* Rewards Link */}
          <button
            onClick={() => handleNav('/rewards')}
            className="flex items-center gap-3 px-4 py-3 text-text-primary hover:bg-bg-tertiary transition-colors w-full text-left"
          >
            <Gift className="w-5 h-5 text-accent-primary" />
            <span className="font-medium">Recompensas</span>
          </button>

          {/* Feedback Link */}
          <button
            onClick={() => {
              onClose()
              window.dispatchEvent(new CustomEvent('open-feedback'))
            }}
            className="flex items-center gap-3 px-4 py-3 text-text-primary hover:bg-bg-tertiary transition-colors w-full text-left"
          >
            <MessageSquare className="w-5 h-5 text-emerald-400" />
            <span className="font-medium">Feedback</span>
          </button>

          {/* Sections */}
          {navSections.map((section) => (
            <div key={section.title} className="mt-2">
              {/* Section Header */}
              <div className="flex items-center gap-2 px-4 py-2 text-text-tertiary">
                {section.icon}
                <span className="text-xs font-semibold uppercase tracking-wider">
                  {section.title}
                </span>
              </div>

              {/* Section Items */}
              <ul>
                {section.items.map((item) => (
                  <li key={item.label}>
                    {item.isExternal ? (
                      <Link
                        href={item.href}
                        onClick={onClose}
                        className="flex items-center justify-between px-4 py-2.5 pl-11 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-colors group"
                      >
                        <span className="flex items-center gap-2">
                          {item.icon && <span>{item.icon}</span>}
                          {item.label}
                        </span>
                        <ExternalLink className="w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </Link>
                    ) : (
                      <button
                        onClick={() => handleNav(item.href)}
                        className="flex items-center justify-between px-4 py-2.5 pl-11 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-colors group w-full text-left"
                      >
                        <span className="flex items-center gap-2">
                          {item.icon && <span>{item.icon}</span>}
                          {item.label}
                        </span>
                        <ChevronRight className="w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="p-4 border-t border-border">
          {/* User + Sign Out */}
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => handleNav('/profile')}
              className="flex items-center gap-3"
            >
              {user?.imageUrl ? (
                <img
                  src={user.imageUrl}
                  alt={user.firstName || 'Usuario'}
                  className="w-8 h-8 rounded-full object-cover"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-bg-tertiary flex items-center justify-center">
                  <User className="w-5 h-5 text-text-secondary" />
                </div>
              )}
              <span className="font-medium text-sm text-text-primary">{user?.firstName || 'Perfil'}</span>
            </button>
            <button
              onClick={() => { onClose(); signOut({ redirectUrl: '/' }) }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-accent-danger hover:bg-accent-danger/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span className="text-sm">Salir</span>
            </button>
          </div>

          {/* Theme Toggle */}
          <div className="flex items-center justify-between mb-4">
            <span className="text-text-secondary text-sm">Tema</span>
            <ThemeToggle size="sm" />
          </div>

          <div className="flex items-center justify-center gap-4 text-text-tertiary text-xs">
            <Link href="/terms-of-use" onClick={onClose} className="hover:text-text-secondary">
              Terminos
            </Link>
            <span>|</span>
            <Link href="/privacy-policy" onClick={onClose} className="hover:text-text-secondary">
              Privacidad
            </Link>
            <span>|</span>
            <Link href="/responsable" onClick={onClose} className="hover:text-text-secondary">
              Juego Responsable
            </Link>
          </div>
          <p className="text-center text-text-muted text-[10px] mt-2">
            Todos los derechos reservados © {new Date().getFullYear()} LA NETA.
          </p>
        </div>
      </aside>
    </>
  )
}

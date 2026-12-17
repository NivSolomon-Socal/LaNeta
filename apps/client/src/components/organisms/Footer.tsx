'use client'

import Link from 'next/link'
import { cn } from '@/lib/utils'
import { sports, getSportRoute } from '@/config/sports'
import { Facebook, Instagram, X, Youtube, Ban, Shield } from 'lucide-react'
import { FaXTwitter, FaTiktok } from "react-icons/fa6";

// Social icons as simple SVG components


const socialLinks = [
  { name: 'Facebook', icon: Facebook, href: 'https://www.facebook.com/profile.php?id=61570814007496' },
  { name: 'Instagram', icon: Instagram, href: 'https://www.instagram.com/laneta.ai/' },
  { name: 'Twitter', icon: FaXTwitter, href: 'https://x.com/LaNeta_AI' },
  { name: 'YouTube', icon: Youtube, href: 'https://www.youtube.com/@LaNeta_mx' },
  { name: 'TikTok', icon: FaTiktok, href: 'https://www.youtube.com/@LaNeta_mx' },
]


export function Footer() {
  return (
    <footer className="bg-bg-secondary border-t border-border mt-8 xs:mt-12 md:mt-16">
      <div className="max-w-7xl mx-auto px-4 py-8 xs:py-10 md:py-12">
        {/* Main Footer Grid */}
        <div className="grid grid-cols-1 xs:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-6 xs:gap-8">
          {/* Brand - Full width on mobile */}
          <div className="col-span-1 xs:col-span-2 md:col-span-3 lg:col-span-2 space-y-3 xs:space-y-4">
            <Link href="/" className="inline-block">
              <span className="text-2xl font-display font-bold gradient-text">
                LA NETA
              </span>
            </Link>
            <p className="text-text-secondary text-sm leading-relaxed">
              El comparador de cuotas deportivas #1 de México. Encuentra las mejores
              cuotas de los principales proveedores en un solo lugar.
            </p>

            {/* Social Links */}
            <div className="flex items-center gap-3 pt-2">
              {socialLinks.map((social) => (
                <a
                  key={social.name}
                  href={social.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-lg bg-bg-tertiary text-text-tertiary hover:text-accent-primary hover:bg-bg-elevated transition-colors"
                  aria-label={social.name}
                >
                  <social.icon />
                </a>
              ))}
            </div>
          </div>

          {/* Sports */}
          <div>
            <h4 className="text-text-primary font-semibold mb-4 text-sm">Deportes</h4>
            <ul className="space-y-2.5">
              {sports.map((sport) => (
                <li key={sport.id}>
                  <Link
                    href={getSportRoute(sport.id)}
                    className="text-text-secondary hover:text-accent-primary transition-colors text-sm flex items-center gap-2"
                  >
                    <span className="text-base">{sport.icon}</span>
                    {sport.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Responsible Gaming Banner */}
        <div className="mt-10 pt-8 border-t border-border">
          <div className="bg-bg-tertiary rounded-xl p-4 md:p-5">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="flex items-start md:items-center gap-3">
                <Ban className="w-8 h-8 text-red-500 shrink-0" />
                <div>
                  <p className="font-semibold text-text-primary text-sm">
                    Solo mayores de 18 anos
                  </p>
                  <p className="text-xs text-text-secondary mt-0.5">
                    Juega con responsabilidad. Las apuestas pueden ser adictivas.
                    Si tienes problemas con el juego, llama a la linea de ayuda.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 px-3 py-1.5 bg-bg-elevated rounded-lg">
                  <Shield className="w-5 h-5 text-green-500" />
                  <span className="text-xs font-medium text-text-secondary">Juego Responsable</span>
                </div>
                
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="mt-8 pt-6 border-t border-border/50">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            {/* Copyright */}
            <p className="text-text-tertiary text-sm text-center md:text-left">
              © {new Date().getFullYear()} LA NETA. Todos los derechos reservados.
            </p>

            {/* Legal Links */}
            <div className="flex flex-wrap items-center justify-center gap-4 text-sm">
              <Link
                href="/terms-of-use"
                className="text-text-tertiary hover:text-text-secondary transition-colors"
              >
                Terminos
              </Link>
              <span className="text-border">|</span>
              <Link
                href="/privacy-policy"
                className="text-text-tertiary hover:text-text-secondary transition-colors"
              >
                Privacidad
              </Link>
              <span className="text-border">|</span>
              <Link
                href="/cookies"
                className="text-text-tertiary hover:text-text-secondary transition-colors"
              >
                Cookies
              </Link>
            </div>

            {/* Disclaimer */}
            <p className="text-text-muted text-xs text-center md:text-right">
              Los logotipos son propiedad de sus respectivos duenos.
            </p>
          </div>
        </div>
      </div>
    </footer>
  )
}

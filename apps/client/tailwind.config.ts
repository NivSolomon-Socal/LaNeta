import type { Config } from 'tailwindcss'

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    screens: {
      'xs': '475px',
      'sm': '640px',
      'md': '768px',
      'lg': '1024px',
      'xl': '1280px',
      '2xl': '1536px',
    },
    extend: {
      colors: {
        // Background hierarchy - using CSS variables for theme support
        bg: {
          primary: 'var(--bg-primary)',
          secondary: 'var(--bg-secondary)',
          tertiary: 'var(--bg-tertiary)',
          elevated: 'var(--bg-elevated)',
        },
        // Accent colors - using CSS variables for theme support
        accent: {
          primary: {
            DEFAULT: 'var(--accent-primary)',
            hover: 'var(--accent-primary-hover)',
          },
          success: {
            DEFAULT: 'var(--accent-success)',
            soft: '#1B9B75',
          },
          warning: {
            DEFAULT: 'var(--accent-warning)',
            soft: '#A8890A',
          },
          danger: {
            DEFAULT: 'var(--accent-danger)',
            soft: '#991B1B',
          },
          premium: 'var(--accent-premium)',
        },
        // Text colors - using CSS variables for theme support
        text: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          tertiary: 'var(--text-tertiary)',
          muted: 'var(--text-muted)',
        },
        // Border colors - using CSS variables for theme support
        border: {
          DEFAULT: 'var(--border-default)',
          hover: 'var(--border-hover)',
          accent: 'var(--accent-primary)',
        },
        // Provider colors (static)
        provider: {
          caliente: '#FF0000',
          codere: '#00A650',
          betway: '#00A826',
          bet365: '#006F3D',
          playdoit: '#FF6600',
          betano: '#FFC700',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'SF Mono', 'monospace'],
        display: ['Outfit', 'Inter', 'sans-serif'],
      },
      fontSize: {
        'odds': ['1.125rem', { lineHeight: '1', fontWeight: '700' }],
        'odds-lg': ['1.25rem', { lineHeight: '1', fontWeight: '700' }],
      },
      spacing: {
        '18': '4.5rem',
        '88': '22rem',
        '128': '32rem',
      },
      borderRadius: {
        '4xl': '2rem',
      },
      boxShadow: {
        'glow-accent': '0 0 20px rgba(255, 107, 53, 0.3)',
        'glow-success': '0 0 20px rgba(45, 212, 160, 0.3)',
        'glow-premium': '0 0 20px rgba(207, 62, 129, 0.3)',
        // Light mode shadows
        'soft': '0 2px 8px rgba(0, 0, 0, 0.08)',
        'soft-lg': '0 4px 16px rgba(0, 0, 0, 0.1)',
      },
      animation: {
        'shimmer': 'shimmer 1.5s infinite',
        'odds-up': 'odds-up 2s ease-out',
        'odds-down': 'odds-down 2s ease-out',
        'pulse-glow': 'pulse-glow 2s ease-in-out infinite',
        'slide-up': 'slide-up 0.3s ease-out',
        'fade-in': 'fade-in 0.2s ease-out',
        'marquee': 'marquee 40s linear infinite',
        'marquee-slow': 'marquee 60s linear infinite',
        'marquee-fast': 'marquee 30s linear infinite',
        'marquee-reverse': 'marquee 40s linear infinite reverse',
        // Floating sport icons
        'float-1': 'float-1 7s ease-in-out infinite',
        'float-2': 'float-2 9s ease-in-out infinite',
        'float-3': 'float-3 8s ease-in-out infinite',
        // Background gradient mesh drift
        'drift-1': 'drift-1 18s ease-in-out infinite',
        'drift-2': 'drift-2 22s ease-in-out infinite',
        'drift-3': 'drift-3 15s ease-in-out infinite',
        // Gradient text
        'gradient-text': 'gradient-text-shift 4s ease-in-out infinite',
        // Neon pulse
        'neon-pulse': 'neon-pulse 3s ease-in-out infinite',
        // Step transitions
        'step-in-right': 'step-enter-right 0.4s ease-out forwards',
        'step-in-left': 'step-enter-left 0.4s ease-out forwards',
        // Success
        'scale-bounce': 'scale-bounce 0.6s ease-out forwards',
        // Bet amount nudge (bounce + glow to draw attention)
        'bet-nudge': 'bet-nudge 1.8s ease-in-out infinite',
        // Confetti
        'confetti-1': 'confetti-1 0.8s ease-out forwards',
        'confetti-2': 'confetti-2 0.9s ease-out forwards',
        'confetti-3': 'confetti-3 0.7s ease-out forwards',
        'confetti-4': 'confetti-4 1s ease-out forwards',
        'confetti-5': 'confetti-5 0.85s ease-out forwards',
        'confetti-6': 'confetti-6 0.75s ease-out forwards',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
        'odds-up': {
          '0%': { backgroundColor: 'var(--accent-success)', color: 'var(--bg-primary)' },
          '100%': { backgroundColor: 'transparent', color: 'var(--accent-success)' },
        },
        'odds-down': {
          '0%': { backgroundColor: 'var(--accent-danger)', color: '#FFFFFF' },
          '100%': { backgroundColor: 'transparent', color: 'var(--accent-danger)' },
        },
        'pulse-glow': {
          '0%, 100%': { boxShadow: '0 0 20px rgba(255, 107, 53, 0.3)' },
          '50%': { boxShadow: '0 0 30px rgba(255, 107, 53, 0.5)' },
        },
        'slide-up': {
          '0%': { transform: 'translateY(10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'marquee': {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        'bet-nudge': {
          '0%, 100%': {
            transform: 'scale(1)',
            boxShadow: '0 0 0 0 rgba(255, 107, 53, 0.55)',
          },
          '50%': {
            transform: 'scale(1.06)',
            boxShadow: '0 0 0 8px rgba(255, 107, 53, 0)',
          },
        },
      },
    },
  },
  plugins: [
    require('@tailwindcss/forms'),
  ],
}

export default config

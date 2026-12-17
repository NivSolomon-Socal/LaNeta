'use client'

import { Check, MoreHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BETTING_BRANDS } from '@/lib/bettingBrands'

type Props = {
  value: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
  accentColor?: string
}

export function BrandSelector({ value, onChange, disabled = false, accentColor = '#818CF8' }: Props) {
  const toggle = (id: string) => {
    if (disabled) return
    onChange(value.includes(id) ? value.filter(v => v !== id) : [...value, id])
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      {BETTING_BRANDS.map((brand) => {
        const isSelected = value.includes(brand.id)
        return (
          <button
            key={brand.id}
            type="button"
            onClick={() => toggle(brand.id)}
            disabled={disabled}
            className={cn(
              'relative h-16 px-3 rounded-xl transition-all duration-200',
              'border focus:outline-none active:scale-[0.95] overflow-hidden',
              disabled && 'opacity-50 cursor-not-allowed',
              isSelected
                ? 'shadow-[0_0_20px_rgba(129,140,248,0.2)]'
                : 'border-white/[0.08] hover:border-white/20'
            )}
            style={{
              borderColor: isSelected ? `${accentColor}99` : undefined,
              background: isSelected
                ? `linear-gradient(135deg, ${brand.color}22, ${brand.color}0A)`
                : 'rgba(255,255,255,0.03)',
            }}
          >
            <div className="flex items-center justify-center h-full w-full">
              {brand.logo ? (
                <img
                  src={brand.logo}
                  alt={brand.name}
                  className="max-h-10 max-w-[85%] w-auto object-contain"
                />
              ) : (
                <div className="flex items-center gap-2 text-white/80">
                  <MoreHorizontal className="w-5 h-5" />
                  <span className="text-sm font-semibold tracking-tight">
                    {brand.name}
                  </span>
                </div>
              )}
            </div>
            {isSelected && (
              <div
                className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 shadow-lg"
                style={{ backgroundColor: accentColor }}
              >
                <Check className="w-3 h-3 text-white" strokeWidth={3} />
              </div>
            )}
          </button>
        )
      })}
    </div>
  )
}

'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import type { CountryCode } from 'libphonenumber-js/max'
import { CountryFlag } from '@/components/molecules/CountryFlag'
import { PHONE_COUNTRIES, searchPhoneCountries, type PhoneCountryOption } from '@/lib/phone'
import { cn } from '@/lib/utils'

interface CountryPhonePickerProps {
  value: CountryCode
  onChange: (code: CountryCode) => void
  countries?: PhoneCountryOption[]
}

/**
 * Country picker for the phone field: SVG flag, ISO alpha-3 code and dial code, with a
 * search by code, Spanish name or dial code. Keyboard: arrows, Enter, Escape.
 */
export function CountryPhonePicker({ value, onChange, countries = PHONE_COUNTRIES }: CountryPhonePickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const listId = useId()

  const selected = countries.find((c) => c.code === value) ?? countries[0]!
  const results = useMemo(() => searchPhoneCountries(query, countries), [query, countries])

  // Open: focus the search and start on the selected country.
  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(Math.max(0, countries.findIndex((c) => c.code === value)))
    requestAnimationFrame(() => searchRef.current?.focus())
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  // Click outside closes.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Keep the active row visible.
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const choose = (country: PhoneCountryOption) => {
    onChange(country.code)
    setOpen(false)
    buttonRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const country = results[active]
      if (country) choose(country)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      buttonRef.current?.focus()
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className="relative flex">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`País: ${selected.name} ${selected.dialCode}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
        className="flex items-center gap-2 pl-3 pr-2 py-3 rounded-l-xl border-r border-white/[0.08] text-white text-sm hover:bg-white/[0.04] transition-colors outline-none focus-visible:bg-white/[0.06]"
      >
        <CountryFlag code={selected.code} />
        <span className="font-semibold tracking-wide">{selected.iso3}</span>
        <span className="text-[#A1A1AA]">{selected.dialCode}</span>
        <ChevronDown className={cn('w-4 h-4 text-[#71717A] transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-2 z-50 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-white/[0.1] bg-[#121214] shadow-[0_12px_40px_rgba(0,0,0,0.5)] overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-white/[0.08]">
            <Search className="w-4 h-4 text-[#71717A] shrink-0" />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={results[active] ? `${listId}-${results[active]!.code}` : undefined}
              aria-label="Buscar país o código"
              placeholder="Buscar país o código"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
              onKeyDown={onKeyDown}
              className="flex-1 min-w-0 bg-transparent text-sm text-white outline-none placeholder:text-[#52525B]"
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-label="Países" className="max-h-72 overflow-y-auto py-1">
            {results.length === 0 && (
              <li className="px-3 py-3 text-sm text-[#71717A]">
                <span>Sin resultados</span>
              </li>
            )}
            {results.map((country, index) => {
              const showRegion = index === 0 || results[index - 1]!.region !== country.region
              return (
                <li key={country.code} role="presentation">
                  {showRegion && (
                    <div className="px-3 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#52525B]">
                      <span>{country.region}</span>
                    </div>
                  )}
                  <div
                    id={`${listId}-${country.code}`}
                    role="option"
                    aria-selected={country.code === value}
                    data-index={index}
                    onMouseEnter={() => setActive(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(country)}
                    className={cn(
                      'flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer',
                      index === active ? 'bg-white/[0.07]' : '',
                      country.code === value ? 'text-[#2DD4A0]' : 'text-white'
                    )}
                  >
                    <CountryFlag code={country.code} />
                    <span className="font-semibold tracking-wide w-9">{country.iso3}</span>
                    <span className="flex-1 truncate text-[#A1A1AA]">{country.name}</span>
                    <span className="text-[#71717A] tabular-nums">{country.dialCode}</span>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

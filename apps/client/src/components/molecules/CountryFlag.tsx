import type { ComponentType, SVGAttributes } from 'react'
import { AE, AR, AT, AU, BE, BO, BR, BZ, CA, CH, CL, CN, CO, CR, CU, DE, DK, DO, EC, EG, ES, FI, FR, GB, GR, GT, GY, HN, ID, IE, IL, IN, IT, JM, JP, KE, KR, MA, MX, MY, NG, NI, NL, NO, NZ, PA, PE, PH, PL, PR, PT, PY, QA, RO, SA, SE, SG, SR, SV, TH, TR, TT, UA, US, UY, VE, VN, ZA } from 'country-flag-icons/react/3x2'
import { cn } from '@/lib/utils'

/**
 * SVG flags (country-flag-icons, 3:2) for the phone picker's countries only, so the
 * bundle carries these 68 flags and not all 265. Add a country to
 * PHONE_COUNTRIES (src/lib/phone.ts) and its flag here.
 */
const FLAGS: Record<string, ComponentType<SVGAttributes<SVGElement>>> = { AE, AR, AT, AU, BE, BO, BR, BZ, CA, CH, CL, CN, CO, CR, CU, DE, DK, DO, EC, EG, ES, FI, FR, GB, GR, GT, GY, HN, ID, IE, IL, IN, IT, JM, JP, KE, KR, MA, MX, MY, NG, NI, NL, NO, NZ, PA, PE, PH, PL, PR, PT, PY, QA, RO, SA, SE, SG, SR, SV, TH, TR, TT, UA, US, UY, VE, VN, ZA }

export function CountryFlag({ code, className }: { code: string; className?: string }) {
  const Flag = FLAGS[code]
  if (!Flag) return <span aria-hidden className={cn('inline-block w-6 h-4 rounded-[3px] bg-white/10', className)} />
  return (
    <Flag
      aria-hidden
      className={cn('inline-block w-6 h-4 rounded-[3px] shadow-[0_0_0_1px_rgba(255,255,255,0.12)] shrink-0', className)}
    />
  )
}

/** The country codes that have a flag here (for tests). */
export const FLAG_CODES = Object.keys(FLAGS)

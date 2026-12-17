import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Tenis - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de tenis en Mexico. ATP, WTA, Grand Slams y mas.',
}

export default function TennisPage() {
  return <SportPage sport="tennis" />
}

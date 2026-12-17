import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Futbol Americano - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de futbol americano en Mexico. NFL, Super Bowl y mas.',
}

export default function AmericanoPage() {
  return <SportPage sport="americano" />
}

import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Futbol - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de futbol en Mexico. Liga MX, Champions League, La Liga y mas.',
}

export default function FutbolPage() {
  return <SportPage sport="futbol" />
}

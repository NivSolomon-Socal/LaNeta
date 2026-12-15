import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Basketball - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de basketball en Mexico. NBA, Liga Nacional y mas.',
}

export default function BasketballPage() {
  return <SportPage sport="basketball" />
}

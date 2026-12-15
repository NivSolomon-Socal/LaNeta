import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Beisbol - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de beisbol en Mexico. MLB, Serie Mundial y mas.',
}

export default function BaseballPage() {
  return <SportPage sport="baseball" />
}

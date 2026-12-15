import { SportPage } from '@/components/organisms/SportPage'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Boxeo - Cuotas y Eventos | LA NETA',
  description: 'Compara las mejores cuotas de boxeo en Mexico. Peleas estelares, campeonatos mundiales y mas.',
}

export default function BoxPage() {
  return <SportPage sport="box" />
}

import { NextRequest } from 'next/server'
import { proxyPost } from '../../../proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return proxyPost(request, `/api/rewards/stations/${id}/claim`)
}

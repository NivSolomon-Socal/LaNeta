import { NextRequest } from 'next/server'
import { proxyGet } from '../proxy'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return proxyGet(request, '/api/rewards/my-points')
}

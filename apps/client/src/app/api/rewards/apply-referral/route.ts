import { NextRequest } from 'next/server'
import { proxyPost } from '../proxy'

export async function POST(request: NextRequest) {
  return proxyPost(request, '/api/rewards/apply-referral')
}

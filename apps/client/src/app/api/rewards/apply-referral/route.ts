import { auth, currentUser } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'
import { REF_COOKIE, attributionCookieOptions, isRefRejected, refDecision } from '@/lib/attribution'
import { proxyBody, proxyStatus } from '@/lib/proxy-body'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

/**
 * Applies the invite code the proxy saved in the `laneta_ref` cookie (src/lib/attribution.ts) to
 * the signed-in player. The browser sends no code. Here, not in the browser, the code is kept to
 * accounts created after it was saved: Clerk's `createdAt`, not the DB row's, which an older row
 * re-linked to a new Clerk sign-up keeps (linkOrCreateUserFromClerk); the legacy API doesn't check
 * that the user is new). The cookie is cleared once the API accepts or refuses the code, or when it can't
 * apply to this account; otherwise (API missing, Clerk unreachable) it waits for the next try.
 */
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization')
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : await (await auth()).getToken()
    if (!token) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

    const raw = request.cookies.get(REF_COOKIE)?.value
    if (!raw) return NextResponse.json({ success: false, error: 'No referral code' })

    const user = await currentUser().catch(() => null)
    const decision = refDecision(raw, user?.createdAt)
    if (decision.action === 'none' || decision.action === 'wait') {
      return NextResponse.json({ success: false, error: 'Referral code kept for later' })
    }
    if (decision.action === 'drop') {
      return clearRef(request, NextResponse.json({ success: false, error: 'Referral code does not apply to this account' }))
    }

    const response = await fetch(`${API_URL}/api/rewards/apply-referral`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
      body: JSON.stringify({ code: decision.code }),
    })
    const text = await response.text()
    const body = proxyBody(response.status, text) as { success?: unknown }
    const res = NextResponse.json(body, { status: proxyStatus(response.status, text) })
    return (response.ok && body?.success) || isRefRejected(response.status) ? clearRef(request, res) : res
  } catch (error) {
    console.error('Error applying referral:', error)
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 })
  }
}

function clearRef(request: NextRequest, res: NextResponse): NextResponse {
  res.cookies.set(REF_COOKIE, '', attributionCookieOptions(0, request.nextUrl.protocol === 'https:'))
  return res
}

import { auth } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'
import { trackingFromCookies } from '@/lib/attribution'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

async function getTokenFromRequest(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get('Authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.replace('Bearer ', '')
  }

  const { getToken } = await auth()
  return await getToken()
}

/**
 * Saves the visitor's affiliate attribution on their account. The values come from the
 * request's cookies, set by the proxy (src/lib/attribution.ts), not from the browser; any body
 * is ignored. The cookies are kept: outbound links still use them.
 */
export async function PATCH(request: NextRequest) {
  try {
    const token = await getTokenFromRequest(request)

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const { var1, var2, area } = trackingFromCookies(request.cookies)
    if (!var1 && !var2 && !area) {
      return NextResponse.json({ success: true, message: 'No tracking to save' })
    }

    const response = await fetch(`${API_URL}/api/user/tracking`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...apiProxyHeaders(request),
      },
      body: JSON.stringify({ network: var1, clickId: var2, area }),
    })

    const data = await response.json()
    return NextResponse.json(data, { status: response.status })
  } catch (error) {
    console.error('Error saving tracking:', error)
    return NextResponse.json(
      { success: false, error: 'Failed to save tracking' },
      { status: 500 }
    )
  }
}

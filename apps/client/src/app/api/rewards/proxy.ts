import { auth } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'
import { proxyBody, proxyStatus } from '@/lib/proxy-body'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

async function getToken(request: NextRequest): Promise<string | null> {
  const authHeader = request.headers.get('Authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.replace('Bearer ', '')
  }
  const { getToken } = await auth()
  return await getToken()
}

export async function proxyGet(request: NextRequest, path: string) {
  try {
    const token = await getToken(request)
    if (!token) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const url = new URL(request.url)
    const queryString = url.search
    const response = await fetch(`${API_URL}${path}${queryString}`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
      cache: 'no-store',
    })

    return relay(response)
  } catch (error) {
    console.error(`Error proxying GET ${path}:`, error)
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 })
  }
}

export async function proxyPost(request: NextRequest, path: string) {
  try {
    const token = await getToken(request)
    if (!token) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({}))
    const response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
      body: JSON.stringify(body),
    })

    return relay(response)
  } catch (error) {
    console.error(`Error proxying POST ${path}:`, error)
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 })
  }
}

// Keeps the upstream status even when its body isn't JSON (see proxyBody), so the rewards probe
// sees a missing API route as 404 rather than the 500 a failed JSON parse used to produce.
async function relay(response: Response) {
  const text = await response.text()
  return NextResponse.json(proxyBody(response.status, text), { status: proxyStatus(response.status, text) })
}

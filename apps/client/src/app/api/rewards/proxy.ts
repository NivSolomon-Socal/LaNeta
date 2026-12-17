import { auth } from '@clerk/nextjs/server'
import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'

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

    const data = await response.json()
    return NextResponse.json(data, { status: response.status })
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

    const data = await response.json()
    return NextResponse.json(data, { status: response.status })
  } catch (error) {
    console.error(`Error proxying POST ${path}:`, error)
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 })
  }
}

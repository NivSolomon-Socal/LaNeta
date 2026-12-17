import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'

export const dynamic = 'force-dynamic'

const CALIENTE_API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const queryString = searchParams.toString()

    const url = `${CALIENTE_API_URL}/api/top-events${queryString ? `?${queryString}` : ''}`

    const response = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
      cache: 'no-store',
    })

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: 'Failed to fetch top events' },
        { status: response.status }
      )
    }

    const data = await response.json()
    return NextResponse.json(data)
  } catch (error: any) {
    console.error('API proxy error:', error.message)
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'

const CALIENTE_API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> }
) {
  try {
    const { eventId } = await params

    if (!/^\d+$/.test(eventId)) {
      return NextResponse.json(
        { success: false, error: 'Invalid eventId' },
        { status: 400 }
      )
    }

    const search = request.nextUrl.searchParams.get('search') || ''

    const queryParams = new URLSearchParams()
    if (search && search.trim().length >= 2 && search.trim().length <= 100) {
      queryParams.set('search', search.trim())
    }
    const qs = queryParams.toString()

    const response = await fetch(
      `${CALIENTE_API_URL}/api/sports/event/${eventId}/markets${qs ? `?${qs}` : ''}`,
      {
        headers: { 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
        cache: 'no-store',
      }
    )

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: 'Failed to fetch event markets' },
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

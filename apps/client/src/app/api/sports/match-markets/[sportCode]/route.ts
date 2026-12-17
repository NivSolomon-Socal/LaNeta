import { NextRequest, NextResponse } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'

const CALIENTE_API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sportCode: string }> }
) {
  try {
    const { sportCode } = await params
    const { searchParams } = new URL(request.url)
    const mktSort = searchParams.get('mktSort') || 'MRES'

    const VALID_SPORT_CODES = ['FOOT', 'AMFO', 'BASK', 'TENN', 'BOXI', 'BASE']
    if (!VALID_SPORT_CODES.includes(sportCode)) {
      return NextResponse.json(
        { success: false, error: 'Invalid sportCode' },
        { status: 400 }
      )
    }

    const VALID_MKT_SORTS = ['MRES', 'H2HT', 'HTOH', 'MREP', 'OUTR']
    if (!VALID_MKT_SORTS.includes(mktSort)) {
      return NextResponse.json(
        { success: false, error: 'Invalid mktSort parameter' },
        { status: 400 }
      )
    }

    const response = await fetch(
      `${CALIENTE_API_URL}/api/sports/match-markets/${encodeURIComponent(sportCode)}?mktSort=${encodeURIComponent(mktSort)}`,
      {
        headers: { 'Content-Type': 'application/json', ...apiProxyHeaders(request) },
        cache: 'no-store',
      }
    )

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: 'Failed to fetch match markets' },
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

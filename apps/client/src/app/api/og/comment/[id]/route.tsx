import { ImageResponse } from 'next/og'
import { NextRequest } from 'next/server'
import { apiProxyHeaders } from '@/lib/api-proxy'

const API_URL = process.env.NEXT_PUBLIC_CALIENTE_API_URL || 'http://localhost:3002'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const res = await fetch(`${API_URL}/api/comments/${id}`, { headers: apiProxyHeaders(req) })
    const json = await res.json()

    if (!json.success || !json.data) {
      return new Response('Comment not found', { status: 404 })
    }

    const comment = json.data
    const truncated = comment.content.length > 160
      ? comment.content.slice(0, 160) + '…'
      : comment.content

    return new ImageResponse(
      (
        <div
          style={{
            width: 1200,
            height: 630,
            display: 'flex',
            background: '#08080a',
            fontFamily: 'Inter, system-ui, sans-serif',
            color: 'white',
          }}
        >
          {/* Left accent stripe */}
          <div
            style={{
              width: 6,
              background: 'linear-gradient(to bottom, #FF6B35, #CF3E81)',
              flexShrink: 0,
            }}
          />

          {/* Content area */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              padding: '56px 64px 48px 56px',
            }}
          >
            {/* Top: event context + logo */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              {/* Event badge */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {comment.eventName && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, color: '#6B6B80' }}>
                    {comment.eventLeague && (
                      <>
                        <span style={{ color: '#FF6B35', fontWeight: 600, textTransform: 'uppercase', fontSize: 14, letterSpacing: 1 }}>
                          {comment.eventLeague}
                        </span>
                        <span style={{ color: '#2A2A35' }}>·</span>
                      </>
                    )}
                    <span>{comment.eventName}</span>
                  </div>
                )}
              </div>

              {/* Logo */}
              <div style={{ display: 'flex', fontSize: 28, fontWeight: 800, letterSpacing: -0.5, flexShrink: 0 }}>
                <span style={{ color: '#FF6B35' }}>LA&nbsp;</span>
                <span style={{ color: '#ffffff' }}>NETA</span>
              </div>
            </div>

            {/* Middle: comment — the hero */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24, marginTop: 8, marginBottom: 8 }}>
              {/* Author */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                {comment.user.imageUrl && (
                  <img
                    src={comment.user.imageUrl}
                    width={44}
                    height={44}
                    style={{ borderRadius: '50%' }}
                  />
                )}
                <span style={{ fontSize: 20, fontWeight: 600, color: '#e8e8f0' }}>
                  {comment.user.firstName} {comment.user.lastName?.[0]}.
                </span>
              </div>

              {/* Quote text */}
              <div
                style={{
                  fontSize: 36,
                  lineHeight: 1.4,
                  fontWeight: 400,
                  color: '#e8e8f0',
                  maxHeight: 210,
                  overflow: 'hidden',
                }}
              >
                {truncated}
              </div>
            </div>

            {/* Bottom: stats + domain */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 24, fontSize: 17, color: '#6B6B80' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#ef4444' }}>♥</span>
                  <span style={{ fontWeight: 600, color: '#9B9BAA' }}>{comment.likesCount}</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  💬
                  <span style={{ fontWeight: 600, color: '#9B9BAA' }}>{comment.repliesCount}</span>
                </span>
              </div>
              <span style={{ fontSize: 16, color: '#3A3A45' }}>app.laneta.ai</span>
            </div>
          </div>
        </div>
      ),
      { width: 1200, height: 630 }
    )
  } catch {
    return new Response('Failed to generate image', { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { email } = body

    if (!email || typeof email !== 'string' || email.length > 254 || !EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Invalid email address' },
        { status: 400 }
      )
    }

    // TODO: Integrate with email service (SendGrid, Mailchimp, etc.)
    // Endpoint is a stub — no emails are sent or persisted yet.
    return NextResponse.json({
      success: true,
      message: 'Subscription registered (pending integration)',
    })
  } catch (error: unknown) {
    console.error('Submit offer error:', error)
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}

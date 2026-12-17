import { describe, expect, it } from 'vitest'
import { proxyBody, proxyStatus } from '@/lib/proxy-body'

describe('proxyBody / proxyStatus', () => {
  it('passes a JSON body and its status through', () => {
    expect(proxyBody(200, '{"success":true,"data":1}')).toEqual({ success: true, data: 1 })
    expect(proxyStatus(200, '{}')).toBe(200)
    expect(proxyBody(400, '{"success":false,"error":"x"}')).toEqual({ success: false, error: 'x' })
    expect(proxyStatus(400, '{}')).toBe(400)
  })

  it("keeps a missing route's 404 when the body is an HTML page", () => {
    const html = '<!DOCTYPE html><html><body>404: This page could not be found.</body></html>'
    expect(proxyStatus(404, html)).toBe(404)
    expect(proxyBody(404, html)).toEqual({ success: false, error: 'Not found' })
  })

  it('keeps an upstream 5xx with a non-JSON body', () => {
    expect(proxyStatus(502, 'Bad Gateway')).toBe(502)
    expect(proxyBody(502, 'Bad Gateway')).toEqual({ success: false, error: 'Upstream error' })
  })

  it('turns a 2xx with a non-JSON body into 502', () => {
    expect(proxyStatus(200, '<html></html>')).toBe(502)
    expect(proxyStatus(204, '')).toBe(502)
  })
})

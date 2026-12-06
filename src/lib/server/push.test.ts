import { describe, expect, it } from 'vitest'
import { isAllowedPushEndpoint, istanbulDay } from './push'

describe('isAllowedPushEndpoint', () => {
  it('bilinen bildirim servislerini kabul eder', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true)
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QAbc')).toBe(true)
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true)
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true)
  })
  it('başka adresleri reddeder', () => {
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false)
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false)
    expect(isAllowedPushEndpoint('https://evil.com/fcm.googleapis.com')).toBe(false)
    expect(isAllowedPushEndpoint('https://push.apple.com.evil.com/x')).toBe(false)
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest')).toBe(false)
    expect(isAllowedPushEndpoint('not a url')).toBe(false)
  })
})

describe('istanbulDay', () => {
  it('UTC gece yarısından önce İstanbul ertesi gündedir', () => {
    expect(istanbulDay(new Date('2026-12-06T22:30:00Z'))).toBe('2026-12-07')
    expect(istanbulDay(new Date('2026-12-06T06:00:00Z'))).toBe('2026-12-06')
  })
})

import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/* Yayındaki sürümün kimliği. Telefona eklenen uygulama (PWA) günlerce açık
   kalıp eski kodu çalıştırabiliyor; istemci bunu kendi derleme kimliğiyle
   karşılaştırıp yeni sürüm varsa sayfayı tazeler (UpdateWatcher). */
export function GET() {
  return NextResponse.json(
    { id: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev' },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

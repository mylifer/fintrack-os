import type { Metadata, Viewport } from 'next'
import { Geist } from 'next/font/google'
import { cookies, headers } from 'next/headers'
import Script from 'next/script'
import './globals.css'
import { SpeedInsights } from '@vercel/speed-insights/next';
import { cn } from "@/lib/utils";
import { ServiceWorkerRegistrar } from '@/components/pwa/ServiceWorkerRegistrar'
import { UpdateWatcher } from '@/components/pwa/UpdateWatcher'
import { SidebarVariantProvider } from '@/components/layout/SidebarVariantProvider'
import { SIDEBAR_VARIANT_COOKIE, parseSidebarVariant } from '@/lib/sidebar-variant'
import { InvestmentsViewProvider } from '@/components/layout/InvestmentsViewProvider'
import { INVESTMENTS_VIEW_COOKIE, parseInvestmentsView } from '@/lib/investments-view'
import { PaymentsViewProvider } from '@/components/layout/PaymentsViewProvider'
import { PAYMENTS_VIEW_COOKIE, parsePaymentsView } from '@/lib/payments-view'
import { SIDEBAR_FAV_H_COOKIE, parseFavHeight } from '@/lib/sidebar-fav-height'

const geist = Geist({ subsets: ['latin'], variable: '--font-sans' })

export const metadata: Metadata = {
  title: 'FinTrack OS',
  description: 'Kişisel bütçe ve finans takip platformu',
  applicationName: 'FinTrack OS',
  // iOS ana ekrana eklenince standalone (tarayıcı çubuğu olmadan) açılır
  appleWebApp: {
    capable: true,
    title: 'FinTrack OS',
    statusBarStyle: 'black-translucent',
  },
}

export const viewport: Viewport = {
  // iOS'ta ana ekrandan açılınca durum çubuğu içeriğin ÜSTÜNE biner
  // (appleWebApp.statusBarStyle: 'black-translucent'). Güvenli alanı
  // boşaltabilmek için env(safe-area-inset-*) gerekir; o değerler yalnız
  // viewport-fit=cover ile dolar — yoksa hepsi 0 kalır ve üst çubuk saatin
  // altında ezilir. Güvenli alanlar globals.css'te --safe-top/--safe-bottom.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // Per-request CSP nonce set by proxy.ts on the x-nonce request header.
  // The inline theme <Script> below must carry it so it is allowed under
  // script-src 'self' 'nonce-...'. Reading headers() opts this tree into
  // dynamic rendering, which is required for nonce-based CSP.
  const nonce = (await headers()).get('x-nonce') ?? undefined

  // Kenar çubuğu görünümü çerezden okunur, böylece sunucu doğru varyantı basar;
  // istemcide düzeltme (ve görünür sıçrama) gerekmez.
  // Aynı gerekçeyle Yatırımlar görünümü de çerezden okunur (Ayarlar'dan ya da
  // sayfadaki seçiciden değiştirilebiliyor).
  const cookieStore = await cookies()
  const sidebarVariant  = parseSidebarVariant(cookieStore.get(SIDEBAR_VARIANT_COOKIE)?.value)
  const investmentsView = parseInvestmentsView(cookieStore.get(INVESTMENTS_VIEW_COOKIE)?.value)
  const paymentsView    = parsePaymentsView(cookieStore.get(PAYMENTS_VIEW_COOKIE)?.value)
  // Kenar çubuğundaki Favoriler bloğunun son ölçülen boyu: hesaplar yüklenene
  // kadar yeri bu boyda ayrılır, menü sonradan aşağı kaymaz (SidebarPanel).
  const favH = parseFavHeight(cookieStore.get(SIDEBAR_FAV_H_COOKIE)?.value)

  return (
    <html lang="tr" className={cn("h-full", geist.variable, "font-sans")} style={{ '--sb-fav-h': `${favH}px` } as React.CSSProperties} suppressHydrationWarning>
      <body className="min-h-full bg-background text-foreground antialiased">
        {/* Anti-FOUC: restore saved theme before first paint */}
        <Script
          id="theme-restore"
          strategy="beforeInteractive"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem('fintrack-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}` }}
        />
        <SidebarVariantProvider initial={sidebarVariant}>
          <InvestmentsViewProvider initial={investmentsView}>
            <PaymentsViewProvider initial={paymentsView}>
              {children}
            </PaymentsViewProvider>
          </InvestmentsViewProvider>
        </SidebarVariantProvider>
        <ServiceWorkerRegistrar />
        <UpdateWatcher />
        <SpeedInsights />
      </body>
    </html>
  )
}

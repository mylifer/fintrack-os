'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { enterApp, isSignupClosed } from '@/lib/auth'
import { Input } from '@/components/ui/Input'
import { Button, buttonVariants } from '@/components/ui/button'

export default function RegisterPage() {
  const router = useRouter()
  const [email, setEmail]         = useState('')
  const [password, setPassword]   = useState('')
  const [confirm, setConfirm]     = useState('')
  const [error, setError]         = useState('')
  const [loading, setLoading]     = useState(false)
  const [emailSent, setEmailSent] = useState(false)
  // null: henüz bilinmiyor — form bir an görünüp kaybolmasın
  const [closed, setClosed]       = useState<boolean | null>(null)

  useEffect(() => {
    let alive = true
    isSignupClosed().then(v => { if (alive) setClosed(v) })
    return () => { alive = false }
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')

    if (password !== confirm) { setError('Şifreler eşleşmiyor.'); return }
    // Sunucu tarafı zorunluluk Supabase proje şifre politikasıyla uygulanır;
    // buradaki kontrol yalnızca istemci UX'i içindir.
    if (password.length < 12) { setError('Şifre en az 12 karakter olmalıdır.'); return }

    setLoading(true)
    // Doğrulama bağlantısı /auth/callback'e döner: kod orada oturuma çevrilir ve
    // kullanıcı ayrıca giriş yapmadan uygulamaya düşer. Adres Supabase'in izinli
    // yönlendirme listesinde yoksa Site URL'e düşülür (proxy oradan da yakalar).
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    })
    setLoading(false)

    if (error) {
      if (error.code === 'signup_disabled') { setClosed(true); return }
      // Ham Supabase mesajını UI'a sızdırma; "user already registered" gibi
      // hesap sayımına imkan veren yanıtları jenerik bir mesaja indirge.
      setError('Kayıt oluşturulamadı. Bilgilerini kontrol edip tekrar dene.')
      return
    }

    // session null ise mail onayı bekleniyor — kullanıcı bu cihazda HENÜZ aktif
    // değil, dolayısıyla işaretçiye de dokunmuyoruz (bkz. aşağıdaki not).
    if (!data.session) {
      setEmailSent(true)
      return
    }

    // Paylaşılan cihaz: giriş sayfasıyla AYNI koruma (bkz. lib/auth enterApp).
    // Eskiden burası eksikti — /register üzerinden gelen ilk kullanıcı
    // `ft_last_uid`'i hiç yazmıyordu, bu yüzden ondan sonra giriş yapan ikinci
    // kullanıcıda login sayfasının `switched` kontrolü sessizce false kalıyor ve
    // clearLocalData hiç çağrılmıyordu. (Güvenlik denetimi 2026-08-29, bulgu F3.)
    // İşaretçi yalnızca session VARKEN yazılır: onay bekleyen bir kayıtta
    // kullanıcı henüz oturum açmış değildir ve işaretçiyi şimdiden ona
    // devretmek, gerçek girişte birinci savunma katmanını kör ederdi.
    await enterApp(data.user?.id, href => router.push(href), 'register')
  }

  if (closed === null) return <div className="min-h-screen bg-background" aria-busy="true" />

  if (closed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <h1 className="text-xl font-semibold text-foreground mb-2">Yeni kayıt kapalı</h1>
          <p className="text-sm text-muted-foreground mb-6">
            FinTrack şu an yeni hesap almıyor. Bir davet bağlantısıyla geldiysen, seni davet eden kişiden
            kaydı açmasını iste. Hesabın varsa giriş yapabilirsin.
          </p>
          <Link href="/login" className={buttonVariants({ size: 'sm' })}>Giriş Yap</Link>
        </div>
      </div>
    )
  }

  if (emailSent) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <div className="text-4xl mb-4">✉️</div>
          <h1 className="text-xl font-semibold text-foreground mb-2">E-postanı doğrula</h1>
          <p className="text-sm text-muted-foreground mb-6">
            <span className="font-medium text-foreground">{email}</span> adresine bir doğrulama linki gönderdik.
            Linke tıkladıktan sonra giriş yapabilirsin.
          </p>
          <Link href="/login" className="text-sm text-foreground font-medium hover:underline">
            Giriş Yap →
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold text-foreground">Kayıt Ol</h1>
          <p className="text-sm text-muted-foreground mt-1">Yeni bir FinTrack OS hesabı oluştur</p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="E-posta"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="ornek@email.com"
            autoComplete="email"
            required
          />
          <Input
            label="Şifre"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete="new-password"
            required
          />
          <Input
            label="Şifre Tekrar"
            type="password"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            placeholder="••••••••"
            autoComplete="new-password"
            required
          />

          {error && <p className="text-xs text-destructive">{error}</p>}

          <Button type="submit" loading={loading} fullWidth className="mt-1">
            Hesap Oluştur
          </Button>
        </form>

        <p className="text-sm text-muted-foreground text-center mt-6">
          Zaten hesabın var mı?{' '}
          <Link href="/login" className="text-foreground font-medium hover:underline">
            Giriş Yap
          </Link>
        </p>
      </div>
    </div>
  )
}

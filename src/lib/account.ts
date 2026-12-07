import { createClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clearLocalData } from './auth'
import { removeAllReceipts } from './receipts'
import { removeAllDocuments } from './account-documents'

/* ── Hesap yaşam döngüsü (Ayarlar → Hesap) ───────────────────────────────────
   Şifre/e-posta değiştirme ve hesap silme gibi geri dönüşü zor işlemler, kilidi
   açık bırakılmış bir cihazda başkası yapamasın diye MEVCUT şifreyi ister. */

/** Mevcut şifreyi, açık oturuma DOKUNMADAN doğrular: ayrı, kalıcı olmayan bir
 *  istemciyle giriş denenir ve açılan geçici oturum hemen kapatılır. Ana
 *  istemcide signInWithPassword kullanmak aal2 oturumunu aal1'e düşürürdü. */
export async function verifyCurrentPassword(email: string, password: string): Promise<boolean> {
  const probe = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'fintrack-password-probe',
      },
    },
  )
  const { error } = await probe.auth.signInWithPassword({ email, password })
  if (error) return false
  await probe.auth.signOut({ scope: 'local' })
  return true
}

/** Hesabı ve buluttaki TÜM verisini kalıcı olarak siler (0013 →
 *  delete_my_account), ardından cihazdaki kalıntıyı temizleyip giriş
 *  sayfasına HARD navigasyon yapar.
 *
 *  Fiş dosyaları RPC'den ÖNCE silinmek zorunda (aşağıya bakın), bu yüzden
 *  işlem tam atomik değildir. Riski daraltmak için önce yan etkisiz bir ön
 *  kontrol yapılır (oturum + 2FA şartı + 0013'ün uygulanmış olması); hata
 *  mesajı da dosyaların silinip silinmediğini DOĞRU söyler. */
export async function deleteMyAccount(): Promise<void> {
  // Ön kontrol: delete_my_account'ın reddedeceği durumları (oturum yok, aal2
  // eksik, migration uygulanmamış) hiçbir şeye dokunmadan yakala.
  const pre = await supabase.rpc('mfa_satisfied')
  if (pre.error) {
    throw new Error(pre.error.code === 'PGRST202'
      ? 'Sunucu tarafı hazır değil (0013 migration uygulanmamış). Hiçbir veri silinmedi.'
      : 'Hesap silinemedi. Hiçbir veri silinmedi.')
  }
  if (pre.data !== true) {
    throw new Error('Hesap silinemedi: iki adımlı doğrulama gerekli. Tekrar giriş yapıp deneyin. Hiçbir veri silinmedi.')
  }

  // Fiş dosyaları ÖNCE: delete_my_account SQL'den Storage'ı silemez; hesap
  // gittikten sonra bu dosyalara kimse erişip silemezdi (0019).
  try {
    await removeAllReceipts()
  } catch (err) {
    console.error('[account:delete:receipts]', err)
    // Toplu silme sayfa sayfa ilerler: hata ortada da çıkmış olabilir.
    throw new Error('Fiş dosyaları silinemedi; bazı fiş fotoğrafları silinmiş olabilir. Hesabınız ve kayıtlarınız duruyor, tekrar deneyin.')
  }
  // Belge arşivi dosyaları da aynı gerekçeyle önce (0032)
  try {
    await removeAllDocuments()
  } catch (err) {
    console.error('[account:delete:documents]', err)
    throw new Error('Arşivdeki belgeler silinemedi; bazıları silinmiş olabilir. Hesabınız ve kayıtlarınız duruyor, tekrar deneyin.')
  }

  const { error } = await supabase.rpc('delete_my_account')
  if (error) {
    console.error('[account:delete:rpc]', error)
    throw new Error('Hesap silinemedi. Fiş fotoğrafları silinmiş olabilir; hesabınız ve kayıtlarınız duruyor. Tekrar deneyin.')
  }

  try {
    await clearLocalData()
  } catch (err) {
    console.error('[account:delete:clearLocalData]', err)
  }
  try {
    // Kullanıcı artık yok: global çıkış sunucuda hata verir, yalnız yerel oturum
    await supabase.auth.signOut({ scope: 'local' })
  } catch (err) {
    console.error('[account:delete:signOut]', err)
  } finally {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- bilinçli HARD reload: bellekteki store'lar silinen hesabın verisini taşır
    window.location.assign('/login')
  }
}

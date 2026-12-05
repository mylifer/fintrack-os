import { redirect } from 'next/navigation'

/* Liste Kişiler sayfasına katıldı (sekme: Alıcılar). Detay sayfası
   /alicilar/[id] yerinde durur. */
export default function AlicilarRedirect() {
  redirect('/kisiler?tur=alici')
}

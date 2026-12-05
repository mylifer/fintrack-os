import { redirect } from 'next/navigation'

/* Liste Kişiler sayfasına katıldı (sekme: Aile üyeleri). Detay sayfası
   /aile-uyeleri/[id] yerinde durur. */
export default function AileUyeleriRedirect() {
  redirect('/kisiler?tur=aile')
}

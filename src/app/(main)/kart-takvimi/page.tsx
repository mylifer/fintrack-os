import { redirect } from 'next/navigation'

/* Kart Takvimi Ödeme Takibi'ne katıldı: kartın ekstre günleri "Kart ayarları"
   penceresinde, aya özel kesim / son ödeme tarihleri o ayın ödeme penceresinde.
   Eski adres (yer imleri, bildirim bağlantıları) Ödeme Takibi'ne gider. */
export default function CardCalendarRedirect() {
  redirect('/payments')
}

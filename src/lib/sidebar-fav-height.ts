/* Kenar çubuğundaki Favoriler bloğunun son ölçülen boyu (px). Çerezde tutulur;
   kök layout onu sunucuda `--sb-fav-h` olarak <html>'e yazar. Hesaplar
   veritabanından gelene kadar favorilerin yeri bu boyda boş tutulur, altındaki
   menü sonradan aşağı kaymaz (bkz. SidebarPanel). */
export const SIDEBAR_FAV_H_COOKIE = 'fintrack-sidebar-fav-h'

export function parseFavHeight(v: string | undefined): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(800, Math.max(0, n)) : 0
}

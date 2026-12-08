'use client'

import { SidebarPanel } from '@/components/layout/sidebar/SidebarPanel'
import { SettingsPanel } from '@/components/settings/SettingsPanel'

/* Masaüstü kenar çubuğu. Eskiden Ayarlar > Görünüm'den seçilen dört düzen
   vardı; kullanıcı talebiyle (8 Ara 2026) yalnızca "Sade" (SidebarPanel) kaldı. */
export function Sidebar() {
  return (
    <>
      <SidebarPanel />
      {/* Ayarlar'da kenar çubuğunun yanında açılan bölüm katmanı */}
      <SettingsPanel />
    </>
  )
}

/** Tarayıcı deposu temizlenince (çıkış, hesap değişimi; auth.ts clearBrowserStorage)
 *  duyurulur: depodakini bellekte de tutan modüller kopyalarını atar. */
export const STORAGE_CLEARED_EVENT = 'fintrack:storage-cleared'

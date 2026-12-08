// Tabler'ın tek ikon dosyaları (CategoryIcon → LAZY_ICONS). Paket bunlar için
// tip yayımlamıyor; her biri varsayılan dışa aktarım olarak tek bir ikon verir.
declare module '@tabler/icons-react/dist/esm/icons/*.mjs' {
  const Icon: import('@tabler/icons-react').TablerIcon
  export default Icon
}

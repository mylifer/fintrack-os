'use client'

import { useState, useEffect, createElement } from 'react'
import { NOTO_TO_TABLER } from '@/lib/legacy-icon-map'
import { COLOR_PALETTE, DEFAULT_ICON, DEFAULT_COLOR } from '@/lib/category-palette'
import {
  IconWallet, IconCreditCard, IconCash, IconTrendingUp, IconBuildingBank,
  IconBriefcase, IconGift, IconReceipt, IconCoin, IconScale, IconPackage,
  IconPigMoney, IconHeartHandshake, IconArrowUpRight, IconArrowDownLeft,
  IconChartBar, IconMoneybag,
  IconShoppingCart, IconToolsKitchen2, IconCoffee, IconBeer, IconPizza,
  IconSalad, IconBottle, IconMeat,
  IconCar, IconBus, IconTrain, IconPlane, IconBike, IconGasStation, IconParking,
  IconMotorbike, IconSailboat, IconRoad,
  IconHome, IconKey, IconHammer, IconTool, IconBolt, IconDroplet, IconFlame,
  IconWifi, IconPhone, IconDeviceTv, IconSofa, IconBuilding, IconShield,
  IconSpray, IconSettings,
  IconBuildingHospital, IconStethoscope, IconPill, IconBrain, IconHeart,
  IconActivity, IconBarbell, IconBabyCarriage, IconDental, IconRun,
  IconDeviceGamepad2, IconMusic, IconMovie, IconBook, IconTicket,
  IconHeadphones, IconCamera, IconSun, IconConfetti,
  IconShoppingBag, IconDeviceLaptop, IconDeviceDesktop, IconPencil,
  IconSmoking, IconBackpack, IconHanger, IconDiamond,
  IconSchool, IconStar, IconLeaf, IconRefresh, IconPhoneCall,
  IconSparkles, IconWand, IconFish, IconTree,
  type TablerIcon,
} from '@tabler/icons-react'
import {
  Wallet, CreditCard, Banknote, PiggyBank, Coins, TrendingUp, TrendingDown,
  Receipt, HandCoins, BadgePercent, Landmark, BadgeDollarSign,
  ShoppingCart, ShoppingBag, Store, Tag, Package, Shirt, Watch, Gem, Scissors, Backpack,
  UtensilsCrossed, Utensils, Coffee, Pizza, Apple, ChefHat, Salad, Wine, IceCream,
  Car, Bus, Train, Plane, Fuel, Zap, ParkingCircle, Bike, Ship, Truck,
  Home, Hammer, Wrench, Lightbulb, Droplets, Flame, Wifi, Phone, Tv, Key, Sofa, Building,
  Heart, Activity, Pill, Dumbbell, Baby, Brain, Stethoscope,
  Music, Gamepad2, Film, BookOpen, Ticket, Headphones, Camera,
  Globe, Shield, Scale, Briefcase, GraduationCap, Gift, Star, Sun, Leaf,
  Cigarette, Sparkles, RefreshCw, MapPin, Monitor, Pencil,
  type LucideIcon,
} from 'lucide-react'

/* ── Legacy Lucide map (backward compat for existing DB data) ─────── */
export const ICON_MAP: Record<string, LucideIcon> = {
  Wallet, CreditCard, Banknote, PiggyBank, Coins, TrendingUp, TrendingDown,
  Receipt, HandCoins, BadgePercent, Landmark, BadgeDollarSign,
  ShoppingCart, ShoppingBag, Store, Tag, Package, Shirt, Watch, Gem, Scissors, Backpack,
  UtensilsCrossed, Utensils, Coffee, Pizza, Apple, ChefHat, Salad, Wine, IceCream,
  Car, Bus, Train, Plane, Fuel, Zap, ParkingCircle, Bike, Ship, Truck,
  Home, Hammer, Wrench, Lightbulb, Droplets, Flame, Wifi, Phone, Tv, Key, Sofa, Building,
  Heart, Activity, Pill, Dumbbell, Baby, Brain, Stethoscope,
  Music, Gamepad2, Film, BookOpen, Ticket, Headphones, Camera,
  Globe, Shield, Scale, Briefcase, GraduationCap, Gift, Star, Sun, Leaf,
  Cigarette, Sparkles, RefreshCw, MapPin, Monitor, Pencil,
}

/* ── Static Tabler map (pre-loaded, zero layout shift) ───────────── */
export const TABLER_MAP: Record<string, TablerIcon> = {
  'wallet':              IconWallet,
  'credit-card':         IconCreditCard,
  'cash':                IconCash,
  'trending-up':         IconTrendingUp,
  'building-bank':       IconBuildingBank,
  'briefcase':           IconBriefcase,
  'gift':                IconGift,
  'receipt':             IconReceipt,
  'coin':                IconCoin,
  'scale':               IconScale,
  'package':             IconPackage,
  'pig-money':           IconPigMoney,
  'heart-handshake':     IconHeartHandshake,
  'arrow-up-right':      IconArrowUpRight,
  'arrow-down-left':     IconArrowDownLeft,
  'chart-bar':           IconChartBar,
  'moneybag':            IconMoneybag,
  'shopping-cart':       IconShoppingCart,
  'tools-kitchen-2':     IconToolsKitchen2,
  'coffee':              IconCoffee,
  'beer':                IconBeer,
  'pizza':               IconPizza,
  'salad':               IconSalad,
  'bottle':              IconBottle,
  'meat':                IconMeat,
  'car':                 IconCar,
  'bus':                 IconBus,
  'train':               IconTrain,
  'plane':               IconPlane,
  'bike':                IconBike,
  'gas-station':         IconGasStation,
  'parking':             IconParking,
  'motorbike':           IconMotorbike,
  'sailboat':            IconSailboat,
  'road':                IconRoad,
  'home':                IconHome,
  'key':                 IconKey,
  'hammer':              IconHammer,
  'tool':                IconTool,
  'bolt':                IconBolt,
  'droplet':             IconDroplet,
  'flame':               IconFlame,
  'wifi':                IconWifi,
  'phone':               IconPhone,
  'device-tv':           IconDeviceTv,
  'sofa':                IconSofa,
  'building':            IconBuilding,
  'shield':              IconShield,
  'spray':               IconSpray,
  'settings':            IconSettings,
  'building-hospital':   IconBuildingHospital,
  'stethoscope':         IconStethoscope,
  'pill':                IconPill,
  'brain':               IconBrain,
  'heart':               IconHeart,
  'activity':            IconActivity,
  'barbell':             IconBarbell,
  'baby-carriage':       IconBabyCarriage,
  'dental':              IconDental,
  'run':                 IconRun,
  'device-gamepad-2':    IconDeviceGamepad2,
  'music':               IconMusic,
  'movie':               IconMovie,
  'book':                IconBook,
  'ticket':              IconTicket,
  'headphones':          IconHeadphones,
  'camera':              IconCamera,
  'sun':                 IconSun,
  'confetti':            IconConfetti,
  'shopping-bag':        IconShoppingBag,
  'device-laptop':       IconDeviceLaptop,
  'device-desktop':      IconDeviceDesktop,
  'pencil':              IconPencil,
  'smoking':             IconSmoking,
  'backpack':            IconBackpack,
  'hanger':              IconHanger,
  'diamond':             IconDiamond,
  'school':              IconSchool,
  'star':                IconStar,
  'leaf':                IconLeaf,
  'refresh':             IconRefresh,
  'phone-call':          IconPhoneCall,
  'sparkles':            IconSparkles,
  'wand':                IconWand,
  'fish':                IconFish,
  'tree':                IconTree,
}

/* ── Color palette ────────────────────────────────────────────────── */
/* Değerler artık lib/category-palette.ts'te (yaprak modül): store ve otomatik
   ikon önericisi bu ağır istemci bileşenini import etmeden paleti kullanabilsin
   diye. Var olan import noktaları bozulmasın diye buradan yeniden dışa aktarılır. */
export { COLOR_PALETTE, DEFAULT_ICON, DEFAULT_COLOR }

/* ── Dynamic fallback for icons not in the static map ───────────── */
/* Otomatik ikon önericisinin (category-icon-suggest) ve eski Noto eşleşmesinin
   seçip statik haritada olmayan ikonları TEK TEK yüklenir (ikon başına ~1 KB).
   Eskiden bunlar için 6000+ ikonluk paketin tamamı (~500 KB gz) iniyordu.
   Yalnız simge seçiciden elle seçilmiş nadir bir ikon tam paketi yükler.
   Emoji ve ikon adına benzemeyen değerler hiç yükleme yapmaz.
   Not: şablonlu import (`icons/${ad}.mjs`) denendi; Turbopack 6000 ikonun
   yükleyici listesini (~210 KB gz) her sayfanın açılış paketine koyuyor. */
type IconModule = { default: TablerIcon }
const LAZY_ICONS: Record<string, () => Promise<IconModule>> = {
  'ad': () => import('@tabler/icons-react/dist/esm/icons/IconAd.mjs'),
  'alert-triangle': () => import('@tabler/icons-react/dist/esm/icons/IconAlertTriangle.mjs'),
  'apple': () => import('@tabler/icons-react/dist/esm/icons/IconApple.mjs'),
  'arrows-exchange': () => import('@tabler/icons-react/dist/esm/icons/IconArrowsExchange.mjs'),
  'bath': () => import('@tabler/icons-react/dist/esm/icons/IconBath.mjs'),
  'beach': () => import('@tabler/icons-react/dist/esm/icons/IconBeach.mjs'),
  'bed': () => import('@tabler/icons-react/dist/esm/icons/IconBed.mjs'),
  'bread': () => import('@tabler/icons-react/dist/esm/icons/IconBread.mjs'),
  'building-estate': () => import('@tabler/icons-react/dist/esm/icons/IconBuildingEstate.mjs'),
  'building-monument': () => import('@tabler/icons-react/dist/esm/icons/IconBuildingMonument.mjs'),
  'building-skyscraper': () => import('@tabler/icons-react/dist/esm/icons/IconBuildingSkyscraper.mjs'),
  'building-store': () => import('@tabler/icons-react/dist/esm/icons/IconBuildingStore.mjs'),
  'bulb': () => import('@tabler/icons-react/dist/esm/icons/IconBulb.mjs'),
  'burger': () => import('@tabler/icons-react/dist/esm/icons/IconBurger.mjs'),
  'cake': () => import('@tabler/icons-react/dist/esm/icons/IconCake.mjs'),
  'calendar-repeat': () => import('@tabler/icons-react/dist/esm/icons/IconCalendarRepeat.mjs'),
  'cloud': () => import('@tabler/icons-react/dist/esm/icons/IconCloud.mjs'),
  'coins': () => import('@tabler/icons-react/dist/esm/icons/IconCoins.mjs'),
  'cup': () => import('@tabler/icons-react/dist/esm/icons/IconCup.mjs'),
  'currency-bitcoin': () => import('@tabler/icons-react/dist/esm/icons/IconCurrencyBitcoin.mjs'),
  'currency-dollar': () => import('@tabler/icons-react/dist/esm/icons/IconCurrencyDollar.mjs'),
  'device-mobile': () => import('@tabler/icons-react/dist/esm/icons/IconDeviceMobile.mjs'),
  'device-watch': () => import('@tabler/icons-react/dist/esm/icons/IconDeviceWatch.mjs'),
  'egg-fried': () => import('@tabler/icons-react/dist/esm/icons/IconEggFried.mjs'),
  'eyeglass': () => import('@tabler/icons-react/dist/esm/icons/IconEyeglass.mjs'),
  'gavel': () => import('@tabler/icons-react/dist/esm/icons/IconGavel.mjs'),
  'glass-full': () => import('@tabler/icons-react/dist/esm/icons/IconGlassFull.mjs'),
  'horse-toy': () => import('@tabler/icons-react/dist/esm/icons/IconHorseToy.mjs'),
  'ice-cream': () => import('@tabler/icons-react/dist/esm/icons/IconIceCream.mjs'),
  'id': () => import('@tabler/icons-react/dist/esm/icons/IconId.mjs'),
  'license': () => import('@tabler/icons-react/dist/esm/icons/IconLicense.mjs'),
  'luggage': () => import('@tabler/icons-react/dist/esm/icons/IconLuggage.mjs'),
  'map-pin': () => import('@tabler/icons-react/dist/esm/icons/IconMapPin.mjs'),
  'masks-theater': () => import('@tabler/icons-react/dist/esm/icons/IconMasksTheater.mjs'),
  'palette': () => import('@tabler/icons-react/dist/esm/icons/IconPalette.mjs'),
  'paw': () => import('@tabler/icons-react/dist/esm/icons/IconPaw.mjs'),
  'plant-2': () => import('@tabler/icons-react/dist/esm/icons/IconPlant2.mjs'),
  'receipt-tax': () => import('@tabler/icons-react/dist/esm/icons/IconReceiptTax.mjs'),
  'report-money': () => import('@tabler/icons-react/dist/esm/icons/IconReportMoney.mjs'),
  'robot': () => import('@tabler/icons-react/dist/esm/icons/IconRobot.mjs'),
  'scissors': () => import('@tabler/icons-react/dist/esm/icons/IconScissors.mjs'),
  'shoe': () => import('@tabler/icons-react/dist/esm/icons/IconShoe.mjs'),
  'swimming': () => import('@tabler/icons-react/dist/esm/icons/IconSwimming.mjs'),
  'tent': () => import('@tabler/icons-react/dist/esm/icons/IconTent.mjs'),
  'test-pipe': () => import('@tabler/icons-react/dist/esm/icons/IconTestPipe.mjs'),
  'trash': () => import('@tabler/icons-react/dist/esm/icons/IconTrash.mjs'),
  'truck-delivery': () => import('@tabler/icons-react/dist/esm/icons/IconTruckDelivery.mjs'),
  'vaccine': () => import('@tabler/icons-react/dist/esm/icons/IconVaccine.mjs'),
  'wash-machine': () => import('@tabler/icons-react/dist/esm/icons/IconWashMachine.mjs'),
}
const loadedIcons = new Map<string, TablerIcon>()
let allTablerIcons: Record<string, TablerIcon> | null = null
let allPromise: Promise<void> | null = null
const pending = new Map<string, Promise<void>>()
const TABLER_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

function ensureAllTablerIcons(): Promise<void> {
  if (!allPromise) {
    allPromise = import('@tabler/icons-react')
      .then(mod => { allTablerIcons = mod as unknown as Record<string, TablerIcon> })
      .catch(() => { allPromise = null })
  }
  return allPromise
}

function ensureTablerIcon(name: string): Promise<void> {
  if (loadedIcons.has(name) || !TABLER_NAME.test(name)) return Promise.resolve()
  const lazy = Object.hasOwn(LAZY_ICONS, name) ? LAZY_ICONS[name] : null
  if (!lazy) return ensureAllTablerIcons()
  let p = pending.get(name)
  if (!p) {
    p = lazy()
      .then(mod => { loadedIcons.set(name, mod.default) })
      .catch(() => {})
      .finally(() => { pending.delete(name) })
    pending.set(name, p)
  }
  return p
}

export function tablerComponentName(kebab: string): string {
  return 'Icon' + kebab.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('')
}

export function resolveTablerIcon(name: string): TablerIcon | null {
  if (Object.hasOwn(TABLER_MAP, name)) return TABLER_MAP[name]
  const one = loadedIcons.get(name)
  if (one) return one
  if (allTablerIcons) return allTablerIcons[tablerComponentName(name)] ?? null
  return null
}

/* ── CategoryIcon component ───────────────────────────────────────── */
interface CategoryIconProps {
  icon: string
  color?: string
  size?: number
  className?: string
}

export function CategoryIcon({ icon, color = DEFAULT_COLOR, size = 16, className = '' }: CategoryIconProps) {
  const containerSize = size + 10
  const radius = Math.round(containerSize * 0.28)

  // Legacy Iconify identifiers (e.g. "noto:money-bag") are resolved OFFLINE to a
  // bundled Tabler icon via the migration map — we NEVER hand a ':' string to a
  // network icon renderer. A category's `icon` is user-controllable (settable via
  // backup import), so an arbitrary "set:name" string must not be able to drive a
  // remote fetch to api.iconify.design. Known legacy names map to a bundled icon;
  // anything unknown collapses to the default icon. This keeps all rendering local.
  const resolvedIcon = icon.includes(':')
    ? (NOTO_TO_TABLER[icon]?.icon ?? DEFAULT_ICON)
    : icon

  // Static map, or the module-level cache once the full set has loaded — both
  // resolve synchronously during render (zero flash, no state round-trip).
  const syncIcon = resolveTablerIcon(resolvedIcon)

  // Not cached yet → lazy-load the full Tabler module. The loaded icon is kept
  // WITH its name so a later prop change never shows the previous icon.
  const [loaded, setLoaded] = useState<{ name: string; icon: TablerIcon } | null>(null)

  useEffect(() => {
    if (syncIcon || Object.hasOwn(ICON_MAP, resolvedIcon)) return
    let alive = true
    ensureTablerIcon(resolvedIcon).then(() => {
      const ic = resolveTablerIcon(resolvedIcon)
      if (alive && ic) setLoaded({ name: resolvedIcon, icon: ic })
    })
    return () => { alive = false }
  }, [resolvedIcon, syncIcon])

  const TIcon = syncIcon ?? (loaded?.name === resolvedIcon ? loaded.icon : null)

  if (TIcon) {
    return (
      <span
        className={`inline-flex items-center justify-center flex-shrink-0 ${className}`}
        style={{ width: containerSize, height: containerSize, borderRadius: radius, background: color }}
      >
        {/* Bileşen render'da yaratılmaz, statik haritadan/modül önbelleğinden
            SEÇİLİR — createElement bunu static-components kuralına takılmadan
            ifade eder (CategoryIconPicker.drawIcon ile aynı gerekçe). */}
        {createElement(TIcon, { size, style: { color: 'white' }, stroke: 1.75 })}
      </span>
    )
  }

  // Legacy Lucide icon name
  const LIcon = Object.hasOwn(ICON_MAP, resolvedIcon) ? ICON_MAP[resolvedIcon] : undefined
  if (LIcon) {
    return (
      <span
        className={`inline-flex items-center justify-center flex-shrink-0 ${className}`}
        style={{ width: containerSize, height: containerSize, borderRadius: radius, background: color }}
      >
        <LIcon size={size} color="white" strokeWidth={1.75} />
      </span>
    )
  }

  // Placeholder while dynamic icon is loading, or emoji fallback
  return (
    <span
      className={`inline-flex items-center justify-center flex-shrink-0 ${className}`}
      style={{ width: containerSize, height: containerSize, borderRadius: radius, background: `${color}22`, fontSize: size * 0.8 }}
    >
      {icon.length <= 2 ? (icon || '📦') : null}
    </span>
  )
}

/* ── Label helper ─────────────────────────────────────────────────── */
export function formatCategoryLabel(cat: { icon: string; name: string }): string {
  const hasIcon = Object.hasOwn(ICON_MAP, cat.icon) || cat.icon.includes(':') || Object.hasOwn(TABLER_MAP, cat.icon)
  return hasIcon ? cat.name : `${cat.icon} ${cat.name}`
}

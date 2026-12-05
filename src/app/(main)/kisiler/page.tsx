import { PeopleTabs, type PeopleTab } from '@/components/people/PeopleTabs'

/* Kişiler: Aile Üyeleri ve Alıcılar tek sayfada, iki sekme. İkisi AYRI
   kavramdır ve ayrı kalır (Person.role, işlemde familyMemberId /
   recipientId): sekme yalnız hangisinin listelendiğini seçer. */
export default async function KisilerPage({
  searchParams,
}: {
  searchParams: Promise<{ tur?: string }>
}) {
  const { tur } = await searchParams
  const tab: PeopleTab = tur === 'alici' ? 'alici' : 'aile'
  return <PeopleTabs tab={tab} />
}

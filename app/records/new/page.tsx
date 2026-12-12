import { notFound } from 'next/navigation'
import { requirePage } from '@/lib/auth'
import { FORMS } from '@/lib/fields'
import { tabForCategory } from '@/lib/perms'
import RecordForm from '@/app/_components/RecordForm'

export const dynamic = 'force-dynamic'

// /records/new?cat=lead — add a new entry to a tab. Needs EDIT on that tab.
export default async function NewRecord({ searchParams }: { searchParams: Promise<{ cat?: string }> }) {
  const { cat = '' } = await searchParams
  const spec = FORMS[cat]
  const tab = tabForCategory(cat)
  if (!spec || !tab) notFound()
  await requirePage(tab, 'edit')

  return (
    <>
      <h1 className="ph">Add {spec.noun}</h1>
      <p className="cap">Fill in what you know. Fields marked * are required.</p>
      <div className="card-pad"><RecordForm spec={spec} /></div>
    </>
  )
}

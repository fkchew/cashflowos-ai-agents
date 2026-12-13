// The add/edit form for each tab, described once. Each field is stored either in
// a real column of `records` (title, status, amount, due_date, notes) or in the
// free-form `meta` bag — matching exactly what each tab already displays.
// Safe for client and server.

export type Field = {
  key: string
  label: string
  type: 'text' | 'number' | 'date' | 'select' | 'textarea'
  store: 'col' | 'meta'
  options?: string[]
  required?: boolean
  /** Also mirror this value into these other places (keeps old and new readers in sync). */
  mirror?: { store: 'col' | 'meta'; key: string }[]
}

export type FormSpec = { category: string; noun: string; href: string; fields: Field[] }

export const FORMS: Record<string, FormSpec> = {
  lead: {
    category: 'lead', noun: 'lead', href: '/leads', fields: [
      { key: 'title', label: 'Name / company', type: 'text', store: 'col', required: true },
      { key: 'status', label: 'Stage', type: 'select', store: 'col', options: ['new', 'contacted', 'appointment', 'closed', 'nurture'] },
      { key: 'potential', label: 'Potential (RM)', type: 'number', store: 'meta', mirror: [{ store: 'col', key: 'amount' }] },
      { key: 'next', label: 'Next step', type: 'text', store: 'meta' },
      { key: 'due_date', label: 'Follow up by', type: 'date', store: 'col' },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
  customer: {
    category: 'customer', noun: 'customer', href: '/customers', fields: [
      { key: 'title', label: 'Customer', type: 'text', store: 'col', required: true },
      { key: 'status', label: 'Status', type: 'select', store: 'col', options: ['active', 'inactive'] },
      { key: 'owes', label: 'Owes (RM)', type: 'number', store: 'meta', mirror: [{ store: 'col', key: 'amount' }] },
      { key: 'last_touch', label: 'Last touch', type: 'date', store: 'meta' },
      { key: 'next', label: 'Next action', type: 'text', store: 'meta' },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
  task: {
    category: 'task', noun: 'task', href: '/tasks', fields: [
      { key: 'title', label: 'Task', type: 'text', store: 'col', required: true },
      { key: 'status', label: 'Status', type: 'select', store: 'col', options: ['open', 'done'] },
      { key: 'due_date', label: 'Due', type: 'date', store: 'col' },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
  content: {
    category: 'content', noun: 'content item', href: '/content', fields: [
      { key: 'title', label: 'Title', type: 'text', store: 'col', required: true },
      { key: 'format', label: 'Format', type: 'select', store: 'meta', options: ['post', 'reel', 'video', 'story', 'article', 'other'] },
      { key: 'platform', label: 'Platform', type: 'select', store: 'meta', options: ['Instagram', 'Facebook', 'TikTok', 'YouTube', 'Xiaohongshu', 'Website', 'Other'] },
      { key: 'status', label: 'Status', type: 'select', store: 'col', options: ['draft', 'scheduled', 'posted', 'skipped'] },
      { key: 'due_date', label: 'Date', type: 'date', store: 'col' },
      { key: 'views', label: 'Views', type: 'number', store: 'meta' },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
  cash_in: {
    category: 'cash_in', noun: 'money-in entry', href: '/cash-in', fields: [
      { key: 'title', label: 'What (e.g. Invoice #025)', type: 'text', store: 'col', required: true },
      { key: 'customer', label: 'From (customer)', type: 'text', store: 'meta' },
      { key: 'status', label: 'Status', type: 'select', store: 'col', options: ['paid', 'waiting', 'pending', 'overdue', 'unpaid'] },
      { key: 'due_date', label: 'Due', type: 'date', store: 'col' },
      { key: 'amount', label: 'Amount (RM)', type: 'number', store: 'col', required: true },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
  cash_out: {
    category: 'cash_out', noun: 'expense', href: '/cash-out', fields: [
      { key: 'title', label: 'What', type: 'text', store: 'col', required: true },
      { key: 'category', label: 'Category (e.g. Supplies)', type: 'text', store: 'meta' },
      { key: 'status', label: 'Status', type: 'select', store: 'col', options: ['paid', 'filed', 'pending'] },
      { key: 'due_date', label: 'Date', type: 'date', store: 'col' },
      { key: 'amount', label: 'Amount (RM)', type: 'number', store: 'col', required: true },
      { key: 'notes', label: 'Notes', type: 'textarea', store: 'col' },
    ],
  },
}

/** Read a field's current value off a record (for pre-filling the edit form). */
export function fieldValue(rec: { meta?: Record<string, any> } & Record<string, any>, f: Field): string {
  let v = f.store === 'col' ? rec[f.key] : rec.meta?.[f.key]
  if ((v === undefined || v === null || v === '') && f.mirror) {
    for (const mm of f.mirror) {
      const alt = mm.store === 'col' ? rec[mm.key] : rec.meta?.[mm.key]
      if (alt !== undefined && alt !== null && alt !== '') { v = alt; break }
    }
  }
  return v === undefined || v === null ? '' : String(v)
}

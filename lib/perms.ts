// Shared permission vocabulary — safe to import from client AND server code
// (no secrets here). The owner (passcode login) is always admin with full access;
// staff get a per-tab level: none | view | edit.

export type TabKey =
  | 'sales' | 'cash_in' | 'cash_out' | 'leads' | 'customers' | 'content' | 'tasks'
  | 'approvals' | 'employees' | 'vault'

export type Level = 'none' | 'view' | 'edit'
export type Perms = Partial<Record<TabKey, Level>>

// Every tab staff can be given access to. `editable` = the tab has add/edit forms.
// `category` = the records category the tab owns (for the add/edit forms).
export const PERM_TABS: { key: TabKey; href: string; label: string; editable: boolean; category?: string }[] = [
  { key: 'sales',     href: '/sales',     label: 'Sales',        editable: false },
  { key: 'cash_in',   href: '/cash-in',   label: 'Cash In',      editable: true,  category: 'cash_in' },
  { key: 'cash_out',  href: '/cash-out',  label: 'Cash Out',     editable: true,  category: 'cash_out' },
  { key: 'leads',     href: '/leads',     label: 'Leads',        editable: true,  category: 'lead' },
  { key: 'customers', href: '/customers', label: 'Customers',    editable: true,  category: 'customer' },
  { key: 'content',   href: '/content',   label: 'Content',      editable: true,  category: 'content' },
  { key: 'tasks',     href: '/tasks',     label: 'Tasks',        editable: true,  category: 'task' },
  { key: 'approvals', href: '/approvals', label: 'Approvals',    editable: false },
  { key: 'employees', href: '/employees', label: 'AI Employees', editable: false },
  { key: 'vault',     href: '/vault',     label: 'Vault',        editable: false },
]

export const TAB_KEYS = PERM_TABS.map(t => t.key)

export const tabForCategory = (category: string | null | undefined): TabKey | null =>
  PERM_TABS.find(t => t.category === category)?.key ?? null

export const tabForHref = (href: string): TabKey | null =>
  PERM_TABS.find(t => t.href === href)?.key ?? null

const RANK: Record<Level, number> = { none: 0, view: 1, edit: 2 }

/** What the signed-in person may do. Admin passes every check. */
export type Access = { admin: boolean; perms: Perms }

export function can(access: Access | null, tab: TabKey, need: Exclude<Level, 'none'> = 'view'): boolean {
  if (!access) return false
  if (access.admin) return true
  return RANK[access.perms[tab] ?? 'none'] >= RANK[need]
}

/** Clean an untrusted perms object (e.g. from a form) down to valid keys/levels. */
export function sanitizePerms(input: Record<string, unknown>): Perms {
  const out: Perms = {}
  for (const t of PERM_TABS) {
    let v = String(input[t.key] ?? 'none') as Level
    if (!['none', 'view', 'edit'].includes(v)) v = 'none'
    if (v === 'edit' && !t.editable) v = 'view'   // read-only tabs can't be "edit"
    if (v !== 'none') out[t.key] = v
  }
  return out
}

/** "Leads (edit), Tasks (view)" — for summaries and the activity log. */
export function describePerms(p: Perms): string {
  const bits = PERM_TABS.filter(t => p[t.key]).map(t => `${t.label} (${p[t.key]})`)
  return bits.length ? bits.join(', ') : 'no tabs'
}

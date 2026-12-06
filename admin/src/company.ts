/** Contact details printed under "SafeChat Admin" on every report. Set them in `.env` (VITE_COMPANY_EMAIL, VITE_COMPANY_PHONE). */
export type Company = { email: string; phone: string }
const clean = (v: unknown) => String(v ?? '').trim()
export const company: Company = { email: clean(import.meta.env.VITE_COMPANY_EMAIL), phone: clean(import.meta.env.VITE_COMPANY_PHONE) }

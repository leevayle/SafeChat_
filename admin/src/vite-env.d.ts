/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  /** Company email printed on reports. Optional. */
  readonly VITE_COMPANY_EMAIL?: string
  /** Company phone number printed (in bold) on reports. Optional. */
  readonly VITE_COMPANY_PHONE?: string
}

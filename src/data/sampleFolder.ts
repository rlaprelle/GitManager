/** A repository the browser version finds in the samples' folder beside those already listed: only a name and a place. */
export interface SampleFolderRepository {
  name: string
  /** Where in the folder it is: '' directly in it. */
  inside: string
  worktreeOf: string | null
}

const directly = (name: string, worktreeOf: string | null = null): SampleFolderRepository => ({ name, inside: '', worktreeOf })
const experiment = (name: string): SampleFolderRepository => ({ name, inside: 'experiments', worktreeOf: null })

/** What else is in C:\dev, so that the browser version has a folder to add from, and a list long enough to look through. */
export const sampleFolder: readonly SampleFolderRepository[] = [
  directly('api-gateway'),
  directly('billing-service'),
  directly('checkout-service'),
  directly('customer-notifications-worker'),
  directly('design-tokens'),
  directly('email-templates'),
  directly('inventory-sync'),
  directly('storefront-api'),
  directly('storefront-web-hotfix', 'storefront-web'),
  directly('website'),
  experiment('load-tests'),
  experiment('receipt-printer'),
  experiment('search-index'),
]

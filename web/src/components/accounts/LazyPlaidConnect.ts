import { lazy } from 'react'

// The browse-only build must not contain any Plaid code.
// Written out in full here, so that the bundler can leave the unused branch out of the build.
export const PlaidConnect =
  import.meta.env.VITE_STATIC_DEMO === 'true'
    ? () => null
    : lazy(() => import('@/components/accounts/PlaidConnect'))

import { createFileRoute } from '@tanstack/react-router'
import { WalletCards } from 'lucide-react'
import { Page } from '@/components/layout/Page'
import { ConsentPage } from '@/features/oauth/ConsentPage'

interface ConsentSearch {
  authorization_id?: string
}

/**
 * OAuth 2.1 consent screen for Supabase Auth (authorization path `/oauth/consent`).
 * Rendered without the app shell and budget scope: see `src/routes/__root.tsx`.
 */
export const Route = createFileRoute('/oauth/consent')({
  validateSearch: (search: Record<string, unknown>): ConsentSearch => {
    const id = search.authorization_id
    return typeof id === 'string' && id.trim() ? { authorization_id: id.trim() } : {}
  },
  component: ConsentRoute,
})

function ConsentRoute() {
  const { authorization_id: authorizationId } = Route.useSearch()
  return (
    <Page className="max-w-2xl">
      <p className="flex items-center gap-2.5 text-sm font-bold tracking-tight">
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-lg bg-brand text-white"
        >
          <WalletCards className="size-4" strokeWidth={2.15} />
        </span>
        Finance
      </p>
      <ConsentPage authorizationId={authorizationId} />
    </Page>
  )
}

import { createRootRoute, Navigate, Outlet, useRouterState } from '@tanstack/react-router'
import { BudgetScope } from '@/app/BudgetScope'
import { AppShell } from '@/components/layout/AppShell'

/**
 * Paths rendered without the budget scope and the app shell. The OAuth consent
 * screen needs neither the budget data nor the navigation, and the budget
 * scope's one-tab-per-account lock would block it while Finance is open in
 * another tab.
 */
const standalonePaths = new Set(['/oauth/consent'])

/**
 * Root layout. Order matters and mirrors the previous app: the router sits
 * inside ThemeProvider / ConfirmProvider / AuthProvider (see App.tsx), and the
 * budget scope (sync + BudgetProvider) wraps the shell and every route.
 */
export const Route = createRootRoute({
  component: RootLayout,
  // Unknown URLs go home, like the previous catch-all route.
  notFoundComponent: () => <Navigate to="/" replace />,
})

function RootLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  if (standalonePaths.has(pathname.replace(/\/+$/, ''))) return <Outlet />
  return (
    <BudgetScope>
      <AppShell>
        <Outlet />
      </AppShell>
    </BudgetScope>
  )
}

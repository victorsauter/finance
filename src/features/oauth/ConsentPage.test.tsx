import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthApiError, type Session } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthState } from '@/app/auth-context'
import { Page } from '@/components/layout/Page'
import type { FinanceCloudClient } from '@/data/cloud/client'
import { ConsentPage } from './ConsentPage'

afterEach(cleanup)

const session = { user: { id: 'user-1', email: 'pilot@example.invalid' } } as Session

const details = {
  authorization_id: 'auth-123',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  client: { id: 'client-1', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
  user: { id: 'user-1', email: 'pilot@example.invalid' },
  scope: '',
}

interface Options {
  client?: FinanceCloudClient | null
  session?: Session | null
  authorizationId?: string
}

function fakeClient(overrides: Partial<Record<string, unknown>> = {}) {
  const oauth = {
    getAuthorizationDetails: vi.fn().mockResolvedValue({ data: details, error: null }),
    approveAuthorization: vi.fn().mockResolvedValue({
      data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz' },
      error: null,
    }),
    denyAuthorization: vi.fn().mockResolvedValue({
      data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?error=access_denied' },
      error: null,
    }),
    ...overrides,
  }
  const auth = {
    oauth,
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ error: null }),
  }
  return { client: { auth } as unknown as FinanceCloudClient, auth, oauth }
}

function renderPage({ client = null, session = null, authorizationId = 'auth-123' }: Options = {}) {
  const auth: AuthState = {
    client,
    session,
    loading: false,
    error: null,
    signOut: vi.fn().mockResolvedValue(undefined),
  }
  const redirect = vi.fn()
  render(
    <AuthContext.Provider value={auth}>
      <Page>
        <ConsentPage authorizationId={authorizationId} redirect={redirect} />
      </Page>
    </AuthContext.Provider>,
  )
  return { auth, redirect }
}

describe('ConsentPage', () => {
  it('explains that a guest-only build cannot connect apps', () => {
    renderPage()

    expect(
      screen.getByRole('region', { name: 'Cloud sync is not configured' }),
    ).toBeInTheDocument()
  })

  it('reports a link without an authorization id', () => {
    const { client } = fakeClient()
    renderPage({ client, session, authorizationId: '' })

    expect(screen.getByRole('alert')).toHaveTextContent('This link is incomplete')
  })

  it('signs in with an email code on the same page when signed out', async () => {
    const user = userEvent.setup()
    const { client, auth, oauth } = fakeClient()
    renderPage({ client })

    expect(
      screen.getByRole('region', { name: 'Sign in to continue' }),
    ).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email address'), 'me@example.invalid')
    await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }))
    expect(auth.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'me@example.invalid' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent('enter the code below')

    await user.type(screen.getByLabelText('Email code'), '123456')
    await user.click(screen.getByRole('button', { name: 'Verify code' }))
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: 'me@example.invalid',
      token: '123456',
      type: 'email',
    })
    expect(oauth.getAuthorizationDetails).not.toHaveBeenCalled()
  })

  it('shows the client, its return host, the account and the access granted', async () => {
    const { client, oauth } = fakeClient()
    renderPage({ client, session })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Allow Claude to access Finance?' }),
    ).toBeInTheDocument()
    expect(oauth.getAuthorizationDetails).toHaveBeenCalledWith('auth-123')
    const region = screen.getByRole('region', { name: 'Review access' })
    expect(region).toHaveTextContent('claude.ai')
    expect(region).toHaveTextContent('pilot@example.invalid')
    expect(region).toHaveTextContent('full read and write access')
  })

  it('approves and returns to the client with the code', async () => {
    const user = userEvent.setup()
    let finish: (value: unknown) => void = () => {}
    const { client, oauth } = fakeClient({
      approveAuthorization: vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve })),
    })
    const { redirect } = renderPage({ client, session })

    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(oauth.approveAuthorization).toHaveBeenCalledWith('auth-123', { skipBrowserRedirect: true })
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Deny' })).toBeDisabled()

    finish({ data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=abc' }, error: null })
    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=abc'),
    )
    expect(screen.getByRole('status')).toHaveTextContent('Returning to Claude')
    expect(oauth.denyAuthorization).not.toHaveBeenCalled()
  })

  it('denies and returns to the client with the refusal', async () => {
    const user = userEvent.setup()
    const { client, oauth } = fakeClient()
    const { redirect } = renderPage({ client, session })

    await user.click(await screen.findByRole('button', { name: 'Deny' }))
    expect(oauth.denyAuthorization).toHaveBeenCalledWith('auth-123', { skipBrowserRedirect: true })
    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith(
        'https://claude.ai/api/mcp/auth_callback?error=access_denied',
      ),
    )
    expect(oauth.approveAuthorization).not.toHaveBeenCalled()
  })

  it('returns straight to the client when the app was already approved', async () => {
    const { client } = fakeClient({
      getAuthorizationDetails: vi.fn().mockResolvedValue({
        data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=again' },
        error: null,
      }),
    })
    const { redirect } = renderPage({ client, session })

    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=again'),
    )
    expect(screen.getByRole('status')).toHaveTextContent('You already approved this app')
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  it('explains an expired or unknown request', async () => {
    const { client } = fakeClient({
      getAuthorizationDetails: vi.fn().mockResolvedValue({
        data: null,
        error: new AuthApiError('authorization not found', 404, 'oauth_authorization_not_found'),
      }),
    })
    renderPage({ client, session })

    expect(await screen.findByRole('alert')).toHaveTextContent('This request has expired')
  })

  it('shows other errors and can retry', async () => {
    const user = userEvent.setup()
    const getAuthorizationDetails = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: new AuthApiError('Service unavailable', 503, undefined) })
      .mockResolvedValueOnce({ data: details, error: null })
    const { client } = fakeClient({ getAuthorizationDetails })
    renderPage({ client, session })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Unable to load this request')
    expect(alert).toHaveTextContent('Service unavailable')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(getAuthorizationDetails).toHaveBeenCalledTimes(2)
  })

  it.each([
    'javascript:alert(1)',
    'claude-fake://callback?code=abc',
  ])('never follows a non-web return address (%s)', async (redirectUrl) => {
    const user = userEvent.setup()
    const { client } = fakeClient({
      approveAuthorization: vi.fn().mockResolvedValue({
        data: { redirect_url: redirectUrl },
        error: null,
      }),
    })
    const { redirect } = renderPage({ client, session })

    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unsupported address')
    expect(redirect).not.toHaveBeenCalled()
  })

  it('keeps the request open when approval fails', async () => {
    const user = userEvent.setup()
    const { client } = fakeClient({
      approveAuthorization: vi.fn().mockResolvedValue({
        data: null,
        error: new AuthApiError('authorization request has expired', 400, 'oauth_authorization_expired'),
      }),
    })
    const { redirect } = renderPage({ client, session })

    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('authorization request has expired')
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(redirect).not.toHaveBeenCalled()
  })
})

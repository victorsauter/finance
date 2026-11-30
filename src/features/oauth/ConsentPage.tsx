import { useCallback, useEffect, useId, useState } from 'react'
import { isAuthApiError, type OAuthAuthorizationDetails } from '@supabase/supabase-js'
import { useAuth } from '@/app/auth-context'
import { PageHeader } from '@/components/layout/PageHeader'
import { Section } from '@/components/layout/Section'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { StatList } from '@/components/ui/stat-list'
import { touchControl } from '@/components/ui/touch'
import { EmailCodeSignIn } from '../account/EmailCodeSignIn'

type Request =
  | { status: 'loading' }
  | { status: 'ready'; details: OAuthAuthorizationDetails }
  | { status: 'redirecting'; message: string }
  | { status: 'expired' }
  | { status: 'failed'; message: string }

const restartHint = 'Start the connection again from the app that sent you here.'

/**
 * Supabase Auth builds the redirect from the client's registered URI. Dynamic
 * registration lets any client choose it, so only plain web addresses are followed.
 */
function checkedRedirect(url: string) {
  const { protocol } = new URL(url)
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new Error('The app returned an unsupported address.')
  }
  return url
}

function hostOf(uri: string) {
  try {
    return new URL(uri).host || uri
  } catch {
    return uri
  }
}

function isExpired(error: unknown) {
  return isAuthApiError(error)
    && (error.status === 404 || error.status === 410 || /not_found|expired/.test(error.code ?? ''))
}

function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

const defaultRedirect = (url: string) => window.location.assign(url)

/**
 * OAuth 2.1 consent screen for Supabase Auth (path configured as the OAuth server's
 * authorization path). An MCP client such as Claude sends the user here with an
 * `authorization_id`; the user signs in if needed, then approves or denies.
 */
export function ConsentPage({
  authorizationId,
  redirect = defaultRedirect,
}: {
  authorizationId?: string
  /** Leaves the app for the client's callback. Replaced in tests. */
  redirect?: (url: string) => void
}) {
  const { client, session, loading, error: authError, signOut } = useAuth()
  const [request, setRequest] = useState<Request>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const errorId = useId()
  const userId = session?.user.id

  const leave = useCallback((url: string, text: string) => {
    const target = checkedRedirect(url)
    setRequest({ status: 'redirecting', message: text })
    redirect(target)
  }, [redirect])

  useEffect(() => {
    if (!client || !userId || !authorizationId) return
    let active = true
    void client.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error: failure }) => {
      if (!active) return
      if (failure || !data) {
        setRequest(isExpired(failure)
          ? { status: 'expired' }
          : { status: 'failed', message: messageOf(failure, 'Unable to load this request.') })
        return
      }
      // Without an authorization_id, this account already approved the app: go straight back.
      if (!('authorization_id' in data)) {
        leave(data.redirect_url, 'You already approved this app. Returning to it…')
        return
      }
      setRequest({ status: 'ready', details: data })
    }).catch((failure: unknown) => {
      if (active) setRequest({ status: 'failed', message: messageOf(failure, 'Unable to load this request.') })
    })
    return () => { active = false }
  }, [client, userId, authorizationId, attempt, leave])

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(null); setMessage(null)
    try { await action() } catch (failure) {
      setError(messageOf(failure, 'The operation failed. Please try again.'))
    } finally { setBusy(false) }
  }

  const decide = (approve: boolean, details: OAuthAuthorizationDetails) => void run(async () => {
    if (!client) return
    const options = { skipBrowserRedirect: true }
    const { data, error: failure } = approve
      ? await client.auth.oauth.approveAuthorization(details.authorization_id, options)
      : await client.auth.oauth.denyAuthorization(details.authorization_id, options)
    if (failure) throw failure
    if (!data?.redirect_url) throw new Error('Supabase did not return an address to continue.')
    leave(data.redirect_url, `Returning to ${details.client.name}…`)
  })

  const details = request.status === 'ready' ? request.details : null
  const shownError = error ?? authError

  return (
    <>
      <PageHeader
        eyebrow="Connect an app"
        title={details ? `Allow ${details.client.name} to access Finance?` : 'Connect an app to Finance'}
        description="An app is asking to use your Finance account. Check the details before you decide."
      />

      {shownError && (
        <Notice tone="error" id={errorId}>
          {shownError}
        </Notice>
      )}
      {message && <Notice tone="success">{message}</Notice>}

      {!client ? (
        <Section title="Cloud sync is not configured">
          <p className="text-sm text-muted-foreground">
            This deployment of Finance has no account service, so apps cannot connect to it.
          </p>
        </Section>
      ) : !authorizationId ? (
        <Notice tone="error" title="This link is incomplete">
          The authorization request is missing. {restartHint}
        </Notice>
      ) : loading ? (
        <p role="status" className="text-sm text-muted-foreground">Checking your account…</p>
      ) : !session ? (
        <Section
          title="Sign in to continue"
          description="Sign in with the account whose Finance data the app may use. We email you a code; enter it here to stay on this page."
          contentClassName="flex flex-col gap-5"
        >
          <EmailCodeSignIn
            client={client}
            emailRedirectTo={`${window.location.origin}/account`}
            busy={busy}
            run={(action) => void run(action)}
            onSent={() => setMessage('Check your email and enter the code below. Keep this page open: the link in the email signs you in on the Account page instead.')}
            errorId={shownError ? errorId : undefined}
          />
        </Section>
      ) : request.status === 'loading' ? (
        <p role="status" className="text-sm text-muted-foreground">Loading the request…</p>
      ) : request.status === 'redirecting' ? (
        <Notice tone="info">{request.message}</Notice>
      ) : request.status === 'expired' ? (
        <Notice tone="error" title="This request has expired">
          Requests are valid for a few minutes and work only once. {restartHint}
        </Notice>
      ) : request.status === 'failed' ? (
        <Notice
          tone="error"
          title="Unable to load this request"
          action={(
            <Button variant="outline" size="sm" onClick={() => {
              setRequest({ status: 'loading' })
              setAttempt((value) => value + 1)
            }}>
              Try again
            </Button>
          )}
        >
          {request.message}
        </Notice>
      ) : (
        <Section
          title="Review access"
          contentClassName="flex flex-col gap-5"
        >
          <StatList
            // One column: host names and emails are long and must not break mid-word.
            className="sm:grid-cols-1 [&_dd]:break-words"
            items={[
              { label: 'App', value: request.details.client.name },
              { label: 'Returns to', value: hostOf(request.details.redirect_uri) },
              { label: 'Your account', value: request.details.user.email || session.user.email || 'Signed in' },
            ]}
          />
          <p className="text-sm">
            Approving gives {request.details.client.name} <strong>full read and write access</strong> to
            this account’s Finance data: budgets, transactions and settings. Access cannot be limited to
            part of your data. Only approve if you started this connection yourself.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              className={touchControl}
              disabled={busy}
              onClick={() => decide(true, request.details)}
            >
              Approve
            </Button>
            <Button
              variant="outline"
              className={touchControl}
              disabled={busy}
              onClick={() => decide(false, request.details)}
            >
              Deny
            </Button>
            <Button
              variant="ghost"
              className={touchControl}
              disabled={busy}
              onClick={() => void run(async () => {
                await signOut()
                // The next account loads the request again.
                setRequest({ status: 'loading' })
              })}
            >
              Use another account
            </Button>
          </div>
        </Section>
      )}
    </>
  )
}

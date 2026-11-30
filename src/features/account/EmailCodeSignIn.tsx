import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { touchControl } from '@/components/ui/touch'
import { cn } from '@/lib/utils'
import type { FinanceCloudClient } from '../../data/cloud/client'

interface EmailCodeSignInProps {
  client: FinanceCloudClient
  /** Page the email link opens. The code works wherever the form is shown. */
  emailRedirectTo?: string
  busy: boolean
  /** Runs an action with the page's busy and error handling. */
  run(action: () => Promise<void>): void
  /** Called once the email is sent, before the code field appears. */
  onSent(): void
  /** Id of the page error, linked to the fields while an error is shown. */
  errorId?: string
}

/**
 * Passwordless sign-in: emails a link and a code, then verifies the code on this
 * page. Verifying the code keeps the user on the current URL, which the OAuth
 * consent page relies on.
 */
export function EmailCodeSignIn({
  client,
  emailRedirectTo,
  busy,
  run,
  onSent,
  errorId,
}: EmailCodeSignInProps) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)

  const sendLink = (event: FormEvent) => {
    event.preventDefault()
    run(async () => {
      const { error } = await client.auth.signInWithOtp({ email: email.trim(),
        options: { emailRedirectTo } })
      if (error) throw error
      setSent(true)
      onSent()
    })
  }

  const verify = (event: FormEvent) => {
    event.preventDefault()
    run(async () => {
      const { error } = await client.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
      if (error) throw error
    })
  }

  return (
    <>
      <form
        onSubmit={sendLink}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
      >
        <Field label="Email address" className="sm:flex-1">
          {(control) => (
            <Input
              {...control}
              aria-describedby={errorId ?? control['aria-describedby']}
              className={touchControl}
              type="email"
              autoComplete="email"
              value={email}
              required
              onChange={(event) => {
                setEmail(event.target.value)
                setSent(false)
              }}
            />
          )}
        </Field>
        <Button type="submit" className={cn(touchControl, 'sm:shrink-0')} disabled={busy}>
          {sent ? 'Send another email' : 'Email me a sign-in link'}
        </Button>
      </form>
      {sent && (
        <>
          <Separator />
          <form
            onSubmit={verify}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <Field label="Email code" className="sm:flex-1">
              {(control) => (
                <Input
                  {...control}
                  aria-describedby={errorId ?? control['aria-describedby']}
                  className={touchControl}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  required
                />
              )}
            </Field>
            <Button
              type="submit"
              variant="outline"
              className={cn(touchControl, 'sm:shrink-0')}
              disabled={busy}
            >
              Verify code
            </Button>
          </form>
        </>
      )}
    </>
  )
}

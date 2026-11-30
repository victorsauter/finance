import { expect, test, type Page } from '@playwright/test'
import { fakeCloud, signIn } from './support'

const callback = 'https://client.example.invalid/callback'

/**
 * Fake OAuth 2.1 consent endpoints of Supabase Auth, on top of the fake cloud.
 * Routes registered later take precedence over `fakeCloud`.
 */
async function fakeOAuth(page: Page) {
  const decisions: string[] = []
  await page.route('https://*.supabase.co/auth/v1/oauth/authorizations/**', async (route) => {
    const url = new URL(route.request().url())
    const respond = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const [, id, action] = url.pathname.match(/\/oauth\/authorizations\/([^/]+)(\/consent)?$/) ?? []
    if (id !== 'auth-123') {
      return respond({ code: 404, error_code: 'oauth_authorization_not_found', msg: 'authorization not found' }, 404)
    }
    if (!action) {
      return respond({
        authorization_id: id,
        redirect_uri: callback,
        client: { id: 'client-1', name: 'Test MCP client', uri: '', logo_uri: '' },
        user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'pilot@example.invalid' },
        scope: '',
      })
    }
    const decision = route.request().postDataJSON().action as string
    decisions.push(decision)
    return respond({
      redirect_url: decision === 'approve'
        ? `${callback}?code=test-code&state=test-state`
        : `${callback}?error=access_denied&state=test-state`,
    })
  })
  // The client's callback: a blank page, so the test can read where the browser went.
  await page.route(`${callback}**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Client callback</p>' }))
  return { decisions }
}

async function signInWithCode(page: Page) {
  await page.getByLabel('Email address').fill('pilot@example.invalid')
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click()
  await page.getByLabel('Email code').fill('123456')
  await page.getByRole('button', { name: 'Verify code' }).click()
}

test('signs in on the consent page, approves and returns to the client', async ({ page }) => {
  const server = await fakeCloud(page)
  const oauth = await fakeOAuth(page)
  await page.goto('/oauth/consent?authorization_id=auth-123')

  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await signInWithCode(page)

  await expect(page.getByRole('heading', { level: 1, name: 'Allow Test MCP client to access Finance?' })).toBeVisible()
  const review = page.getByRole('region', { name: 'Review access' })
  await expect(review).toContainText('client.example.invalid')
  await expect(review).toContainText('pilot@example.invalid')
  await expect(review).toContainText('full read and write access')
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
  await page.screenshot({ path: test.info().outputPath('oauth-consent.png'), fullPage: true })

  await page.getByRole('button', { name: 'Approve' }).click()
  await page.waitForURL(`${callback}?**`)
  expect(new URL(page.url()).searchParams.get('code')).toBe('test-code')
  expect(oauth.decisions).toEqual(['approve'])
  expect(server.getWrites()).toBe(0)
})

test('denying returns to the client with an access_denied error', async ({ page }) => {
  await fakeCloud(page)
  const oauth = await fakeOAuth(page)
  await signIn(page)
  await page.goto('/oauth/consent?authorization_id=auth-123')

  await page.getByRole('button', { name: 'Deny' }).click()
  await page.waitForURL(`${callback}?**`)
  expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied')
  expect(oauth.decisions).toEqual(['deny'])
})

test('works while Finance is open in another tab of the same account', async ({ page, context }) => {
  await fakeCloud(page)
  await signIn(page)
  const consent = await context.newPage()
  await fakeCloud(consent)
  await fakeOAuth(consent)
  await consent.goto('/oauth/consent?authorization_id=auth-123')

  await expect(consent.getByRole('button', { name: 'Approve' })).toBeEnabled()
  await expect(consent.getByRole('heading', { name: 'Account already open in another tab' })).toHaveCount(0)
})

test('explains incomplete and expired requests', async ({ page }) => {
  await fakeCloud(page)
  await fakeOAuth(page)
  await signIn(page)

  await page.goto('/oauth/consent')
  await expect(page.getByRole('alert')).toContainText('This link is incomplete')

  await page.goto('/oauth/consent?authorization_id=unknown')
  await expect(page.getByRole('alert')).toContainText('This request has expired')
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0)
})

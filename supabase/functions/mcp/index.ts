// Remote MCP server for the Claude connector (see docs/adr/0004-claude-connector.md).
//
// Phase 1 skeleton: one read-only tool. The caller's OAuth access token is a Supabase user
// JWT; `withSupabase({ auth: 'user' })` verifies it against the project JWKS and gives the
// handler a client scoped to that user, so row-level security limits every read to the
// caller's own Finance document. No tool takes a user id and no admin client is used.

// Setup type definitions for built-in Supabase Runtime APIs
import '@supabase/functions-js/edge-runtime.d.ts'

import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { pipeline } from '@supabase/middleware'
import { withOAuthProtectedResource, withSupabase } from '@supabase/server'

import type { Database } from './database.types.ts'

const NO_DOCUMENT_MESSAGE =
  'No Finance data synced for this account yet. Enable sync in the Finance app.'

const INSTRUCTIONS = [
  'Finance is a personal monthly budget planner. This connector reads the signed-in',
  "user's own Finance data. Amounts are integer cents in EUR (12345 means 123.45 EUR).",
  'The connector is read-only for now: it cannot change budgets or transactions.',
].join(' ')

interface BudgetOverview {
  revision: number
  monthCount: number
  transactionCount: number
  activeBudgetMonthId: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Counts from the stored document. Throws if the document does not have the expected shape. */
function overviewOf(data: unknown, revision: number): BudgetOverview {
  if (!isRecord(data) || !Array.isArray(data.budgetMonths) || !Array.isArray(data.importedTransactions)) {
    throw new Error('The synced Finance data could not be read.')
  }
  const settings = isRecord(data.settings) ? data.settings : {}
  return {
    revision,
    monthCount: data.budgetMonths.length,
    transactionCount: data.importedTransactions.length,
    activeBudgetMonthId: typeof settings.activeBudgetMonthId === 'string' ? settings.activeBudgetMonthId : null,
  }
}

function textResult(text: string, isError = false) {
  return { content: [{ type: 'text' as const, text }], ...(isError ? { isError: true } : {}) }
}

Deno.serve(
  pipeline(
    // 1. OAuth discovery for MCP clients (RFC 9728 metadata, WWW-Authenticate on 401),
    // 2. verify the user's token and scope a Supabase client to that user.
    [withOAuthProtectedResource(), withSupabase<Database>({ auth: 'user' })],
    (req, { supabase }) => {
      // A fresh server per request: Edge Functions are stateless.
      const handler = createMcpHandler(
        () => {
          const server = new McpServer({ name: 'finance', version: '0.1.0' }, { instructions: INSTRUCTIONS })

          server.registerTool(
            'get_budget_overview',
            {
              title: 'Budget overview',
              description:
                "Summarise the signed-in user's Finance data: document revision, number of budget months, " +
                'number of imported transactions and the active budget month id.',
              annotations: { readOnlyHint: true },
            },
            async () => {
              // RLS scopes this query to the caller's own row; no user id is passed.
              const { data, error } = await supabase
                .from('finance_documents')
                .select('data,revision')
                .maybeSingle()
              if (error) {
                console.error('finance_documents read failed', error.message)
                return textResult('Finance data could not be read. Try again later.', true)
              }
              if (!data) return textResult(NO_DOCUMENT_MESSAGE, true)
              try {
                return textResult(JSON.stringify(overviewOf(data.data, data.revision)))
              } catch (failure) {
                return textResult(failure instanceof Error ? failure.message : 'Unexpected Finance data.', true)
              }
            },
          )

          return server
        },
        // Factory errors otherwise surface as a bare 500; log them to the function logs.
        { onerror: (error) => console.error('MCP request failed', error) },
      )
      return handler.fetch(req)
    },
  ),
)

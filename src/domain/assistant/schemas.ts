import { z } from 'zod'

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export const MAX_QUERY_LIMIT = 200
export const DEFAULT_QUERY_LIMIT = 50

/** A budget month key such as `2026-03`. */
export const monthKeySchema = z
  .string()
  .regex(
    /^\d{4}-(0[1-9]|1[0-2])$/,
    'Month must look like YYYY-MM, with a month from 01 to 12.',
  )
  .describe('Budget month as YYYY-MM, for example 2026-03.')

const isoDateSchema = z
  .string()
  .regex(ISO_DATE, 'Date must look like YYYY-MM-DD.')

/** Input of the transaction listing tool: every filter is optional and filters combine with AND. */
export const transactionQuerySchema = z.object({
  month: monthKeySchema
    .optional()
    .describe('Only transactions booked in this month (YYYY-MM).'),
  from: isoDateSchema
    .optional()
    .describe(
      'Only transactions booked on or after this date (YYYY-MM-DD, inclusive).',
    ),
  to: isoDateSchema
    .optional()
    .describe(
      'Only transactions booked on or before this date (YYYY-MM-DD, inclusive).',
    ),
  kind: z
    .enum(['expense', 'income', 'transfer'])
    .optional()
    .describe(
      'Transaction kind. Transfers are money moved between own accounts and are not counted as spending.',
    ),
  categoryId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Only transactions assigned to this expense category id (ids come from the month view).',
    ),
  uncategorised: z
    .boolean()
    .optional()
    .describe(
      'true: only expenses that still have no category (income and transfers never have one). false: only transactions that have a category.',
    ),
  search: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Case-insensitive text to look for in the transaction description.',
    ),
  minAbsAmountCents: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Only transactions whose absolute amount is at least this many cents (1000 = 10.00 EUR).',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_QUERY_LIMIT)
    .optional()
    .describe(
      `Page size, 1 to ${MAX_QUERY_LIMIT}. Defaults to ${DEFAULT_QUERY_LIMIT}.`,
    ),
  cursor: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Opaque value copied from nextCursor of the previous page. Keep all other filters identical.',
    ),
})

export type TransactionQuery = z.infer<typeof transactionQuerySchema>

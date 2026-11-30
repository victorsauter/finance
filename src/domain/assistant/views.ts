import {
  calculateBudgetSummary,
  type BudgetSummary,
} from '../budget/calculations.ts'
import { monthKey } from '../budget/factory.ts'
import type {
  AppData,
  BudgetMonth,
  ImportedTransaction,
  ImportedTransactionKind,
} from '../budget/models.ts'
import {
  summarizeMonth,
  type MonthSummary,
} from '../transactions/month-summary.ts'
import {
  DEFAULT_QUERY_LIMIT,
  MAX_QUERY_LIMIT,
  type TransactionQuery,
} from './schemas.ts'

/*
 * Read-only views over the budget document for the assistant connector.
 * Pure functions: money is integer cents, dates are ISO strings and entity ids
 * are always included so later write tools can reference them.
 */

export interface OverviewMonth {
  id: string
  key: string
  name: string
  plannedIncomeCents: number
  plannedExpenseCents: number
  plannedRemainingCents: number
  /** Transactions booked in this month, all currencies and kinds. */
  transactionCount: number
  /** Expense transactions of this month without a category. */
  uncategorisedExpenseCount: number
}

export interface BudgetOverview {
  revision: number
  activeMonthId: string | null
  months: OverviewMonth[]
  transactionCount: number
  earliestBookingDate: string | null
  latestBookingDate: string | null
}

export interface CategoryActual {
  id: string
  name: string
  plannedCents: number
  actualCents: number
  transactionCount: number
}

export interface ActualsByCategory {
  categories: CategoryActual[]
  uncategorisedCents: number
  uncategorisedCount: number
  /** Fees on EUR rows that are not expenses (transfers, income). */
  otherFeesCents: number
}

export interface MonthView {
  id: string
  key: string
  name: string
  incomes: { id: string; name: string; amountCents: number }[]
  accounts: {
    id: string
    name: string
    plannedTransferCents: number
    usageCents: number
    balanceCents: number
  }[]
  categories: {
    id: string
    name: string
    accountId: string | null
    plannedCents: number
    items: { id: string; name: string; amountCents: number }[]
  }[]
  planned: BudgetSummary
  actual: MonthSummary
  actualsByCategory: ActualsByCategory
}

export interface TransactionRow {
  id: string
  bookingDate: string
  description: string
  amountCents: number
  feeCents: number
  currency: string
  kind: ImportedTransactionKind
  categoryId: string | null
  categoryName: string | null
  transactionType: string | null
  product: string | null
}

export interface TransactionPage {
  rows: TransactionRow[]
  nextCursor: string | null
  /** Number of transactions matching the filters, across all pages. */
  totalCount: number
  /** Sum of amountCents over all matching transactions (currencies are not converted). */
  totalAmountCents: number
}

function monthKeyOf(month: BudgetMonth): string {
  return monthKey(month.year, month.month)
}

function transactionMonthKey(transaction: ImportedTransaction): string {
  return transaction.bookingDate.slice(0, 7)
}

function itemsTotal(category: BudgetMonth['expenseCategories'][number]) {
  return category.items.reduce((total, item) => total + item.amountCents, 0)
}

export function buildOverview(data: AppData, revision: number): BudgetOverview {
  const transactionsByMonth = new Map<string, ImportedTransaction[]>()
  let earliest: string | null = null
  let latest: string | null = null
  for (const transaction of data.importedTransactions) {
    const key = transactionMonthKey(transaction)
    const list = transactionsByMonth.get(key)
    if (list) list.push(transaction)
    else transactionsByMonth.set(key, [transaction])
    if (earliest === null || transaction.bookingDate < earliest) {
      earliest = transaction.bookingDate
    }
    if (latest === null || transaction.bookingDate > latest) {
      latest = transaction.bookingDate
    }
  }

  const months = data.budgetMonths
    .map((month): OverviewMonth => {
      const key = monthKeyOf(month)
      const summary = calculateBudgetSummary(month)
      const transactions = transactionsByMonth.get(key) ?? []
      return {
        id: month.id,
        key,
        name: month.name,
        plannedIncomeCents: summary.incomeCents,
        plannedExpenseCents: summary.expenseCents,
        plannedRemainingCents: summary.remainingCents,
        transactionCount: transactions.length,
        uncategorisedExpenseCount: transactions.filter(
          (transaction) =>
            transaction.kind === 'expense' && transaction.categoryId === null,
        ).length,
      }
    })
    .sort((a, b) => a.key.localeCompare(b.key))

  return {
    revision,
    activeMonthId: data.settings.activeBudgetMonthId,
    months,
    transactionCount: data.importedTransactions.length,
    earliestBookingDate: earliest,
    latestBookingDate: latest,
  }
}

/**
 * Actual spending per category for one month.
 *
 * `transactions` may hold rows of any month: only EUR rows booked in `month`
 * are used. The parts always add up to `summarizeMonth(...).actualExpenseCents`,
 * so this follows its exact rules:
 * - an expense row counts `-amountCents` only when the amount is negative;
 *   a positive-amount expense row (a refund) adds nothing but its fee, it is
 *   not netted against the category;
 * - the fee of every EUR row counts: on expense rows in the category (or the
 *   uncategorised bucket), on other kinds in `otherFeesCents`;
 * - an expense row whose categoryId is not a category of this month cannot
 *   normally exist (the stored schema rejects it) and is treated as
 *   uncategorised so the totals still reconcile.
 */
export function actualsByCategory(
  month: BudgetMonth,
  transactions: readonly ImportedTransaction[],
): ActualsByCategory {
  const key = monthKeyOf(month)
  const byCategory = new Map<string, CategoryActual>(
    month.expenseCategories.map((category) => [
      category.id,
      {
        id: category.id,
        name: category.name,
        plannedCents: itemsTotal(category),
        actualCents: 0,
        transactionCount: 0,
      },
    ]),
  )
  let uncategorisedCents = 0
  let uncategorisedCount = 0
  let otherFeesCents = 0

  for (const transaction of transactions) {
    if (transaction.currency !== 'EUR') continue
    if (transactionMonthKey(transaction) !== key) continue
    if (transaction.kind !== 'expense') {
      otherFeesCents += transaction.feeCents
      continue
    }
    const actualCents =
      (transaction.amountCents < 0 ? -transaction.amountCents : 0) +
      transaction.feeCents
    const bucket =
      transaction.categoryId === null
        ? undefined
        : byCategory.get(transaction.categoryId)
    if (bucket) {
      bucket.actualCents += actualCents
      bucket.transactionCount += 1
    } else {
      uncategorisedCents += actualCents
      uncategorisedCount += 1
    }
  }

  return {
    categories: [...byCategory.values()],
    uncategorisedCents,
    uncategorisedCount,
    otherFeesCents,
  }
}

export function buildMonthView(data: AppData, key: string): MonthView | null {
  const month = data.budgetMonths.find((entry) => monthKeyOf(entry) === key)
  if (!month) return null
  const planned = calculateBudgetSummary(month)
  const allocations = new Map(
    planned.accountAllocations.map((allocation) => [
      allocation.accountId,
      allocation,
    ]),
  )
  const transactions = data.importedTransactions.filter(
    (transaction) => transactionMonthKey(transaction) === key,
  )

  return {
    id: month.id,
    key,
    name: month.name,
    incomes: month.incomes.map((income) => ({
      id: income.id,
      name: income.name,
      amountCents: income.amountCents,
    })),
    accounts: month.accounts.map((account) => {
      const allocation = allocations.get(account.id)
      return {
        id: account.id,
        name: account.name,
        plannedTransferCents: allocation?.transferCents ?? 0,
        usageCents: allocation?.usageCents ?? 0,
        balanceCents: allocation?.balanceCents ?? 0,
      }
    }),
    categories: month.expenseCategories.map((category) => ({
      id: category.id,
      name: category.name,
      accountId: category.accountId,
      plannedCents: itemsTotal(category),
      items: category.items.map((item) => ({
        id: item.id,
        name: item.name,
        amountCents: item.amountCents,
      })),
    })),
    planned,
    actual: summarizeMonth(transactions, month),
    actualsByCategory: actualsByCategory(month, transactions),
  }
}

interface Cursor {
  d: string
  i: string
}

function encodeCursor(transaction: ImportedTransaction): string {
  const cursor: Cursor = { d: transaction.bookingDate, i: transaction.id }
  return btoa(JSON.stringify(cursor))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

function decodeCursor(value: string): Cursor {
  try {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/')
    const parsed: unknown = JSON.parse(atob(padded))
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as Cursor).d === 'string' &&
      typeof (parsed as Cursor).i === 'string'
    ) {
      return parsed as Cursor
    }
  } catch {
    // Falls through to the error below.
  }
  throw new Error(
    'Invalid cursor: use the nextCursor value of the previous page unchanged.',
  )
}

/** Newest booking date first, then id ascending: a total order. */
function compareByDateThenId(
  a: { bookingDate: string; id: string },
  b: { bookingDate: string; id: string },
): number {
  if (a.bookingDate !== b.bookingDate) {
    return a.bookingDate < b.bookingDate ? 1 : -1
  }
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

export function queryTransactions(
  data: AppData,
  query: TransactionQuery,
): TransactionPage {
  const limit = Math.min(
    Math.max(Math.trunc(query.limit ?? DEFAULT_QUERY_LIMIT), 1),
    MAX_QUERY_LIMIT,
  )
  const cursor = query.cursor === undefined ? null : decodeCursor(query.cursor)
  const search = query.search?.toLowerCase()

  const matching = data.importedTransactions
    .filter((transaction) => {
      if (query.month && transactionMonthKey(transaction) !== query.month) {
        return false
      }
      if (query.from && transaction.bookingDate < query.from) return false
      if (query.to && transaction.bookingDate > query.to) return false
      if (query.kind && transaction.kind !== query.kind) return false
      if (query.categoryId && transaction.categoryId !== query.categoryId) {
        return false
      }
      // Income and transfers never carry a category, so "uncategorised" means
      // expenses still waiting for one, like summarizeMonth's unclassifiedCount.
      if (
        query.uncategorised === true &&
        !(transaction.kind === 'expense' && transaction.categoryId === null)
      ) {
        return false
      }
      if (query.uncategorised === false && transaction.categoryId === null) {
        return false
      }
      if (search && !transaction.description.toLowerCase().includes(search)) {
        return false
      }
      if (
        query.minAbsAmountCents !== undefined &&
        Math.abs(transaction.amountCents) < query.minAbsAmountCents
      ) {
        return false
      }
      return true
    })
    .sort(compareByDateThenId)

  const totalAmountCents = matching.reduce(
    (total, transaction) => total + transaction.amountCents,
    0,
  )

  const start = cursor
    ? matching.findIndex(
        (transaction) =>
          compareByDateThenId(transaction, {
            bookingDate: cursor.d,
            id: cursor.i,
          }) > 0,
      )
    : 0
  const remaining = start === -1 ? [] : matching.slice(start)
  const page = remaining.slice(0, limit)

  const categoryNames = new Map<string, Map<string, string>>()
  for (const month of data.budgetMonths) {
    categoryNames.set(
      monthKeyOf(month),
      new Map(month.expenseCategories.map((c) => [c.id, c.name])),
    )
  }

  return {
    rows: page.map((transaction) => ({
      id: transaction.id,
      bookingDate: transaction.bookingDate,
      description: transaction.description,
      amountCents: transaction.amountCents,
      feeCents: transaction.feeCents,
      currency: transaction.currency,
      kind: transaction.kind,
      categoryId: transaction.categoryId,
      categoryName:
        transaction.categoryId === null
          ? null
          : (categoryNames
              .get(transactionMonthKey(transaction))
              ?.get(transaction.categoryId) ?? null),
      transactionType: transaction.transactionType,
      product: transaction.product,
    })),
    nextCursor:
      remaining.length > page.length
        ? encodeCursor(page[page.length - 1])
        : null,
    totalCount: matching.length,
    totalAmountCents,
  }
}

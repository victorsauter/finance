import { describe, expect, it } from 'vitest'
import fixture from '../../../fixtures/domain/app-data.json'
import type { AppData, ImportedTransaction } from '../budget/models'
import { summarizeMonth } from '../transactions/month-summary'
import { monthKeySchema, transactionQuerySchema } from './schemas'
import {
  actualsByCategory,
  buildMonthView,
  buildOverview,
  queryTransactions,
} from './views'

const baseData = fixture.appData as unknown as AppData
const february = baseData.budgetMonths[1]
const housingId = february.expenseCategories[0].id
const savingId = february.expenseCategories[1].id

let counter = 0
function transaction(
  overrides: Partial<ImportedTransaction>,
): ImportedTransaction {
  counter += 1
  return {
    id: `tx-${String(counter).padStart(4, '0')}`,
    provider: 'revolut-csv',
    sourceKey: `key-${counter}`,
    sourceReference: null,
    importBatchId: 'batch',
    sourceFileName: 'file.csv',
    bookingDate: '2026-02-10',
    startedAt: null,
    completedAt: null,
    description: 'Shop',
    amountCents: -1000,
    feeCents: 0,
    balanceCents: null,
    currency: 'EUR',
    transactionType: null,
    product: null,
    kind: 'expense',
    categoryId: null,
    importedAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  }
}

function withTransactions(transactions: ImportedTransaction[]): AppData {
  return { ...baseData, importedTransactions: transactions }
}

function mixedMonth(): ImportedTransaction[] {
  return [
    transaction({ amountCents: -4000, feeCents: 10, categoryId: housingId }),
    transaction({ amountCents: -2500, categoryId: savingId }),
    transaction({ amountCents: -700, feeCents: 5 }),
    transaction({ amountCents: 3000, categoryId: housingId }),
    transaction({ amountCents: 200000, feeCents: 20, kind: 'income' }),
    transaction({ amountCents: -50000, feeCents: 150, kind: 'transfer' }),
    transaction({ amountCents: -9000, currency: 'USD', categoryId: housingId }),
    transaction({ amountCents: -999, bookingDate: '2026-01-31' }),
  ]
}

describe('actualsByCategory', () => {
  it('reconciles with summarizeMonth', () => {
    const rows = mixedMonth()
    const result = actualsByCategory(february, rows)
    const inMonth = rows.filter((row) => row.bookingDate.startsWith('2026-02'))
    const summary = summarizeMonth(inMonth, february)
    const total =
      result.categories.reduce((sum, category) => sum + category.actualCents, 0) +
      result.uncategorisedCents +
      result.otherFeesCents
    expect(total).toBe(summary.actualExpenseCents)
    expect(result.categories.find((c) => c.id === housingId)).toMatchObject({
      actualCents: 4010,
      transactionCount: 2,
    })
    expect(result.uncategorisedCents).toBe(705)
    expect(result.uncategorisedCount).toBe(1)
  })

  it('excludes transfers from categories but keeps their fees', () => {
    const result = actualsByCategory(february, mixedMonth())
    expect(result.otherFeesCents).toBe(170)
    expect(
      result.categories.reduce((sum, category) => sum + category.actualCents, 0),
    ).toBe(4010 + 2500)
  })

  it('ignores non-EUR rows and other months, and lists empty categories', () => {
    const result = actualsByCategory(february, [
      transaction({ currency: 'USD', categoryId: housingId }),
      transaction({ bookingDate: '2026-03-01', categoryId: housingId }),
    ])
    expect(result.categories).toHaveLength(2)
    expect(result.categories.every((c) => c.actualCents === 0)).toBe(true)
    expect(result.uncategorisedCount).toBe(0)
  })

  it('counts a refund row like summarizeMonth: its fee only', () => {
    const rows = [
      transaction({ amountCents: 3000, feeCents: 7, categoryId: housingId }),
    ]
    const result = actualsByCategory(february, rows)
    expect(result.categories[0].actualCents).toBe(7)
    expect(summarizeMonth(rows, february).actualExpenseCents).toBe(7)
  })
})

describe('buildOverview', () => {
  it('lists months by key with counts and the booking date range', () => {
    const overview = buildOverview(baseData, 7)
    expect(overview.revision).toBe(7)
    expect(overview.months.map((month) => month.key)).toEqual([
      '2026-01',
      '2026-02',
    ])
    expect(overview.activeMonthId).toBe(february.id)
    expect(overview.transactionCount).toBe(2)
    expect(overview.earliestBookingDate).toBe('2026-02-03')
    expect(overview.latestBookingDate).toBe('2026-02-05')
    expect(overview.months[1]).toMatchObject({
      transactionCount: 2,
      uncategorisedExpenseCount: 0,
    })
  })

  it('returns null dates without transactions', () => {
    const overview = buildOverview(withTransactions([]), 1)
    expect(overview.earliestBookingDate).toBeNull()
    expect(overview.latestBookingDate).toBeNull()
  })
})

describe('buildMonthView', () => {
  it('returns null for an unknown month', () => {
    expect(buildMonthView(baseData, '1999-01')).toBeNull()
  })

  it('combines planned and actual figures', () => {
    const data = withTransactions(mixedMonth())
    const view = buildMonthView(data, '2026-02')
    expect(view).not.toBeNull()
    expect(view?.id).toBe(february.id)
    expect(view?.accounts[0]).toMatchObject({
      plannedTransferCents: view?.planned.accountAllocations[0].transferCents,
      usageCents: view?.planned.accountAllocations[0].usageCents,
      balanceCents: view?.planned.accountAllocations[0].balanceCents,
    })
    expect(view?.categories.map((c) => c.id)).toEqual([housingId, savingId])
    expect(view?.actual.nonEuroCount).toBe(1)
    const parts =
      (view?.actualsByCategory.categories.reduce(
        (sum, c) => sum + c.actualCents,
        0,
      ) ?? 0) +
      (view?.actualsByCategory.uncategorisedCents ?? 0) +
      (view?.actualsByCategory.otherFeesCents ?? 0)
    expect(parts).toBe(view?.actual.actualExpenseCents)
  })
})

describe('queryTransactions', () => {
  function numbered(count: number): AppData {
    return withTransactions(
      Array.from({ length: count }, (_, index) =>
        transaction({
          id: `p-${String(index).padStart(3, '0')}`,
          bookingDate: `2026-02-${String(1 + (index % 5)).padStart(2, '0')}`,
          amountCents: -(index + 1),
        }),
      ),
    )
  }

  it('paginates without duplicates or gaps', () => {
    const data = numbered(23)
    const seen: string[] = []
    let cursor: string | undefined
    let guard = 0
    do {
      const page = queryTransactions(data, { limit: 5, cursor })
      expect(page.totalCount).toBe(23)
      seen.push(...page.rows.map((row) => row.id))
      cursor = page.nextCursor ?? undefined
      guard += 1
    } while (cursor && guard < 20)
    expect(seen).toHaveLength(23)
    expect(new Set(seen).size).toBe(23)
    const dates = queryTransactions(data, { limit: 200 }).rows.map(
      (row) => row.bookingDate,
    )
    expect(dates).toEqual([...dates].sort().reverse())
    expect(seen).toEqual(
      queryTransactions(data, { limit: 200 }).rows.map((row) => row.id),
    )
  })

  it('defaults to 50 rows and reports totals over the whole set', () => {
    const page = queryTransactions(numbered(60), {})
    expect(page.rows).toHaveLength(50)
    expect(page.nextCursor).not.toBeNull()
    expect(page.totalCount).toBe(60)
    expect(page.totalAmountCents).toBe(-(60 * 61) / 2)
  })

  it('rejects an invalid cursor', () => {
    expect(() => queryTransactions(baseData, { cursor: '%%%' })).toThrow(
      /Invalid cursor/,
    )
  })

  it('applies filters with AND', () => {
    const data = withTransactions([
      transaction({
        description: 'Grocery Store',
        amountCents: -5000,
        categoryId: housingId,
      }),
      transaction({ description: 'grocery kiosk', amountCents: -300 }),
      transaction({
        description: 'Salary',
        amountCents: 200000,
        kind: 'income',
        bookingDate: '2026-02-25',
      }),
      transaction({ description: 'Old', bookingDate: '2026-01-05' }),
    ])
    expect(queryTransactions(data, { month: '2026-02' }).totalCount).toBe(3)
    expect(
      queryTransactions(data, { from: '2026-02-10', to: '2026-02-10' })
        .totalCount,
    ).toBe(2)
    expect(queryTransactions(data, { kind: 'income' }).rows[0].description).toBe(
      'Salary',
    )
    expect(queryTransactions(data, { search: 'GROCERY' }).totalCount).toBe(2)
    expect(
      queryTransactions(data, { search: 'grocery', minAbsAmountCents: 1000 })
        .totalCount,
    ).toBe(1)
    const categorised = queryTransactions(data, { categoryId: housingId })
    expect(categorised.rows[0]).toMatchObject({
      categoryName: 'Housing',
    })
    expect(
      queryTransactions(data, { uncategorised: true, kind: 'expense' })
        .totalCount,
    ).toBe(2)
    // Income rows have no category but are not "uncategorised expenses".
    expect(queryTransactions(data, { uncategorised: true }).totalCount).toBe(2)
    expect(
      queryTransactions(data, { uncategorised: false }).totalCount,
    ).toBe(1)
    expect(queryTransactions(data, { kind: 'income' }).totalAmountCents).toBe(
      200000,
    )
  })

  it('resolves the category name from the month of the booking date', () => {
    const data = withTransactions([
      transaction({ categoryId: savingId }),
      transaction({ bookingDate: '2026-02-11' }),
    ])
    const rows = queryTransactions(data, {}).rows
    expect(rows.map((row) => row.categoryName)).toEqual([null, 'Saving goals'])
  })
})

describe('schemas', () => {
  it('rejects an out-of-range month and oversized limit', () => {
    expect(monthKeySchema.safeParse('2026-13').success).toBe(false)
    expect(monthKeySchema.safeParse('2026-03').success).toBe(true)
    expect(transactionQuerySchema.safeParse({ limit: 500 }).success).toBe(false)
    expect(transactionQuerySchema.safeParse({ limit: 200 }).success).toBe(true)
    expect(transactionQuerySchema.safeParse({ from: '2026-02-30x' }).success).toBe(
      false,
    )
  })
})

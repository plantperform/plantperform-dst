// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EconomicsStatement, SimulationQuotaTrade } from '@/api/types'
import { ComparisonEconomics } from '@/components/farm/ComparisonEconomics'
import type { ComparedColumn } from '@/components/farm/comparison-column'
import { TooltipProvider } from '@/components/ui/tooltip'
import { STANDARD_PROFILE } from '@/lib/economics-profiles'
import { ROTATION_CALENDAR_YEARS } from '@/lib/field-domain'
import { STATEMENT_UNIT_LABELS } from '@/lib/simulation-comparison'

vi.mock('@/api/economics', () => ({
  useFarmBudgets: () => ({ data: undefined }),
}))
vi.mock('@/components/farm/economics-profiles-state', () => ({
  useEconomicsProfiles: () => ({ farmId: 'farm' }),
}))
vi.mock('@/components/farm/EconomicsChip', () => ({
  EconomicsChip: () => null,
}))

const statement: EconomicsStatement = {
  areaHa: 40,
  revenue: 600_000,
  subsidy: 40_000,
  fertiliserCost: 100_000,
  otherFertilisers: 0,
  seed: 30_000,
  cropProtection: 50_000,
  fieldWork: 120_000,
  drying: 10_000,
  other: 0,
  totalCosts: 310_000,
  db: 330_000,
}

// 200 kg N bought at 40 kr in every year: 8.000 kr a year.
const bought: SimulationQuotaTrade = {
  catchmentId: 1,
  tradeKgByYear: Object.fromEntries(
    ROTATION_CALENDAR_YEARS.map((year) => [year, 200]),
  ),
  buyPriceDkkPerKg: 40,
  sellPriceDkkPerKg: 30,
  sameEachYear: true,
  paymentDkkPerYear: 8_000,
}

const column = (
  key: string,
  quotaTrades: SimulationQuotaTrade[],
  calendarYears = ROTATION_CALENDAR_YEARS,
) => ({ key, title: key, history: false, calendarYears, quotaTrades }) as ComparedColumn

const view = (
  columns: ComparedColumn[],
  statements = columns.map(() => statement),
) =>
  createElement(
    MemoryRouter,
    null,
    createElement(
      TooltipProvider,
      null,
      createElement(ComparisonEconomics, {
        columns,
        highlightedKey: null,
        onHighlight: vi.fn(),
        profiles: columns.map(() => STANDARD_PROFILE),
        simulations: columns.map(() => undefined),
        statements,
      }),
    ),
  )

const render = (columns: ComparedColumn[]) =>
  renderToStaticMarkup(view(columns))

// The row's label followed by its cells' text.
const row = (html: string, label: string) => {
  const container = document.createElement('div')
  container.innerHTML = html
  const selected = [...container.querySelectorAll('tr')].find(
    (element) => element.querySelector('th')?.textContent === label,
  )
  return selected
    ? [...selected.querySelectorAll('th, td')].map((cell) => cell.textContent)
    : null
}

describe('ComparisonEconomics', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('only offers years in the saved statements and leaves missing cells empty', async () => {
    const short = { ...statement, years: Array(4).fill({ db: 100 }) }
    const long = { ...statement, years: Array(8).fill({ db: 200 }) }
    const columns = [column('Kort', [], [2027, 2028, 2029, 2030]), column('Lang', [])]
    await act(async () => root.render(view(columns.slice(0, 1), [short])))
    expect(container.textContent).toContain('2030')
    expect(container.textContent).not.toContain('2031')
    await act(async () => root.render(view(columns, [short, long])))
    const last = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '2034',
    )
    await act(async () => last!.click())
    const cells = row(container.innerHTML, 'Dækningsbidrag')
    expect(cells?.[1]).not.toMatch(/\d/)
    expect(cells?.[2]).toBe('200')
  })

  it('adds kvotehandel to the regnskab when a simulation traded', () => {
    const html = render([column('Med handel', [bought]), column('Uden', [])])
    expect(row(html, 'Købt kvote')).toEqual(['Købt kvote', '−8.000', '0'])
    expect(row(html, 'Kvotehandel i alt')).toEqual([
      'Kvotehandel i alt',
      '−8.000',
      '0',
    ])
    // 330.000 kr less 8.000 kr.
    expect(row(html, 'Dækningsbidrag inkl. kvotehandel')).toEqual([
      'Dækningsbidrag inkl. kvotehandel',
      '322.000',
      '330.000',
    ])
    expect(row(html, 'Dækningsbidrag')).toBeNull()
  })

  it('stays as before when no simulation traded', () => {
    const html = render([column('Uden', [])])
    expect(row(html, 'Kvotehandel')).toBeNull()
    expect(row(html, 'Dækningsbidrag')?.slice(0, 2)).toEqual([
      'Dækningsbidrag',
      '330.000',
    ])
  })

  const sold: SimulationQuotaTrade = {
    ...bought,
    catchmentId: 2,
    tradeKgByYear: Object.fromEntries(
      ROTATION_CALENDAR_YEARS.map((year) => [year, -200]),
    ),
    paymentDkkPerYear: -6_000,
  }

  it.each([
    {
      name: 'purchase costs',
      trades: [bought],
      perHa: '8.050',
      total: '322.000',
    },
    { name: 'sales income', trades: [sold], perHa: '8.400', total: '336.000' },
    {
      name: 'mixed trades',
      trades: [bought, sold],
      perHa: '8.200',
      total: '328.000',
    },
  ])(
    'includes $name once when switching between kr i alt and kr/ha',
    async ({ trades, perHa, total }) => {
      const columns = [column('Med handel', trades)]
      await act(async () => root.render(view(columns)))
      const before = row(
        container.innerHTML,
        'Dækningsbidrag inkl. kvotehandel',
      )?.[1]

      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(
            `button[aria-label="${STATEMENT_UNIT_LABELS.perHa}"]`,
          )!
          .click()
      })

      expect({
        total: before,
        perHa: row(
          container.innerHTML,
          'Dækningsbidrag inkl. kvotehandel',
        )?.[1],
      }).toEqual({ perHa, total })
    },
  )
})

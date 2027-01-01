import { fileURLToPath } from 'node:url'

import { chromium, type Browser, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { build, type Rollup } from 'vite'

const origin = 'http://localhost'
const errors: Error[] = []
let script: string
let browser: Browser
let page: Page

beforeAll(async () => {
  const output = await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      rollupOptions: {
        input: fileURLToPath(new URL('./browser-app-test-helpers.mts', import.meta.url)),
      },
    },
  })
  script = (output as Rollup.RollupOutput).output[0].code
  browser = await chromium.launch()
}, 30_000)

afterAll(() => browser?.close())

beforeEach(async () => {
  errors.length = 0
  page = await browser.newPage()
  page.setDefaultTimeout(3000)
  page.on('pageerror', (error) => errors.push(error))
  // Every address serves the app, so the test needs no server.
  await page.route('**/*', (request) =>
    request.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Editor</title><body><script type="module" src="/app.js"></script>',
    }),
  )
  await page.route('**/app.js', (request) =>
    request.fulfill({ contentType: 'text/javascript', body: script }),
  )
  await page.goto(`${origin}/home`)
  await open('/list')
  await open('/edit')
})

afterEach(async () => {
  await page.close()
  expect(errors).toEqual([])
})

const open = (href: string) => page.getByRole('button', { name: `Open ${href}` }).click()
const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
const title = () => page.getByLabel('Title')
const question = () => page.getByRole('alertdialog')
const routes = () => page.getByLabel('Routes').textContent()

/** What a person loses when the guard fails: the address, the text, or the mounted form. */
async function readForm() {
  return { url: page.url(), text: await title().inputValue(), routes: await routes() }
}

describe('installHistoryGuard in a browser', () => {
  it('asks on Back, keeps the form on Stay, and goes back on Leave', async () => {
    await title().fill('Draft')
    const form = { url: `${origin}/edit`, text: 'Draft', routes: '/home /list /edit' }

    await page.goBack()
    await question().waitFor()
    expect(await readForm()).toEqual(form)

    await press('Stay')
    await question().waitFor({ state: 'detached' })
    expect(await readForm()).toEqual(form)

    await page.goBack()
    await question().waitFor()
    await press('Leave')
    await expect.poll(routes).toBe('/home /list /edit /list')
    expect(page.url()).toBe(`${origin}/list`)
  })

  it('asks on Forward, and goes forward on Leave', async () => {
    await open('/preview')
    await page.goBack()
    await title().fill('Draft')
    const seen = '/home /list /edit /preview /edit'

    await page.goForward()
    await question().waitFor()
    expect(await readForm()).toEqual({ url: `${origin}/edit`, text: 'Draft', routes: seen })

    await press('Leave')
    await expect.poll(routes).toBe(`${seen} /preview`)
    expect(page.url()).toBe(`${origin}/preview`)
  })

  it('goes to an entry two steps away on Leave', async () => {
    await title().fill('Draft')
    await page.evaluate(() => window.history.go(-2))
    await question().waitFor()
    expect(page.url()).toBe(`${origin}/edit`)

    await press('Leave')
    await expect.poll(routes).toBe('/home /list /edit /home')
    expect(page.url()).toBe(`${origin}/home`)
  })

  it('goes back without asking when the person discards the changes', async () => {
    await title().fill('Draft')
    await press('Discard')
    await expect.poll(routes).toBe('/home /list /edit /list')
    expect(page.url()).toBe(`${origin}/list`)
    expect(await question().count()).toBe(0)
  })
})

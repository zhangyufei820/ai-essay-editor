#!/usr/bin/env node
// Run against the local classic dev/preview server. No backend or credits needed:
// node scripts/check-media-playground-upscale.mjs 3178
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'

const origin = `http://127.0.0.1:${Number(process.argv[2] || 3178)}`
const samples = new URL(
  '../src-patch/web/classic/src/pages/MediaPlayground/samples/',
  import.meta.url,
)
const sample = (name) => readFileSync(new URL(`${name}.webp`, samples))
const user = { id: 1, role: 1, username: 'local', group: 'default' }
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })

async function check(width, height, theme) {
  const page = await browser.newPage({
    viewport: { width, height },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(
    ({ user, theme }) => {
      localStorage.setItem('user', JSON.stringify(user))
      localStorage.setItem('i18nextLng', 'zh-CN')
      localStorage.setItem('theme-mode', theme)
    },
    { user, theme },
  )
  const task = (id, age) => ({
    task_id: id,
    created_at: Math.floor(Date.now() / 1000) - age,
    model: '精准放大',
    scale_factor: 4,
    status: 'SUCCESS',
    cache_status: 'ready',
    output: { width: 2304, height: 2560 },
    amount_cny: 2.252,
    url: `/pg/upscale/tasks/${id}/download`,
    item: { cachedUrl: `/pg/media/files/${id}.webp` },
  })
  const history = [task('previous', 600), task('older', 1200)]
  let submissions = 0
  let refreshes = 0
  await page.route('**/*', (route) => {
    const req = route.request()
    const { origin: host, pathname } = new URL(req.url())
    if (host !== origin) return route.abort()
    if (!/^\/(api|pg|v1)\//.test(pathname)) return route.continue()
    if (pathname.endsWith('.webp') || pathname.endsWith('/download')) {
      return route.fulfill({
        body: sample(pathname.includes('current') ? 'macro' : 'opera'),
        contentType: 'image/webp',
      })
    }
    const reply = (data) => route.fulfill({ json: { success: true, data } })
    if (pathname === '/api/status') return reply({ setup: true, theme: 'classic' })
    if (pathname === '/api/user/self') return reply(user)
    if (pathname === '/api/user/models')
      return reply(['gpt-image-2-4K', 'doubao-seedream-5-5-261028'])
    if (pathname === '/pg/upscale/estimate') {
      const scale = req.postDataJSON().scale_factor
      return reply({
        input: { width: 576, height: 640 },
        output: { width: 576 * scale, height: 640 * scale },
        amount_cny: scale === 4 ? 2.252 : 0.613,
        allowed_scale_factors: [2, 4, 8, 16],
      })
    }
    if (pathname === '/pg/upscale/tasks') {
      if (req.method() === 'POST') {
        submissions++
        return reply({ task_id: 'current', status: 'SUBMITTED' })
      }
      refreshes++
      return reply({ tasks: history })
    }
    if (pathname === '/pg/upscale/tasks/current') return reply(task('current', 0))
    return reply({})
  })

  const el = (selector) => page.locator(selector)
  const controls = el('.mp-upscale-controls')
  const compare = el('.mp-upscale-compare')
  const detail = el('#mp-result-detail')
  const chooser = controls.locator('input[type=file]')
  await page.goto(`${origin}/console/media-playground`)
  await el('.mp-task-type-tabs').getByRole('button', { name: '高清放大' }).click()
  await expect(el('.mp-upscale-task')).toHaveCount(2)
  await expect(detail).toHaveCount(0)
  await expect(compare).toBeVisible()
  if (width < 980) {
    await el('.mp-stage-switch button').first().click()
    await expect(compare).toBeHidden()
    await el('.mp-upscale-heading button').click()
    await expect(compare).toBeInViewport()
  }
  await el('.mp-upscale-task-heading button').click()
  await expect.poll(() => refreshes).toBeGreaterThan(1)
  await expect(detail).toHaveCount(0)
  await el('.mp-upscale-modes button').last().click()
  await el('.mp-upscale-advanced summary').click()
  await expect(controls.locator('textarea')).toBeVisible()
  await el('.mp-upscale-advanced summary').click()
  await el('.mp-upscale-modes button').first().click()
  await chooser.setInputFiles({
    name: `${'long-file-name-'.repeat(10)}.webp`,
    mimeType: 'image/webp',
    buffer: sample('macro-medium'),
  })
  await expect(compare.locator('img')).toHaveCount(1)
  await el('.mp-upscale-scales button').nth(1).click()
  await expect(el('.mp-upscale-submit')).toContainText('2.252')
  await el('.mp-upscale-submit').click()
  await expect(el('.mp-upscale-task.is-submitted')).toHaveCount(1)
  await expect(compare.locator('img')).toHaveCount(2)
  await expect(compare.locator('img').last()).toHaveAttribute(
    'src',
    '/pg/media/files/current.webp',
  )
  await expect(detail).toHaveCount(0)
  const left = await controls.boundingBox()
  const right = await compare.boundingBox()
  if (width >= 980)
    assert(left.x + left.width <= right.x && right.width > 480, 'overlapping columns')
  else assert(left.y + left.height <= right.y, 'mobile controls must come first')
  const checkOverflow = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.mp-page, .mp-workbench, .mp-upscale-controls, .mp-upscale-compare, .mp-upscale-task, .mp-result-inspector',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    )
  assert.deepEqual(await checkOverflow(), [])
  const download = page.waitForEvent('download')
  await compare.locator('a[download]').click()
  assert.equal((await download).url(), `${origin}/pg/upscale/tasks/current/download`)
  await compare.locator('.mp-upscale-open').click()
  await expect(detail.locator('img')).toHaveAttribute('src', '/pg/media/files/current.webp')
  await expect(detail.locator('.mp-result-inspector-meta')).toContainText('4 倍')
  await expect(detail.locator('.mp-result-inspector-prompt')).toHaveCount(0)
  const actions = detail.locator('.mp-result-inspector-next button')
  await expect(actions).toHaveCount(5)
  if (width >= 1400) {
    const rows = await actions.evaluateAll((buttons) =>
      buttons.map((button) => button.offsetTop),
    )
    assert.equal(new Set(rows).size, 1, 'desktop detail actions should fit on one row')
  }
  await el('.mp-detail-back').click()
  await expect(compare.locator('.mp-upscale-open')).toBeFocused()
  await el('.mp-upscale-task button').nth(1).click()
  await expect(detail.locator('img')).toHaveAttribute('src', '/pg/media/files/previous.webp')
  await expect(compare).toBeHidden()
  assert.deepEqual(await checkOverflow(), [])
  await el('.mp-detail-back').click()
  await expect(compare).toBeVisible()
  await el('.mp-stage-switch button').first().click()
  await el('.mp-artwork-open').first().click()
  await el('.mp-detail-back').click()
  await expect(el('.mp-results-section')).toBeVisible()
  await chooser.setInputFiles({
    name: 'other.webp',
    mimeType: 'image/webp',
    buffer: sample('opera-medium'),
  })
  await expect(compare).toBeVisible()
  await expect(compare.locator('img')).toHaveCount(1)
  assert.equal(submissions, 1)
  assert.deepEqual(errors, [])
  console.log(`${width}×${height} ${theme}: upscale workflow passed`)
  await page.close()
}

try {
  await check(1652, 946, 'dark')
  await check(390, 844, 'light')
} finally {
  await browser.close()
}

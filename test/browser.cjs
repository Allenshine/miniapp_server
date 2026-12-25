// Optional browser regression using a disposable in-memory database.
const { chromium } = require('playwright-core')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function exercise(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  const errors = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('dialog', (d) => d.accept())
  const click = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first().click()
  const text = (s) => page.getByText(s, { exact: true }).first().waitFor()
  const switchTo = async (id) => {
    const ready = page.waitForResponse((r) => r.url().includes('/api/home'))
    await page.locator('#account').selectOption(id)
    await ready
    await page.waitForFunction(
      (id) =>
        document.querySelector('#account option:checked')?.value === id &&
        document.querySelector('.avatar')?.textContent ===
          document.querySelector('#account option:checked')?.textContent[0],
      id,
    )
  }
  await page.goto(base, { waitUntil: 'networkidle' })
  await text('海岸放映厅')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 950 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    if (process.env.ORBIT_CAPTURE)
      await page.screenshot({ path: process.env.ORBIT_CAPTURE + '/catalog-' + width + '.png' })
  }
  await page.setViewportSize({ width: 1440, height: 960 })
  await click('海岸放映厅')
  await text('圈内内容')
  for (const label of ['成员', '签到', '奖励', '活动', '群聊', '榜单', '经营', '消息', '内容']) {
    await click(label, page.locator('.tabs'))
    await page.waitForFunction((t) => document.querySelector('.tabs .active')?.innerText.startsWith(t), label)
  }
  await switchTo('fan')
  await click('签到', page.locator('.overview > .bar'))
  await text('已签到')
  await click('奖励', page.locator('.tabs'))
  await click('领取')
  await click('签到', page.locator('.tabs'))
  await text('补签卡 1 张')
  await click('活动', page.locator('.tabs'))
  await click('立即报名')
  await page.locator('dialog input[name=f0]').fill('留声机')
  await click('确认报名')
  await text('审核中')
  await switchTo('helper')
  await click('通过')
  await text('已通过')
  await switchTo('fan')
  const ticket = await page.locator('article code').innerText()
  await switchTo('helper')
  await click('核销')
  await page.locator('dialog input[name=ticket]').fill(ticket)
  await click('确认')
  await text('已核销')
  await switchTo('ops')
  await click('‹ 圈子列表')
  await click('＋ 新建圈子')
  await page.locator('[name=name]').fill('南方信箱')
  await page.locator('[name=entity]').fill('album-9001')
  await click('提交审核')
  await page.locator('section.review').first().waitFor()
  await switchTo('lead')
  await click('审核通过')
  await text('已通过')
  await click('圈子管理')
  await click('南方信箱')
  await text('圈内内容')
  await click('退出')
  await text('选择本地演示身份')
  assert.deepEqual(errors, [])
  console.log('Browser checks passed: catalog, mobile layout, attendance, rewards, approval, logout.')
}
async function run() {
  const { Store } = await import('../store.mjs')
  const { serverFor } = await import('../http.mjs')
  const { seed } = await import('../demo.mjs')
  const db = new Store(':memory:')
  seed(db)
  const api = serverFor(db)
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  let browser
  try {
    browser = await chromium.launch(
      process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
    )
    await exercise(browser, 'http://127.0.0.1:' + api.address().port)
  } finally {
    await browser?.close()
    await new Promise((done) => api.close(done))
    db.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

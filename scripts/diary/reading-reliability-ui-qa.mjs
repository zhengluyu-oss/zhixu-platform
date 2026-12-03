// Run against an isolated local Vite preview. Every API response below is synthetic.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const port = Number(process.env.DIARY_UI_PORT || 15173)
assert.ok([15173, 15174].includes(port))
const base = `http://127.0.0.1:${port}`
const a = '1026166a-b4da-4201-8c00-3b1111111111'
const b = '1026166a-b4da-4201-8c00-3b2222222222'
const date = '2026-10-16T08:30:00Z'
const record = (id, title) => ({ id, title, body: '这是合成日记。', createdAt: date, updatedAt: date, coveredFrom: null, coveredTo: null, revision: 3 })
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
})

async function fixture({ owner, width }) {
  const context = await browser.newContext({ viewport: { width, height: 720 }, reducedMotion: 'reduce' })
  await context.addInitScript(() => localStorage.setItem('Token', JSON.stringify({ token: 'synthetic-diary-qa', expire: new Date(Date.now() + 3600000).toISOString() })))
  const entries = new Map([[a, record(a, '合成日记 A')], [b, record(b, '合成日记 B')]])
  const io = { reads: [], writes: [], lists: [], calendar: 0, failNext: false, allowed: true, hold: null, errors: [] }
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method()
    if (url.origin !== base) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const path = url.pathname.slice(4)
    const reply = (data, code = 200, msg = '') => route.fulfill({ status: code, json: { code, data, msg } })
    if (path === '/user/auth/info') return reply({ id: owner ? 1 : 2, username: owner ? 'owner' : 'reader', roles: ['ROLE_USER'], nickname: '合成账号' })
    if (path === '/site-modules/access') return reply(['home', 'experience', 'blog', 'shares', 'photos', 'about', 'diary', 'knowledge'].map(key => ({ key, name: key, allowed: key !== 'diary' || io.allowed, publicAccess: false })))
    if (path === '/websiteInfo/front') return reply({ websiteName: '日记验收', webmasterAvatar: '', recordNumber: '' })
    if (path === '/diary/view/capabilities') return reply({ allowed: io.allowed, available: io.allowed, canManage: owner })
    if (path === '/diary/auth/capabilities' && owner) return reply({ allowed: io.allowed, available: io.allowed })
    if (path === '/diary/auth/ai/capabilities' || path === '/diary/auth/coaching/capabilities') return reply({ enabled: false, available: false })
    const request = /^\/diary\/(view|auth)\/(.*)$/.exec(path)
    if (!request) return reply([])
    const [, role, endpoint] = request
    if (!io.allowed || role === 'auth' && !owner) return reply(null, 403, '无权访问')
    if (endpoint === 'entries/search') {
      const filter = req.postDataJSON()
      io.lists.push(filter)
      const rows = [...entries.values()].filter(row => !filter.keyword || row.title.includes(filter.keyword))
      const size = filter.pageSize || 20, page = filter.page || 1
      return reply({ records: rows.slice((page - 1) * size, page * size).map(row => ({ ...row, body: '' })), total: rows.length, page, pageSize: size })
    }
    if (endpoint === 'calendar') { io.calendar++; return reply([]) }
    const match = /^entries\/([^/]+)(?:\/(history|restore))?$/.exec(endpoint)
    if (!match) return reply([], 200)
    const [, id, action] = match, entry = entries.get(id)
    if (!entry) return reply(null, 404, '未找到日记')
    if (action === 'history') return reply({ total: 1, records: [{ ...entry, revision: 1, savedAt: date, action: 'CREATE' }] })
    if (method === 'GET') {
      io.reads.push({ role, id })
      if (io.failNext) { io.failNext = false; return reply(null, 503, '模拟读取失败') }
      if (io.hold?.id === id) await io.hold.wait
      return reply(entry)
    }
    const input = req.postDataJSON()
    io.writes.push({ method, id, action, input })
    if (input.expectedRevision !== entry.revision) return reply(null, 409, '版本冲突')
    Object.assign(entry, { revision: entry.revision + 1, title: input.title ?? entry.title, updatedAt: '2026-10-17T08:30:00Z' })
    return reply({ entryId: id, mutationId: input.mutationId, revision: entry.revision, savedAt: entry.updatedAt })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', error => io.errors.push(error.message))
  return { context, page, entries, io }
}

async function ownerChecks() {
  const { context, page, entries, io } = await fixture({ owner: true, width: 1366 })
  try {
    const fillTitle = page.locator('.title-field input')
    const selected = page.getByRole('button', { name: /合成日记 B/ })
    const reader = page.getByRole('region', { name: '日记阅读' })
    await page.clock.install()
    await page.goto(`${base}/diary?entry=${a}`)
    await fillTitle.waitFor()
    assert.equal(await fillTitle.inputValue(), entries.get(a).title)
    await selected.click()
    await reader.getByRole('heading', { name: entries.get(b).title }).waitFor()

    await page.clock.fastForward(35000)
    assert.equal(io.writes.length, 0, 'reading does not schedule any save')
    assert.equal(io.reads.filter(x => x.id === b).length, 1, 'read route fetches the entry once')
    let release = () => {}
    io.hold = { id: a, wait: new Promise(resolve => { release = resolve }) }
    await reader.getByRole('button', { name: /返回日记列表/ }).click()
    await page.waitForURL(`**/diary?entry=${a}`)
    await page.getByText('正在读取日记…', { exact: true }).waitFor()
    assert.equal(await fillTitle.count(), 0, 'the stale editor is absent during navigation')
    assert.equal(await page.getByRole('dialog', { name: '还有内容或操作未获确认' }).count(), 0)
    await page.keyboard.press('Control+s')
    assert.equal(io.writes.length, 0, 'keyboard save is disabled while loading')
    release(); io.hold = null
    await fillTitle.waitFor()
    assert.equal(await fillTitle.inputValue(), entries.get(a).title)

    // An intentional edit saves only A and refreshes affected list data once.
    const reads = io.reads.length, calendars = io.calendar, lists = io.lists.length
    await fillTitle.fill('合成日记 A 已编辑')
    await page.getByRole('button', { name: '保存 / 重试', exact: true }).click()
    await page.getByText('已保存', { exact: true }).waitFor()
    assert.equal(io.writes.length, 1)
    assert.equal(io.writes[0].id, a)
    assert.equal(io.reads.length, reads)
    assert.equal(io.calendar, calendars)
    assert.equal(io.lists.length, lists + 1)

    // A concurrent browser updates A after the owner sees the confirmation.
    await page.getByRole('button', { name: '删除日记', exact: true }).click()
    const deleteDialog = page.getByRole('dialog', { name: '删除日记' })
    await deleteDialog.waitFor()
    entries.get(a).revision++
    await deleteDialog.getByRole('button', { name: /^(确定|OK)$/ }).click()
    await page.getByText('版本已变化，操作未执行，请重新读取并比较').waitFor()
    assert.equal(io.writes.length, 2)
    assert.equal(io.writes[1].input.expectedRevision, entries.get(a).revision - 1)
    await page.getByRole('button', { name: '重新读取', exact: true }).click()
    await fillTitle.waitFor()
    await page.getByRole('button', { name: '修改历史', exact: true }).click()
    await page.getByRole('button', { name: '恢复为新版本', exact: true }).click()
    const restore = page.getByRole('dialog', { name: '恢复历史' })
    await restore.waitFor()
    entries.get(a).revision++
    await restore.getByRole('button', { name: /^(确定|OK)$/ }).click()
    await page.getByText('版本已变化，操作未执行，请重新读取并比较').waitFor()
    assert.equal(io.writes.length, 3)
    assert.equal(io.writes[2].input.expectedRevision, entries.get(a).revision - 1)
    assert.equal(io.writes[2].input.sourceRevision, 1)
    assert.deepEqual(io.errors, [])
  } finally { await context.close() }
}

async function mobileChecks() {
  const { context, page, entries, io } = await fixture({ owner: true, width: 360 })
  try {
    await page.goto(base + '/diary')
    await page.getByRole('button', { name: /查阅日记/ }).click()
    await page.waitForURL('**/diary?mode=list')
    await page.getByText('日历与筛选').click()
    await page.getByRole('searchbox', { name: '搜索标题与正文' }).fill('合成日记')
    await page.getByLabel('每页篇数').fill('1')
    await page.getByRole('button', { name: '应用筛选' }).click()
    await page.getByRole('button', { name: '下一页' }).click()
    const selected = page.getByRole('button', { name: /合成日记 B/ })
    await selected.click()
    const reader = page.getByRole('region', { name: '日记阅读' })
    await reader.getByRole('heading', { name: entries.get(b).title }).waitFor()
    await page.goBack()
    await page.waitForURL('**/diary?mode=list')
    await selected.waitFor()
    assert.equal(await page.getByRole('searchbox', { name: '搜索标题与正文' }).inputValue(), '合成日记')
    await page.waitForFunction(id => document.activeElement?.getAttribute('data-entry-id') === id, b)
    assert.equal(io.lists.at(-1).page, 2)
    Object.assign(entries.get(a), { coveredFrom: '2026-10-10', coveredTo: '2026-10-12', body: '日记书第一章正文' })
    Object.assign(entries.get(b), { body: '没有填写日期的正文' })
    await page.getByRole('button', { name: '打开日记书' }).click()
    const book = page.getByRole('region', { name: '我的日记书' })
    await book.getByText('日记书第一章正文', { exact: true }).waitFor()
    await book.getByRole('link', { name: '未填写内容日期' }).click()
    await book.getByText('没有填写日期的正文', { exact: true }).waitFor()
    assert.equal(await book.getByRole('heading', { name: '2026-10-10 至 2026-10-12' }).count(), 1)
    assert.equal(io.writes.length, 0)
    await book.getByRole('button', { name: /返回日记列表/ }).click()
    await selected.waitFor()
    assert.equal(io.writes.length, 0)
    assert.deepEqual(io.errors, [])
  } finally { await context.close() }
}

async function readerChecks() {
  const { context, page, entries, io } = await fixture({ owner: false, width: 360 })
  try {
    io.failNext = true
    await page.goto(`${base}/diary?entry=${b}&mode=read`)
    const reader = page.getByRole('region', { name: '日记阅读' })
    await reader.getByText('模拟读取失败').waitFor()
    const lists = io.lists.length
    await reader.getByRole('button', { name: '重新读取' }).click()
    await reader.getByRole('heading', { name: entries.get(b).title }).waitFor()
    assert.equal(io.lists.length, lists)
    assert.deepEqual(io.reads, [{ role: 'view', id: b }, { role: 'view', id: b }])
    assert.equal(await page.getByRole('button', { name: '编辑日记' }).count(), 0)
    assert.equal(io.writes.length, 0)
    io.allowed = false
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('diary-session-invalid', { detail: 403 })))
    await reader.waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(entries.get(b).body).count(), 0)
    assert.deepEqual(io.errors, [])
  } finally { await context.close() }
}

try {
  await ownerChecks()
  await mobileChecks()
  await readerChecks()
  console.log('Diary browser checks passed: read-only requests, slow navigation, save ACK, delete/restore conflict, mobile list and reader permissions.')
} finally { await browser.close() }

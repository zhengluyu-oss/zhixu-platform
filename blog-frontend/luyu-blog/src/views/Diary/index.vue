<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { MdEditor, MdPreview } from 'md-editor-v3'
import 'md-editor-v3/lib/style.css'
import useUserStore from '@/store/modules/user'
import { diaryApi, type DiaryAction, type DiaryFilter, type DiaryHistory } from '@/utils/diary-api'
import { DiarySaver, type DiaryAck, type DiaryEntry, type DiaryContent, type DiaryWrite } from '@/utils/diary-save'
import { sanitizePrivateDiary } from '@/utils/diary-preview'
import { registerPrivateWorkspaceGuard } from '@/utils/private-workspace'
import DiaryAiPanel from './DiaryAiPanel.vue'
import CoachingPanel from './CoachingPanel.vue'
import DiaryReadingView from './DiaryReadingView.vue'
import DiaryBook from './DiaryBook.vue'
import { EditPen, Reading, ChatDotRound, DocumentChecked, Aim, Lock } from '@element-plus/icons-vue'

const user = useUserStore(), route = useRoute(), router = useRouter()
const workspace = ref<'write' | 'question' | 'review' | 'goals'>('write'), reviewType = ref<'diary' | 'period'>('diary')
const workspaceItems = [{ key: 'write', label: '写日记', hint: '记录与查阅', icon: EditPen }, { key: 'question', label: '问日记', hint: '检索与回答', icon: ChatDotRound }, { key: 'review', label: '做复盘', hint: '回看一段经历', icon: DocumentChecked }, { key: 'goals', label: '目标行动', hint: '尝试与反馈', icon: Aim }] as const
const coaching = ref<InstanceType<typeof CoachingPanel>>(), coachingReady = ref(false)
const gate = ref('checking'), gateMessage = ref('正在确认私密日记访问资格'), account = ref('')
const saver = new DiarySaver(diaryApi.save, () => { view.value = saver.snapshot() }, refreshAfterSave)
const view = ref(saver.snapshot()), metadata = ref<DiaryEntry>(), serverConflict = ref<DiaryEntry>()
const routeEntry = computed(() => typeof route.query.entry === 'string' ? route.query.entry : '')
const readMode = computed(() => route.query.mode === 'read')
const listMode = computed(() => route.query.mode === 'list')
const bookOpen = ref(false)
watch(listMode, () => { bookOpen.value = false })
const editorId = computed(() => !readMode.value && !listMode.value ? routeEntry.value : '')
const readingEntry = ref<DiaryEntry>(), readingError = ref('')
const editorLoading = ref(false), editorError = ref('')
const browseList = ref<HTMLElement>()
let newDraftId = ''
let listReturn: { id: string; path: string; top: number } | undefined
const rows = ref<DiaryEntry[]>([]), total = ref<number | null>(null), listError = ref(''), listBusy = ref(false)
const filter = ref<DiaryFilter>({ axis: 'created', keyword: '', page: 1, pageSize: 20, from: '', to: '', deleted: false })
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const month = ref(today.slice(0, 7)), calendar = ref<{ date: string; count: number }[]>([]), calendarError = ref('')
const preview = ref(false), browsing = ref(false), historyOpen = ref(false), history = ref<DiaryHistory[]>([]), historyPage = ref(1), historyTotal = ref(0)
const actionBusy = ref(false)
const historyError = ref(''), leaveOpen = ref(false), leavingBusy = ref(false), actionError = ref('')
const pendingAction = ref<{ id: string; type: 'remove' | 'restore'; payload: DiaryAction }>()
let actionFlight: Promise<void> | undefined, leavePromise: Promise<boolean> | undefined, finishLeave: ((value: boolean) => void) | undefined
let identitySequence = 0, detailSequence = 0, readingSequence = 0, listSequence = 0, calendarSequence = 0, historySequence = 0, disposed = false
const statusText = computed(() => actionBusy.value ? '正在确认操作结果' : pendingAction.value ? '操作结果未确认' : ({ clean: view.value.revision ? '已保存' : '尚未保存', dirty: '有修改未保存', saving: '保存中', failed: '保存未确认', conflict: '存在版本冲突', locked: '编辑已锁定' }[view.value.state]))
const editorReady = computed(() => gate.value === 'ready' && !!editorId.value && editorId.value === view.value.id && !editorLoading.value && !editorError.value && view.value.state !== 'locked')
const editable = computed(() => editorReady.value && !metadata.value?.deletedAt && !pendingAction.value && !actionBusy.value)
const calendarCells = computed(() => {
  if (!/^\d{4}-\d{2}$/.test(month.value)) return []
  const date = new Date(month.value + '-01T00:00:00Z'), days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  return [...Array(date.getUTCDay()).fill(null), ...Array.from({ length: days }, (_, index) => ({ day: index + 1, date: month.value + '-' + String(index + 1).padStart(2, '0') }))]
})
const countFor = (date: string) => calendar.value.find(item => item.date === date)?.count || 0
const formatTime = (time?: string) => time ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time)) : '首次保存后记录'
function edit(patch: Partial<DiaryContent>) { if (editable.value) saver.edit(patch) }
function resetPrivateView() {
  detailSequence++; readingSequence++; listSequence++; calendarSequence++; historySequence++
  saver.clear(); rows.value = []; total.value = null; metadata.value = undefined; serverConflict.value = undefined
  history.value = []; historyOpen.value = false; calendar.value = []; pendingAction.value = undefined
  readingEntry.value = undefined; readingError.value = ''; editorLoading.value = false; editorError.value = ''; actionError.value = ''
  listReturn = undefined
}
function download(content: Blob | string, name: string) {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'application/json;charset=UTF-8' }) : content)
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function downloadDraft() {
  if (!editorReady.value) return
  download(JSON.stringify({ id: view.value.id, revision: view.value.revision, ...view.value.content }, null, 2), 'diary-draft-' + (view.value.id || 'unsaved') + '.json')
}
async function loadList() {
  if (gate.value !== 'ready') return
  const sequence = ++listSequence, identity = account.value; listBusy.value = true; listError.value = ''
  try {
    const result = await diaryApi.search({ ...filter.value, from: filter.value.from || null, to: filter.value.to || null })
    if (sequence !== listSequence || gate.value !== 'ready' || identity !== account.value) return
    rows.value = result.records; total.value = result.total
  } catch (error: any) { if (sequence === listSequence) listError.value = error.message || '列表加载失败' }
  finally { if (sequence === listSequence) listBusy.value = false }
}
async function loadCalendar() {
  if (gate.value !== 'ready' || !/^\d{4}-\d{2}$/.test(month.value)) return
  const sequence = ++calendarSequence, identity = account.value; calendarError.value = ''
  try { const result = await diaryApi.calendar(month.value); if (sequence === calendarSequence && gate.value === 'ready' && identity === account.value) calendar.value = result }
  catch { if (sequence === calendarSequence) calendarError.value = '日历加载失败，可重新选择月份重试' }
}
const isDiaryId = (id: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
async function readEntry(id: string, resumeDraft = false) {
  const sequence = ++detailSequence, identity = identitySequence
  editorLoading.value = true; editorError.value = ''; actionError.value = ''
  try {
    if (!isDiaryId(id)) throw new Error('无法识别这篇日记，请返回列表重新打开。')
    const entry = await diaryApi.read(id).catch(error => {
      if (resumeDraft && saver.revision === 0 && error.status === 404) return undefined
      throw error
    })
    if (sequence !== detailSequence || gate.value !== 'ready' || identity !== identitySequence || editorId.value !== id) return
    if (entry && entry.id !== id) throw new Error('返回的日记与所选篇目不符。')
    if (resumeDraft && saver.id === id && (saver.dirty || !entry)) {
      saver.resume(entry)
    } else if (entry) {
      saver.attach(entry); metadata.value = entry; serverConflict.value = undefined; historyOpen.value = false; preview.value = false
    }
  } catch (error: any) {
    if (sequence === detailSequence && identity === identitySequence && editorId.value === id) editorError.value = error.message || '日记读取失败'
  } finally {
    if (sequence === detailSequence) editorLoading.value = false
  }
}
async function fetchReading() {
  const sequence = ++readingSequence, identity = identitySequence, id = routeEntry.value
  readingEntry.value = undefined; readingError.value = ''
  if (!isDiaryId(id)) {
    readingError.value = '无法识别这篇日记，请返回列表重新打开。'
    return
  }
  try {
    const entry = await diaryApi.read(id)
    if (sequence !== readingSequence || identity !== identitySequence || gate.value !== 'ready' || !readMode.value || routeEntry.value !== id) return
    if (entry.id !== id) throw new Error('返回的日记与所选篇目不符。')
    readingEntry.value = entry
  } catch (error: any) {
    if (sequence === readingSequence && identity === identitySequence && gate.value === 'ready') readingError.value = error.message || '日记读取失败'
  }
}
function syncRoute(resumeDraft = false) {
  if (gate.value !== 'ready') return
  readingSequence++; detailSequence++; historySequence++
  readingEntry.value = undefined; readingError.value = ''; editorLoading.value = false; editorError.value = ''; actionError.value = ''
  const id = editorId.value
  if (saver.id !== id && !saver.dirty && !pendingAction.value) {
    saver.clear(); metadata.value = undefined; serverConflict.value = undefined; history.value = []; historyOpen.value = false; preview.value = false
  }
  if (readMode.value) return fetchReading()
  if (!id) return
  if (id === newDraftId) {
    saver.attach({ id })
    return
  }
  if (resumeDraft || id !== saver.id) return readEntry(id, resumeDraft && id === saver.id)
}
function refreshAfterSave(ack: DiaryAck, request: DiaryWrite) {
  if (disposed || gate.value !== 'ready' || editorId.value !== ack.entryId || saver.id !== ack.entryId) return
  const old = metadata.value
  metadata.value = {
    id: ack.entryId, revision: ack.revision, createdAt: old?.createdAt ?? ack.savedAt, updatedAt: ack.savedAt,
    title: request.title, body: request.body, coveredFrom: request.coveredFrom, coveredTo: request.coveredTo
  }
  if (ack.revision !== request.expectedRevision) void loadList()
  if (request.expectedRevision === 0) void loadCalendar()
}
function guardLeave(): Promise<boolean> {
  if (!saver.dirty && !pendingAction.value) return Promise.resolve(true)
  if (leavePromise) return leavePromise
  leaveOpen.value = true
  leavePromise = new Promise(resolve => { finishLeave = value => { leaveOpen.value = false; leavePromise = undefined; finishLeave = undefined; resolve(value) } })
  return leavePromise
}
async function answerLeave(action: 'save' | 'stay' | 'discard') {
  if (action === 'stay') { finishLeave?.(false); return }
  if (action === 'discard') { saver.clear(); pendingAction.value = undefined; metadata.value = undefined; finishLeave?.(true); return }
  leavingBusy.value = true
  try { if (pendingAction.value) await retryAction(); await saver.flush(); if (saver.dirty || pendingAction.value) throw new Error('仍有未确认内容'); finishLeave?.(true) }
  catch (error: any) { ElMessage.error(error.message || '保存未完成，请继续编辑或下载草稿') }
  finally { leavingBusy.value = false }
}
async function choose(id: string) {
  workspace.value = 'write'
  if (editorId.value === id) return
  await router.replace({ path: '/diary', query: { entry: id } })
}
function openList() {
  return router.push({ path: '/diary', query: { mode: 'list' } })
}
async function selectWorkspace(key: typeof workspace.value) {
  if (listMode.value) {
    const failure = await router.push({ path: '/diary' })
    if (failure) return
  }
  workspace.value = key
}
function openReading(id: string) {
  browsing.value = true
  listReturn = { id, path: route.fullPath, top: window.scrollY }
  return router.push({ path: '/diary', query: { entry: id, mode: 'read' }, state: { diaryReaderOpenedFromList: true } })
}
function closeReading() {
  browsing.value = true
  if (window.history.state?.diaryReaderOpenedFromList) router.back()
  else void router.replace({ path: '/diary', query: { mode: 'list' } })
}
async function createEntry() {
  if (newDraftId) return
  const id = crypto.randomUUID()
  newDraftId = id
  try {
    const failure = await router.replace({ path: '/diary', query: { entry: id } })
    if (!failure) { workspace.value = 'write'; browsing.value = false }
  } finally {
    newDraftId = ''
  }
}
async function save() { if (!editable.value) return; try { await saver.flush() } catch (error: any) { ElMessage.error(error.message || '保存未获确认') } }
async function compare() {
  if (!editorReady.value) return
  const id = editorId.value, identity = identitySequence, sequence = detailSequence
  try {
    const entry = await diaryApi.read(id)
    if (editorReady.value && editorId.value === id && identity === identitySequence && sequence === detailSequence) serverConflict.value = entry
  } catch (error: any) {
    if (identity === identitySequence && sequence === detailSequence) ElMessage.error(error.message)
  }
}
async function reloadServer() {
  const id = editorId.value, identity = identitySequence
  if (!id || !await guardLeave() || id !== editorId.value || identity !== identitySequence || gate.value !== 'ready') return
  await readEntry(id)
}
async function useLocal() {
  const confirmed = serverConflict.value, identity = identitySequence
  if (!editable.value || !confirmed || confirmed.id !== editorId.value) return
  try {
    await ElMessageBox.confirm('确认将当前本地内容作为新版本保存？服务器现有版本仍保留在历史中。', '处理冲突')
    if (!editable.value || confirmed !== serverConflict.value || confirmed.id !== editorId.value || identity !== identitySequence) return
    saver.resolveUsingLocal(confirmed); serverConflict.value = undefined; await saver.flush()
  } catch (error: any) { if (error instanceof Error) ElMessage.error(error.message) }
}
async function loadHistory() {
  if (!editorReady.value) return
  historyOpen.value = true; historyError.value = ''; const sequence = ++historySequence, id = view.value.id, identity = account.value
  try { const result = await diaryApi.history(id, historyPage.value); if (sequence === historySequence && id === view.value.id && gate.value === 'ready' && identity === account.value) { history.value = result.records; historyTotal.value = result.total } }
  catch (error: any) { if (sequence === historySequence) historyError.value = error.message || '历史加载失败' }
}
async function retryAction() {
  if (actionFlight) return actionFlight
  const action = pendingAction.value
  if (!action || !editorReady.value || editorId.value !== action.id) return
  const identity = identitySequence
  actionBusy.value = true
  actionFlight = (async () => {
    try {
      const ack = await (action.type === 'remove' ? diaryApi.remove(action.id, action.payload) : diaryApi.restore(action.id, action.payload))
      if (disposed || gate.value !== 'ready' || identity !== identitySequence || editorId.value !== action.id || pendingAction.value !== action) return
      if (ack.entryId !== action.id || ack.mutationId !== action.payload.mutationId || ack.revision !== action.payload.expectedRevision + 1) throw new Error('操作确认不完整，请重试原操作')
      pendingAction.value = undefined
      const showHistory = historyOpen.value
      await Promise.all([readEntry(action.id), loadList(), loadCalendar()])
      if (showHistory && editorReady.value && editorId.value === action.id && identity === identitySequence) await loadHistory()
    } catch (error: any) {
      if (disposed || identity !== identitySequence || editorId.value !== action.id) return
      actionError.value = error.status === 409 ? '版本已变化，操作未执行，请重新读取并比较' : '操作结果未确认，请保留此页并重试原操作'
      if ([400, 403, 404, 409].includes(Number(error.status))) pendingAction.value = undefined
      throw error
    } finally { actionFlight = undefined; actionBusy.value = false }
  })()
  return actionFlight
}
async function changeEntry(type: 'remove' | 'restore', sourceRevision?: number) {
  if (!editorReady.value || actionBusy.value || pendingAction.value) return
  const id = editorId.value, identity = identitySequence
  if (!await guardLeave() || !editorReady.value || editorId.value !== id || identity !== identitySequence || !view.value.revision) return
  const expectedRevision = view.value.revision
  actionBusy.value = true
  try {
    await ElMessageBox.confirm(type === 'remove' ? '移入已删除记录，正文与修改历史仍可恢复。' : '将所选历史内容及日期范围恢复为新的版本？', type === 'remove' ? '删除日记' : '恢复历史')
    if (!editorReady.value || editorId.value !== id || identity !== identitySequence || view.value.revision !== expectedRevision) return
    pendingAction.value = { id, type, payload: { mutationId: crypto.randomUUID(), expectedRevision, ...(sourceRevision ? { sourceRevision } : {}) } }
    await retryAction()
  } catch (error: any) { if (error instanceof Error) ElMessage.error(error.message) }
  finally { actionBusy.value = false }
}
async function exportEntries(format: 'json' | 'markdown') {
  if (!filter.value.from || !filter.value.to) { ElMessage.warning('请先选择导出的起止日期，最多366天'); return }
  try { if (saver.dirty) await ElMessageBox.confirm('导出仅含数据库已保存内容，不包含当前未确认的修改。', '导出范围'); download(await diaryApi.export(filter.value, format), format === 'json' ? 'diary.json' : 'diary-markdown.zip') }
  catch (error: any) { if (error instanceof Error) ElMessage.error(error.message) }
}
watch(() => [user.token, user.sessionState, user.userInfo?.username], async () => {
  const sequence = ++identitySequence, identity = user.userInfo?.username, token = user.token
  readingSequence++; detailSequence++; readingEntry.value = undefined
  if (user.sessionState !== 'ready' || !token || !identity) { saver.lock(); gate.value = 'locked'; gateMessage.value = '请在新标签页登录同一账号，再回到这里恢复编辑。未确认的草稿只保留在本页内存中。'; return }
  if (account.value && identity !== account.value) resetPrivateView()
  gate.value = 'checking'; saver.lock()
  try {
    const access = await diaryApi.capabilities()
    if (disposed || sequence !== identitySequence || token !== user.token) return
    if (!access.allowed) { resetPrivateView(); account.value = ''; gate.value = 'forbidden'; gateMessage.value = '当前账号无权访问私密日记'; return }
    account.value = identity
    if (!access.available) { gate.value = 'unavailable'; gateMessage.value = '日记未启用或暂时无法连接存储，公开博客不受影响'; return }
    gate.value = 'ready'
    await Promise.all([syncRoute(true), loadList(), loadCalendar()])
  } catch (error: any) { if (sequence === identitySequence && !disposed) { gate.value = 'unavailable'; gateMessage.value = error.message || '无法确认日记可用状态' } }
}, { immediate: true, flush: 'sync' })
watch([routeEntry, readMode, listMode], () => { void syncRoute() }, { flush: 'sync' })
onBeforeRouteLeave(() => guardLeave())
onBeforeRouteUpdate((to, from) => to.query.mode !== from.query.mode || to.query.entry !== from.query.entry ? guardLeave() : true)
watch(() => route.fullPath, async (path, before) => {
  if (!listReturn || listReturn.path !== path || !before.includes('mode=read')) return
  const saved = listReturn
  listReturn = undefined
  await nextTick()
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (route.fullPath !== path || gate.value !== 'ready') return
    browseList.value?.querySelector<HTMLButtonElement>(`[data-entry-id="${CSS.escape(saved.id)}"]`)?.focus({ preventScroll: true })
    window.scrollTo(0, saved.top)
  }))
})
const unregisterGuard = registerPrivateWorkspaceGuard(guardLeave)
const beforeUnload = (event: BeforeUnloadEvent) => { if (saver.dirty || pendingAction.value) { event.preventDefault(); event.returnValue = '' } }
const keydown = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && gate.value === 'ready') { event.preventDefault(); void save() } }
const sessionInvalid = (event: Event) => {
  identitySequence++; readingSequence++; detailSequence++; readingEntry.value = undefined
  saver.lock(); gate.value = (event as CustomEvent<number>).detail === 403 ? 'forbidden' : 'locked'
  gateMessage.value = gate.value === 'forbidden' ? '当前账号无权访问私密日记' : '登录已失效，请在新标签页登录同一账号，再回到此页恢复草稿'
  if (gate.value === 'forbidden') resetPrivateView()
}
let restoreRobots = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload); window.addEventListener('keydown', keydown); window.addEventListener('diary-session-invalid', sessionInvalid)
  const previous = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]'), old = previous?.content
  const robots = previous || document.createElement('meta'); robots.name = 'robots'; robots.content = 'noindex,nofollow,noarchive'; if (!previous) document.head.append(robots)
  restoreRobots = () => { if (previous) previous.content = old || ''; else robots.remove() }
})
onBeforeUnmount(() => { disposed = true; identitySequence++; detailSequence++; listSequence++; calendarSequence++; historySequence++; finishLeave?.(false); unregisterGuard(); saver.dispose(); resetPrivateView(); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('keydown', keydown); window.removeEventListener('diary-session-invalid', sessionInvalid); restoreRobots() })
</script>

<template>
  <main class="diary-workspace">
    <header v-if="!readMode || gate !== 'ready'" class="diary-heading"><div><span class="private-label"><Lock aria-hidden="true" />站主管理</span><h1>我的日记</h1><p>记录经历，也留一点时间给自己。查看范围由后台模块权限设置。</p></div><div class="workspace-tools"><span v-if="view.dirty" class="draft-indicator">有日记修改未保存</span><el-button v-if="gate === 'ready'" type="primary" @click="createEntry">新建日记</el-button></div></header>
    <section v-if="gate !== 'ready'" class="diary-gate" role="status"><h2>{{ gate === 'checking' ? '正在确认访问资格' : gate === 'forbidden' ? '私密空间' : '暂时无法编辑' }}</h2><p>{{ gateMessage }}</p><a v-if="gate === 'locked'" href="/auth/login" target="_blank" rel="noopener">在新标签页登录</a><el-button @click="user.getInfo().catch(() => {})">重新确认登录与存储状态</el-button></section>
    <template v-else>
      <DiaryReadingView v-if="readMode" :entry="readingEntry" :entry-id="routeEntry" :error="readingError" can-edit
        @back="closeReading" @retry="fetchReading" @edit="choose(routeEntry)" />
      <DiaryBook v-if="listMode && bookOpen" :key="account" @close="bookOpen = false" />
      <div :hidden="readMode || listMode && bookOpen" class="diary-workspaces">
      <nav class="workspace-nav" aria-label="日记工作区">
        <button type="button" :aria-pressed="listMode" @click="openList"><Reading aria-hidden="true" /><span><strong>查阅日记</strong><small>查找与阅读</small></span></button>
        <button v-for="item in workspaceItems" :key="item.key" type="button" :aria-pressed="!listMode && workspace === item.key" @click="selectWorkspace(item.key)"><component :is="item.icon" aria-hidden="true" /><span><strong>{{ item.label }}</strong><small>{{ item.hint }}</small></span></button>
      </nav>
      <!-- Keep workspaces mounted across local navigation; the owner gate still tears down private state. -->
      <div v-show="listMode || workspace === 'write'" class="writing-workspace" aria-label="写日记与查阅">
      <button v-if="!listMode" class="browse-toggle" type="button" :aria-expanded="browsing" @click="browsing = !browsing">{{ browsing ? '收起查阅区域' : '查阅与筛选日记' }}</button>
      <div class="diary-columns" :class="{ 'list-only': listMode }">
        <aside ref="browseList" class="diary-browser" :class="{ expanded: listMode || browsing }" aria-label="查阅日记">
          <div class="browser-heading"><h2>查阅记录</h2><span v-if="total !== null">{{ total }} 篇</span></div>
          <el-button v-if="listMode" type="primary" @click="bookOpen = true">打开日记书</el-button>
          <details class="browser-tools"><summary>日历与筛选</summary>
          <h2>写作日历</h2><label>月份<input v-model="month" type="month" @change="loadCalendar" /></label><p class="hint">按北京时间的创建日期计数，一篇跨日记录只算一篇。</p><p v-if="calendarError" role="alert">{{ calendarError }}</p>
          <div class="calendar-grid"><span v-for="day in ['日','一','二','三','四','五','六']" :key="day" class="weekday">{{ day }}</span><template v-for="(cell, index) in calendarCells" :key="index"><span v-if="!cell" /><button v-else type="button" :title="cell.date + ' 创建 ' + countFor(cell.date) + ' 篇'" @click="filter.axis = 'created'; filter.from = cell.date; filter.to = cell.date; filter.page = 1; loadList()">{{ cell.day }}<small v-if="countFor(cell.date)">{{ countFor(cell.date) }}篇</small></button></template></div>
          <h2>筛选记录</h2><form class="diary-filters" @submit.prevent="filter.page = 1; loadList()"><label>搜索标题与正文<input v-model="filter.keyword" type="search" placeholder="输入关键词" /></label><label>时间依据<select v-model="filter.axis"><option value="created">写下这篇的时间</option><option value="covered">内容记录的时间范围</option></select></label><label>开始日期<input v-model="filter.from" type="date" /></label><label>结束日期<input v-model="filter.to" type="date" /></label><p v-if="filter.axis === 'covered'" class="hint">按时间范围重叠匹配；未填写记录日期的篇目不会匹配。</p><label>每页篇数<input v-model.number="filter.pageSize" type="number" min="1" max="100" /></label><label class="checkbox"><input v-model="filter.deleted" type="checkbox" />查看已删除记录</label><el-button native-type="submit">应用筛选</el-button></form>
          </details>
          <h2>日记列表 <small v-if="total !== null">{{ total }}篇</small></h2><p v-if="listBusy" role="status">加载中…</p><div v-if="listError" role="alert"><p>{{ listError }}</p><el-button @click="loadList">重试</el-button></div><p v-else-if="!listBusy && total === 0" class="hint">此筛选下还没有记录。</p>
          <ul class="entry-list" :aria-busy="listBusy"><li v-for="entry in rows" :key="entry.id"><button type="button" :data-entry-id="entry.id" :class="{ selected: view.id === entry.id }" @click="openReading(entry.id)"><strong>{{ entry.title || '无标题日记' }}</strong><span>写于 {{ formatTime(entry.createdAt) }}</span><small v-if="entry.coveredFrom">内容日期 {{ entry.coveredFrom }} 至 {{ entry.coveredTo }}</small><small v-if="entry.updatedAt !== entry.createdAt">修改于 {{ formatTime(entry.updatedAt) }}</small></button></li></ul>
          <div v-if="(total || 0) > (filter.pageSize || 20)" class="pagination"><el-button :disabled="(filter.page || 1) <= 1" @click="filter.page = (filter.page || 1) - 1; loadList()">上一页</el-button><span>{{ filter.page }} / {{ Math.max(1, Math.ceil((total || 0) / (filter.pageSize || 20))) }}</span><el-button :disabled="(filter.page || 1) * (filter.pageSize || 20) >= (total || 0)" @click="filter.page = (filter.page || 1) + 1; loadList()">下一页</el-button></div>
          <details class="export"><summary>导出已保存记录</summary><p class="hint">先选择起止日期。每次最多366天、1000篇、20MiB，不包含本地未保存修改。</p><el-button @click="exportEntries('json')">JSON</el-button><el-button @click="exportEntries('markdown')">Markdown</el-button></details>
        </aside>
        <section v-if="!readMode && !listMode && !editorId" class="diary-empty"><h2>从一篇记录开始</h2><p>可以写今天，也可以一次记下过去十几天。记录日期可以留空。</p><el-button type="primary" @click="createEntry">新建第一篇日记</el-button></section>
        <section v-else-if="editorId && !editorReady" class="diary-empty">
          <p :role="editorError ? 'alert' : 'status'">{{ editorError || '正在读取日记…' }}</p><el-button v-if="editorError" @click="reloadServer">重新读取日记</el-button>
        </section>
        <section v-else-if="editorReady" class="diary-editor" aria-label="日记编辑器">
          <div class="save-toolbar"><div aria-live="polite"><strong>{{ statusText }}</strong><small v-if="view.savedAt">最近确认 {{ formatTime(view.savedAt) }}</small></div><div><el-button :disabled="!editable || !view.dirty || view.state === 'conflict'" @click="save">{{ view.state === 'saving' ? '保存中…' : '保存 / 重试' }}</el-button><el-button @click="downloadDraft">下载本地草稿</el-button></div></div>
          <p v-if="view.message" class="save-message" role="alert">{{ view.message }}</p><div v-if="actionError" role="alert"><p>{{ actionError }}</p><el-button v-if="pendingAction" @click="retryAction().catch(() => {})">重试原操作</el-button><el-button v-else @click="reloadServer">重新读取</el-button></div>
          <div v-if="view.state === 'conflict'" class="conflict"><h2>保留本地内容，先比较服务器版本</h2><el-button @click="compare">查看服务器内容</el-button><el-button @click="reloadServer">重新载入服务器版本</el-button><template v-if="serverConflict"><h3>服务器版本 {{ serverConflict.revision }}{{ serverConflict.deletedAt ? '（已删除）' : '' }}</h3><p>{{ serverConflict.title }}</p><pre>{{ serverConflict.body }}</pre><p>本地未保存内容仍保留在下面的编辑器中。</p><el-button :disabled="!!serverConflict.deletedAt" @click="useLocal">确认以本地内容保存新版本</el-button></template></div>
          <p v-if="metadata?.deletedAt" role="status">这篇日记已删除，可在修改历史中选择版本恢复。</p>
          <label class="title-field">标题（可选）<input :value="view.content.title" :disabled="!editable" placeholder="给这段经历一个标题" @input="edit({ title: ($event.target as HTMLInputElement).value })" /></label>
          <div class="coverage"><label>记录开始日期（可选）<input type="date" :value="view.content.coveredFrom || ''" :disabled="!editable" @input="edit({ coveredFrom: ($event.target as HTMLInputElement).value || null })" /></label><label>记录结束日期（可选）<input type="date" :value="view.content.coveredTo || ''" :disabled="!editable" @input="edit({ coveredTo: ($event.target as HTMLInputElement).value || null })" /></label></div>
          <p class="hint">创建：{{ formatTime(metadata?.createdAt) }} · 修改：{{ formatTime(metadata?.updatedAt) }}（北京时间）；与内容所记录的日期分开保存。</p>
          <div class="editor-tabs"><el-button :type="!preview ? 'primary' : 'default'" @click="preview = false">写日记</el-button><el-button :type="preview ? 'primary' : 'default'" @click="preview = true">安全预览</el-button><span>{{ Array.from(view.content.body).length }} / 100000 字</span></div>
          <MdPreview v-if="preview" :model-value="view.content.body" editor-id="private-diary-preview" :sanitize="sanitizePrivateDiary" no-mermaid no-katex no-highlight />
          <MdEditor v-else :model-value="view.content.body" :disabled="!editable" :preview="false" :toolbars="['bold','italic','title','quote','unorderedList','orderedList','code','link','revoke','next']" :footers="[]" :sanitize="sanitizePrivateDiary" no-prettier no-upload-img no-mermaid no-katex no-highlight @update:model-value="value => edit({ body: value })" />
          <p class="hint">正文仅保留在本页内存与私密数据库中；不会离线缓存。首版不加载外部图片或嵌入内容。</p>
          <div class="entry-actions"><el-button :disabled="!view.revision || !!pendingAction || actionBusy" @click="historyPage = 1; loadHistory()">修改历史</el-button><el-button v-if="!metadata?.deletedAt" type="danger" plain :disabled="!view.revision || !!pendingAction || actionBusy" @click="changeEntry('remove')">删除日记</el-button></div>
          <section v-if="historyOpen" class="history"><h2>修改历史</h2><p v-if="historyError" role="alert">{{ historyError }}</p><article v-for="item in history" :key="item.revision"><h3>版本 {{ item.revision }} · {{ formatTime(item.savedAt) }}</h3><p>{{ item.title || '无标题' }} · {{ item.action }} · {{ item.coveredFrom || '未填日期' }}{{ item.coveredTo ? ' 至 ' + item.coveredTo : '' }}</p><details><summary>查看此版本正文</summary><pre>{{ item.body }}</pre></details><el-button :disabled="!!pendingAction || actionBusy" @click="changeEntry('restore', item.revision)">恢复为新版本</el-button></article><div class="pagination"><el-button :disabled="historyPage <= 1" @click="historyPage--; loadHistory()">上一页</el-button><span>{{ historyPage }}</span><el-button :disabled="historyPage * 20 >= historyTotal" @click="historyPage++; loadHistory()">下一页</el-button></div></section>
        </section>
      </div>
      </div>
      <div v-show="!listMode && workspace === 'review'" class="review-options" aria-label="选择复盘类型"><button type="button" :aria-pressed="reviewType === 'diary'" @click="reviewType = 'diary'">日记复盘 <small>回顾所选日记正文</small></button><button type="button" :aria-pressed="reviewType === 'period'" @click="reviewType = 'period'">周／月回顾 <small>结合目标、行动和反馈</small></button></div>
      <DiaryAiPanel v-show="!listMode && (workspace === 'question' || workspace === 'review' && reviewType === 'diary')" :section="workspace === 'review' ? 'review' : 'question'" :active="!readMode && !listMode && (workspace === 'question' || workspace === 'review' && reviewType === 'diary')" :key="account" :blocked="view.state !== 'clean' || !!pendingAction || actionBusy" :entry-id="view.id" :revision="view.revision" :choices="rows.filter(e => !e.deletedAt).map(e => ({ id: e.id, title: e.title }))" :can-adopt="coachingReady" @browse-entries="openList" @open-entry="choose($event)" @adopt-suggestion="workspace = 'goals'; coaching?.adoptExisting($event)" @section-change="workspace = $event; reviewType = 'diary'" />
      <CoachingPanel v-show="!listMode && (workspace === 'goals' || workspace === 'review' && reviewType === 'period')" :section="workspace === 'review' ? 'review' : 'goals'" @section-change="workspace = $event === 'review' ? 'review' : 'goals'; reviewType = 'period'" ref="coaching" :key="'coaching-' + account" :blocked="view.state !== 'clean' || !!pendingAction || actionBusy" @ready="coachingReady = $event" />
      </div>
    </template>
    <el-dialog v-model="leaveOpen" title="还有内容或操作未获确认" :close-on-click-modal="false" :close-on-press-escape="false" :show-close="false" width="min(92vw, 480px)"><p>保存成功后再离开，或继续留在本页。放弃只清除本页待保存内容，已经发出的请求仍可能完成。</p><template #footer><el-button @click="answerLeave('stay')">继续编辑</el-button><el-button type="danger" plain :disabled="leavingBusy" @click="answerLeave('discard')">放弃并继续</el-button><el-button type="primary" :loading="leavingBusy" :disabled="gate !== 'ready' || view.state === 'conflict'" @click="answerLeave('save')">保存后继续</el-button></template></el-dialog>
  </main>
</template>

<style scoped>
.diary-workspaces[hidden] { display: none !important; }
.diary-workspace{max-width:1440px;margin:0 auto;padding:100px 28px 70px;color:var(--el-text-color-primary,#172c47)}
.diary-workspace :is(button,input,select,[contenteditable]){scroll-margin-top:90px}
.diary-heading,.save-toolbar,.pagination,.entry-actions,.editor-tabs{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.diary-heading{margin-bottom:28px}.diary-heading h1{font-size:30px;margin:0 0 8px}.diary-heading p{margin:0;color:var(--el-text-color-secondary,#65748b)}
.diary-columns{display:grid;grid-template-columns:280px minmax(0,1fr);gap:30px}.diary-browser{border-right:1px solid var(--el-border-color,#dce3ed);padding-right:22px}.diary-browser h2{font-size:17px;margin:25px 0 12px}.diary-browser h2:first-child{margin-top:0}.diary-browser h2 small{font-weight:400;color:var(--el-text-color-secondary)}
label{display:grid;gap:7px;font-size:14px}input,select{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--el-border-color,#cdd6e3);border-radius:6px;padding:9px 10px;background:var(--el-bg-color,#fff);color:inherit;font:inherit}input:focus,select:focus{outline:2px solid var(--el-color-primary,#164bce);outline-offset:2px}.diary-filters{display:grid;gap:12px}.checkbox{display:flex;align-items:center}.checkbox input{width:auto}.hint{font-size:12px;line-height:1.75;color:var(--el-text-color-secondary,#65748b)}
.calendar-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px}.calendar-grid button{border:0;border-radius:4px;background:var(--el-fill-color-light,#f0f4fa);color:inherit;min-height:38px;cursor:pointer}.calendar-grid small{display:block;font-size:9px;color:var(--el-color-primary)}.weekday{font-size:12px;text-align:center;padding:6px 0}.entry-list{padding:0;margin:12px 0;list-style:none}.entry-list li+li{margin-top:5px}.entry-list button{border:0;border-left:3px solid transparent;border-radius:4px;background:transparent;color:inherit;text-align:left;padding:12px 10px;width:100%;cursor:pointer}.entry-list button.selected{border-color:var(--el-color-primary);background:var(--el-fill-color-light)}.entry-list button:hover{background:var(--el-fill-color-light)}.entry-list strong{display:block;overflow-wrap:anywhere;font-size:14px}.entry-list span,.entry-list small{display:block;font-size:11px;line-height:1.8;color:var(--el-text-color-secondary)}.pagination{font-size:12px;gap:6px;margin:16px 0}.export{margin-top:25px;font-size:14px}summary{cursor:pointer}
.diary-editor{min-width:0}.save-toolbar{padding-bottom:16px;border-bottom:1px solid var(--el-border-color);margin-bottom:22px}.save-toolbar small{display:block;margin-top:5px;color:var(--el-text-color-secondary);font-size:12px}.save-message,.conflict{background:var(--el-color-warning-light-9,#fff5df);padding:14px;border-radius:6px;line-height:1.7}.title-field input{font-size:24px;padding:12px 0;border:0;border-bottom:1px solid var(--el-border-color);border-radius:0;background:transparent}.coverage{display:grid;grid-template-columns:1fr 1fr;gap:15px;margin:20px 0 10px}.editor-tabs{justify-content:flex-start;margin:22px 0 14px}.editor-tabs span{margin-left:auto;font-size:12px;color:var(--el-text-color-secondary)}.diary-editor :deep(.md-editor){height:58dvh;min-height:340px}.entry-actions{justify-content:flex-start;margin-top:24px}.history article{padding:16px 0;border-top:1px solid var(--el-border-color)}.history h3{font-size:15px}.history p{font-size:13px}.history pre,.conflict pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto}.diary-empty,.diary-gate{padding:60px 30px;background:var(--el-bg-color,#fff);border-radius:8px;line-height:1.9}.diary-gate a{display:inline-block;margin-right:16px}.browse-toggle{display:none}
@media(max-width:760px){.diary-workspace{padding:90px 16px 50px}.diary-heading h1{font-size:25px}.diary-columns{grid-template-columns:minmax(0,1fr);gap:20px}.diary-browser{display:none;border:0;padding:0}.diary-browser.expanded{display:block}.browse-toggle{display:block;margin:0 0 20px;background:var(--el-bg-color,#fff);border:1px solid var(--el-border-color);border-radius:6px;padding:10px 14px;color:inherit}.coverage{grid-template-columns:1fr}.save-toolbar>div:last-child{display:flex;gap:6px;flex-wrap:wrap}.save-toolbar .el-button+.el-button{margin-left:0}.diary-empty,.diary-gate{padding:28px 18px}.diary-editor :deep(.md-editor){min-height:360px}.title-field input{font-size:21px}}

.diary-workspace{--diary-surface:var(--brand-surface-solid,#fff);--diary-tint:var(--brand-canvas-soft,#eaf0f8);--diary-text:var(--brand-ink,#172c47);--diary-muted:var(--brand-ink-soft,#52647b);--diary-line:var(--brand-line,#dce3ed);--diary-accent:var(--brand-accent-strong,#c64331);--diary-accent-ink:#fafbfc;--diary-danger:#ac2929;color:var(--diary-text);--el-color-primary:var(--diary-accent);--el-color-primary-light-9:var(--brand-accent-soft);--el-text-color-secondary:var(--diary-muted)}
:global(html.dark .diary-workspace){--diary-accent-ink:#17212d;--diary-danger:#f5a3a3}
.diary-heading{align-items:center;margin-bottom:26px}.diary-heading h1{font-size:30px;margin:10px 0 6px;letter-spacing:-.02em}.private-label{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--diary-muted)}.private-label svg{width:13px;height:13px}.workspace-tools{display:flex;align-items:center;gap:16px}.draft-indicator{font-size:12px;color:var(--diary-muted)}
.workspace-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:7px;background:var(--diary-surface);border:1px solid var(--diary-line);border-radius:14px;margin-bottom:30px}.workspace-nav button{display:flex;align-items:center;gap:12px;border:0;background:transparent;padding:13px 18px;border-radius:9px;text-align:left;color:var(--diary-muted);font:inherit;cursor:pointer;min-width:0}.workspace-nav button>svg{width:21px;height:21px;flex:none}.workspace-nav strong{display:block;font-size:15px;font-weight:600;white-space:nowrap}.workspace-nav small{display:block;margin-top:2px;font-size:12px;font-weight:400}.workspace-nav button[aria-pressed=true]{color:var(--diary-accent);background:var(--brand-accent-soft,var(--diary-tint))}.workspace-nav button:hover{background:var(--diary-tint)}.workspace-nav button:focus-visible,.review-options button:focus-visible{outline:2px solid var(--diary-accent);outline-offset:3px}
.diary-columns{grid-template-columns:250px minmax(0,1fr);gap:28px}.diary-browser{padding-right:22px}.browser-heading{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px}.browser-heading h2{margin:0}.browser-heading span{font-size:12px;color:var(--diary-muted)}.browser-tools{border:1px solid var(--diary-line);border-radius:8px;padding:12px 14px;background:var(--diary-surface);font-size:13px}.browser-tools[open]>summary{margin-bottom:20px}.browser-tools summary{color:var(--diary-muted)}.diary-editor{background:var(--diary-surface);padding:24px 28px;border:1px solid var(--diary-line);border-radius:16px}.diary-empty{border:1px solid var(--diary-line);border-radius:16px}.diary-filters input,.diary-filters select,.coverage input{background:var(--diary-surface)}.entry-list button{padding:14px 12px;border-radius:7px}.entry-list strong{font-size:14px;line-height:1.6}.entry-list span,.entry-list small{font-size:12px}.hint{font-size:12px;color:var(--diary-muted)}.title-field input{font-size:24px;line-height:1.7}.save-toolbar{font-size:13px}.save-toolbar small{font-size:11px}.diary-editor :deep(.md-editor){border-radius:8px}.editor-tabs .el-button{font-size:13px}.review-options{display:flex;gap:10px;margin-bottom:26px}.review-options button{font:inherit;background:transparent;border:1px solid var(--diary-line);border-radius:10px;color:var(--diary-muted);text-align:left;padding:12px 18px;cursor:pointer;font-size:14px}.review-options button[aria-pressed=true]{color:var(--diary-accent);border-color:var(--diary-accent);background:var(--brand-accent-soft)}.review-options small{display:block;font-size:12px;margin-top:3px;color:var(--diary-muted)}
.diary-workspace :deep(.el-button--primary){color:var(--diary-accent-ink)!important;--el-button-text-color:var(--diary-accent-ink);--el-button-hover-text-color:var(--diary-accent-ink);--el-button-active-text-color:var(--diary-accent-ink);--el-button-disabled-text-color:var(--diary-accent-ink);--el-button-hover-bg-color:var(--diary-accent);--el-button-active-bg-color:var(--diary-accent)}.diary-workspace :deep(.el-button--danger.is-plain){color:var(--diary-danger);background:var(--diary-surface);border-color:var(--diary-danger);--el-button-hover-text-color:var(--diary-danger);--el-button-hover-bg-color:var(--diary-tint);--el-button-active-text-color:var(--diary-danger);--el-button-active-bg-color:var(--diary-tint)}.diary-workspace :deep(.el-button){max-width:100%}.diary-workspace :deep(button){transition:background-color .15s,color .15s}.diary-workspace :deep(input),.diary-workspace :deep(select),.diary-workspace :deep(textarea){color-scheme:light}.diary-workspace :deep(input::placeholder),.diary-workspace :deep(textarea::placeholder){color:var(--diary-muted)}
:global(html.dark .diary-workspace input),:global(html.dark .diary-workspace select),:global(html.dark .diary-workspace textarea){color-scheme:dark}
@media(max-width:1000px){.workspace-nav button{padding:12px;gap:9px}.diary-columns{grid-template-columns:220px minmax(0,1fr);gap:20px}.diary-editor{padding:22px}.workspace-nav small{font-size:11px}}
@media(max-width:760px){.diary-workspace{padding-top:92px}.diary-heading{gap:18px}.diary-heading h1{font-size:26px}.diary-heading p{font-size:13px}.workspace-tools{flex-direction:column;align-items:flex-end;gap:7px}.workspace-nav{gap:3px;padding:5px;margin-bottom:24px}.workspace-nav button{justify-content:center;padding:12px 3px;gap:0}.workspace-nav button>svg,.workspace-nav small{display:none}.workspace-nav strong{font-size:13px}.diary-columns{grid-template-columns:minmax(0,1fr)}.diary-editor{padding:20px 16px}.review-options{display:grid;grid-template-columns:1fr 1fr;gap:8px}.review-options button{padding:12px;font-size:13px}.review-options small{font-size:11px}.draft-indicator{max-width:110px;text-align:right}.save-toolbar>div:last-child{max-width:100%}}
@media(prefers-reduced-motion:reduce){.diary-workspace :deep(*){scroll-behavior:auto!important;transition:none!important}}
.workspace-nav { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.diary-columns.list-only { display: block; width: min(100%, 52rem); margin-inline: auto; }
.list-only .diary-browser { border: 0; padding: 0; }
.list-only .entry-list button { background: var(--diary-surface); border: 1px solid var(--diary-line); padding: 1rem; }
.list-only .entry-list button:hover { border-color: var(--diary-accent); background: var(--diary-tint); }
.list-only .entry-list strong { font-size: 1rem; }
@media (max-width: 380px) { .workspace-nav strong { font-size: 12px; } }

</style>

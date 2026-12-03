<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { MdPreview } from 'md-editor-v3'
import { diaryApi } from '@/utils/diary-api'
import { sanitizePrivateDiary } from '@/utils/diary-preview'
import type { DiaryEntry } from '@/utils/diary-save'

defineEmits<{ close: [] }>()
const rows = ref<DiaryEntry[]>([])
const bodies = ref<Record<string, string>>({})
const failures = ref<Record<string, string>>({})
const pending = new Set<string>()
const loading = ref(false)
const error = ref('')
const root = ref<HTMLElement>()
const contents = ref<HTMLDetailsElement>()
let disposed = false
let observer: IntersectionObserver | undefined

const chapters = computed(() => {
  const ordered = [...rows.value].sort((a, b) =>
    (a.coveredFrom ?? '9999').localeCompare(b.coveredFrom ?? '9999') ||
    (a.coveredTo ?? '').localeCompare(b.coveredTo ?? '') ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const grouped = new Map<string, DiaryEntry[]>()
  for (const row of ordered) {
    const label = row.coveredFrom
      ? row.coveredTo && row.coveredTo !== row.coveredFrom ? row.coveredFrom + ' 至 ' + row.coveredTo : row.coveredFrom
      : '未填写内容日期'
    const chapter = grouped.get(label) ?? []
    chapter.push(row)
    grouped.set(label, chapter)
  }
  return Array.from(grouped, ([label, entries]) => ({ label, entries, id: 'diary-chapter-' + entries[0].id }))
})

async function loadBody(id: string) {
  if (disposed || pending.has(id) || bodies.value[id] !== undefined) return
  pending.add(id)
  delete failures.value[id]
  try {
    const entry = await diaryApi.read(id)
    if (disposed) return
    if (entry.id !== id || entry.deletedAt) throw new Error('这篇日记已不可用')
    bodies.value[id] = entry.body
  } catch {
    if (!disposed) failures.value[id] = '无法读取这篇日记'
  } finally {
    pending.delete(id)
  }
}

async function openBook() {
  loading.value = true
  error.value = ''
  try {
    const records = new Map<string, DiaryEntry>()
    const pageSize = 50
    for (let page = 1; !disposed; page++) {
      const result = await diaryApi.search({ page, pageSize, deleted: false })
      for (const row of result.records) if (!row.deletedAt) records.set(row.id, row)
      if (!result.records.length || page * result.pageSize >= result.total) break
    }
    if (disposed) return
    rows.value = [...records.values()]
    await nextTick()
    if (disposed) return
    observer = new IntersectionObserver(items => {
      for (const item of items) {
        if (!item.isIntersecting) continue
        observer?.unobserve(item.target)
        const id = (item.target as HTMLElement).dataset.bookEntry
        if (id) void loadBody(id)
      }
    }, { rootMargin: '350px' })
    root.value?.querySelectorAll('[data-book-entry]').forEach(node => observer?.observe(node))
  } catch {
    if (!disposed) error.value = '日记目录加载失败'
  } finally {
    if (!disposed) loading.value = false
  }
}

async function jump(id: string) {
  if (contents.value && window.matchMedia('(max-width: 720px)').matches) contents.value.open = false
  await nextTick()
  const chapter = document.getElementById(id)
  chapter?.focus({ preventScroll: true })
  chapter?.scrollIntoView({ block: 'start' })
}

onMounted(() => {
  root.value?.focus()
  void openBook()
})
onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
})
</script>

<template>
  <section ref="root" class="book" aria-labelledby="diary-book-title" tabindex="-1">
    <header class="book-header">
      <button type="button" @click="$emit('close')">← 返回日记列表</button>
      <h2 id="diary-book-title">我的日记书</h2>
    </header>
    <p v-if="loading" role="status">正在整理日记目录…</p>
    <div v-else-if="error" role="alert">{{ error }} <el-button @click="openBook">重试</el-button></div>
    <p v-else-if="!rows.length">还没有可阅读的日记。</p>
    <div v-show="rows.length" class="book-layout">
      <details ref="contents" class="book-contents" open>
        <summary>目录 · {{ chapters.length }} 章</summary>
        <nav aria-label="日记章节">
          <ul><li v-for="chapter in chapters" :key="chapter.id">
            <a :href="'#' + chapter.id" @click.prevent="jump(chapter.id)">{{ chapter.label }}</a>
          </li></ul>
        </nav>
      </details>
      <div class="book-pages">
        <section v-for="chapter in chapters" :id="chapter.id" :key="chapter.id" class="book-chapter" tabindex="-1">
          <h3>{{ chapter.label }}</h3>
          <article v-for="entry in chapter.entries" :key="entry.id" :data-book-entry="entry.id">
            <h4>{{ entry.title || '无标题日记' }}</h4>
            <MdPreview v-if="bodies[entry.id]?.trim()" :editor-id="'diary-book-' + entry.id" :model-value="bodies[entry.id]" :sanitize="sanitizePrivateDiary" no-mermaid no-katex no-highlight />
            <p v-else-if="bodies[entry.id] !== undefined">这篇日记还没有正文。</p>
            <div v-else-if="failures[entry.id]" role="alert">{{ failures[entry.id] }} <el-button @click="loadBody(entry.id)">重试</el-button></div>
            <p v-else class="book-placeholder">正在读取正文…</p>
          </article>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.book { max-width: 74rem; margin: 2rem auto; color: var(--el-text-color-primary); }
.book-header { margin-bottom: 1.5rem; }
.book-header button { border: 0; background: transparent; color: var(--el-color-primary); cursor: pointer; padding: .65rem 0; font: inherit; }
.book-header h2 { margin: .55rem 0 0; font-size: clamp(1.8rem, 5vw, 3rem); font-family: "Noto Serif SC", "Songti SC", SimSun, serif; }
.book-layout { display: grid; grid-template-columns: minmax(11rem, 15rem) minmax(0, 1fr); gap: clamp(1rem, 4vw, 3rem); align-items: start; }
.book-contents { position: sticky; top: 5.5rem; max-height: 70vh; overflow: auto; border-block: 1px solid var(--el-border-color); padding: 1rem 0; }
.book-contents summary { cursor: pointer; font-weight: 600; }
.book-contents ul { list-style: none; margin: .5rem 0 0; padding: 0; }
.book-contents a { display: block; padding: .6rem 0; color: var(--el-color-primary); line-height: 1.5; }
.book-pages { background: var(--el-bg-color); border: 1px solid var(--el-border-color-light); border-radius: .8rem; padding: clamp(1rem, 5vw, 3.5rem); }
.book-chapter { scroll-margin-top: 8rem; overflow-wrap: anywhere; }
.book-chapter + .book-chapter { margin-top: 3rem; padding-top: 2rem; border-top: 1px solid var(--el-border-color-light); }
.book-chapter h3 { margin: 0 0 1.5rem; font-size: clamp(1.25rem, 3vw, 1.75rem); font-family: "Noto Serif SC", "Songti SC", SimSun, serif; }
.book-chapter h4 { margin: 0 0 .8rem; font-size: 1.13rem; }
.book-chapter article + article { margin-top: 2rem; }
.book-placeholder { min-height: 7rem; color: var(--el-text-color-secondary); }
.book-pages :deep(.md-editor-preview) { line-height: 1.95; font-size: 1.05rem; }
@media (max-width: 720px) {
  .book-layout { display: block; }
  .book-contents { position: static; max-height: 15rem; margin-bottom: 1rem; }
}
</style>

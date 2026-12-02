<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { MdPreview } from 'md-editor-v3'
import 'md-editor-v3/lib/style.css'
import { sanitizePrivateDiary } from '@/utils/diary-preview'
import type { DiaryEntry } from '@/utils/diary-save'

const props = defineProps<{
  entryId: string
  entry?: DiaryEntry
  error?: string
  canEdit?: boolean
}>()
defineEmits<{ back: []; retry: []; edit: [] }>()

const entry = computed(() => props.entry?.id === props.entryId ? props.entry : undefined)
const backButton = ref<HTMLButtonElement>()
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
function formatDate(value: string) {
  const time = new Date(value)
  return Number.isFinite(time.getTime()) ? date.format(time) : ''
}
function focusReading() { backButton.value?.focus({ preventScroll: true }) }
onMounted(focusReading)
watch(() => props.entryId, focusReading, { flush: 'post' })
</script>

<template>
  <section class="diary-reading" aria-label="日记阅读" :aria-busy="!entry && !error">
    <nav class="diary-reading-nav" aria-label="阅读操作">
      <button ref="backButton" type="button" @click="$emit('back')">← 返回日记列表</button>
      <button v-if="entry && canEdit" type="button" @click="$emit('edit')">{{ entry.deletedAt ? '管理已删除日记' : '编辑日记' }}</button>
    </nav>
    <article v-if="entry" class="diary-paper">
      <header>
        <time v-if="formatDate(entry.createdAt)" :datetime="entry.createdAt">写于 {{ formatDate(entry.createdAt) }}</time>
        <h1>{{ entry.title || '无标题日记' }}</h1>
        <p v-if="entry.coveredFrom">内容日期 {{ entry.coveredFrom }}<template v-if="entry.coveredTo && entry.coveredTo !== entry.coveredFrom"> 至 {{ entry.coveredTo }}</template></p>
      </header>
      <MdPreview v-if="entry.body.trim()" :key="entryId" :model-value="entry.body" editor-id="private-diary-reading" :sanitize="sanitizePrivateDiary" no-mermaid no-katex no-highlight />
      <p v-else class="diary-reading-state">这篇日记还没有正文。</p>
    </article>
    <div v-else class="diary-reading-state">
      <p :role="error ? 'alert' : 'status'">{{ error || '正在读取日记…' }}</p>
      <el-button v-if="error" @click="$emit('retry')">重新读取</el-button>
    </div>
  </section>
</template>

<style scoped>
.diary-reading { max-width: 52rem; margin-inline: auto; }
.diary-reading-nav { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .75rem; margin-bottom: 1rem; }
.diary-reading-nav button { padding: .65rem .9rem; border: 1px solid var(--el-border-color); border-radius: .5rem; background: var(--el-bg-color); color: var(--el-text-color-primary); font: inherit; cursor: pointer; }
.diary-reading-nav button:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.diary-paper { background: var(--el-bg-color); border: 1px solid var(--el-border-color-light); border-radius: 1rem; padding: clamp(1.25rem, 5vw, 3.5rem); overflow-wrap: anywhere; }
.diary-paper header { border-bottom: 1px solid var(--el-border-color-light); padding-bottom: 1.4rem; margin-bottom: 1.5rem; }
.diary-paper time, .diary-paper header p { color: var(--el-text-color-secondary); font-size: .875rem; }
.diary-paper h1 { margin: .6rem 0 0; font-family: "Noto Serif SC", "Songti SC", SimSun, serif; font-size: clamp(1.8rem, 5vw, 3rem); line-height: 1.28; }
.diary-paper :deep(.md-editor) { background: transparent; }
.diary-paper :deep(.md-editor-preview-wrapper) { padding: 0; }
.diary-paper :deep(.md-editor-preview) { color: var(--el-text-color-primary); font-size: clamp(1rem, 2.5vw, 1.125rem); line-height: 1.9; overflow-wrap: anywhere; }
.diary-paper :deep(pre) { max-width: 100%; overflow: auto; }
.diary-reading-state { padding: 1rem 0; color: var(--el-text-color-secondary); }
</style>

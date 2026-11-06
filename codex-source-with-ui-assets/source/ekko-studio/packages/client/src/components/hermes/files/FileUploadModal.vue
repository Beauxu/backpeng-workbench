<script setup lang="ts">
import { computed, ref } from 'vue'
import { NModal, NButton, NUpload, NSpace, useMessage } from 'naive-ui'
import type { UploadFileInfo } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { useFilesStore } from '@/stores/hermes/files'
import type { UploadProgressState } from '@/api/studio/files'

const { t } = useI18n()
const message = useMessage()
const filesStore = useFilesStore()

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const uploading = ref(false)
const fileList = ref<File[]>([])
const progress = ref<UploadProgressState | null>(null)

const progressPercent = computed(() => {
  if (!progress.value || progress.value.totalBytes <= 0) return 0
  return Math.min(100, Math.round((progress.value.sentBytes / progress.value.totalBytes) * 100))
})

function handleFileChange(data: { file: UploadFileInfo; fileList: UploadFileInfo[] }) {
  fileList.value = data.fileList
    .map((f: UploadFileInfo) => f.file)
    .filter((f): f is File => f != null)
  progress.value = null
}

/* Naive's <n-upload> only wires drag events on a real NUploadDragger /
 * NUploadTrigger, not on a plain div — so handle the drop ourselves.

   Also note: files picked through the file input keep a File handle, while
   dropped files have no `webOriginalFile` name override, so they are stored
   under their real name. */
function openPicker() {
  document.querySelector<HTMLInputElement>('input.n-upload-file-input')?.click()
}

const dragDepth = ref(0)
const isDragging = computed(() => dragDepth.value > 0)

function handleDragEnter(event: DragEvent) {
  event.preventDefault()
  dragDepth.value += 1
}

function handleDragOver(event: DragEvent) {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function handleDragLeave(event: DragEvent) {
  event.preventDefault()
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

function handleDrop(event: DragEvent) {
  event.preventDefault()
  dragDepth.value = 0
  const files = event.dataTransfer?.files
  if (!files || files.length === 0) return
  fileList.value = [...fileList.value, ...Array.from(files)]
  progress.value = null
}

async function handleUpload() {
  if (fileList.value.length === 0) return
  uploading.value = true
  progress.value = {
    sentBytes: 0,
    totalBytes: fileList.value.reduce((sum, file) => sum + file.size, 0),
    currentFileIndex: 0,
    fileCount: fileList.value.length,
  }
  try {
    await filesStore.uploadFiles(fileList.value, state => {
      progress.value = state
    })
    message.success(t('files.uploadSuccess', { count: fileList.value.length }))
    fileList.value = []
    emit('update:show', false)
  } catch (err: any) {
    message.error(err.message || t('files.uploadFailed'))
  } finally {
    uploading.value = false
  }
}

function handleClose() {
  fileList.value = []
  progress.value = null
  emit('update:show', false)
}
</script>

<template>
  <NModal :show="props.show" preset="dialog" :title="t('files.upload')" @update:show="handleClose" style="width: 500px;">
    <NUpload
      multiple
      :default-upload="false"
      @change="handleFileChange"
    >
      <div
        class="upload-dragger"
        :class="{ dragging: isDragging }"
        @click="openPicker"
        @dragenter="handleDragEnter"
        @dragover="handleDragOver"
        @dragleave="handleDragLeave"
        @drop="handleDrop"
      >
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m0 0 4 4m-4-4L8 8"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>
        <p>{{ t('files.dragDropHint') }}</p>
        <span v-if="fileList.length > 0" class="upload-selected-hint">{{ t('files.selectedCount', { count: fileList.length }) }}</span>
      </div>
    </NUpload>
    <div v-if="uploading && progress" class="upload-progress" aria-live="polite">
      <div class="upload-progress-bar" :style="{ width: `${progressPercent}%` }" />
      <span class="upload-progress-text">{{ progressPercent }}%</span>
      <span class="upload-progress-files">{{ Math.min(progress.currentFileIndex + 1, progress.fileCount) }} / {{ progress.fileCount }}</span>
    </div>
    <template #action>
      <NSpace>
        <NButton @click="handleClose">{{ t('common.cancel') }}</NButton>
        <NButton type="primary" :loading="uploading" :disabled="fileList.length === 0" @click="handleUpload">
          {{ t('files.upload') }} ({{ fileList.length }})
        </NButton>
      </NSpace>
    </template>
  </NModal>
</template>

<style scoped>
.upload-progress {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 24px;
  margin-top: 12px;
  padding: 6px 10px;
  border-radius: var(--radius-component, 8px);
  background: rgba(120, 120, 120, 0.12);
  font-size: 12px;
  overflow: hidden;
}
.upload-progress-bar {
  position: absolute;
  inset: 0 auto 0 0;
  background: rgba(46, 155, 255, 0.25);
  transition: width 120ms linear;
}
.upload-progress-text,
.upload-progress-files {
  position: relative;
  z-index: 1;
}
.upload-progress-text {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.upload-dragger {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: calc(40px * var(--spacing-scale, 1)) calc(20px * var(--spacing-scale, 1));
  text-align: center;
  cursor: pointer;
  border-radius: 10px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}

.upload-dragger.dragging,
.upload-dragger.dragging p {
  background-color: rgba(46, 155, 255, 0.12);
  box-shadow: inset 0 0 0 2px rgba(46, 155, 255, 0.5);
}

.upload-dragger p {
  margin-top: 12px;
  opacity: 0.6;
  font-size: calc(var(--font-size-base, 14px) * 14 / 14);
}

.upload-selected-hint {
  margin-top: 6px;
  font-size: calc(var(--font-size-base, 14px) * 12 / 14);
  color: var(--text-muted, currentColor);
  opacity: 0.75;
}
</style>

<script setup lang="ts">
import { computed, ref, watch, h } from 'vue'
import { NTree, useMessage } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { useFilesStore } from '@/stores/hermes/files'
import { gitStatusBadge, gitStatusClass } from '@/utils/hermes/workspace-git-status'
import type { FileEntry, GitFileStatus } from '@/api/studio/files'
import type { TreeOption } from 'naive-ui'

const { t } = useI18n()
const message = useMessage()
const filesStore = useFilesStore()
const props = defineProps<{
  profile?: string | null
  workspaceKey?: string | null
}>()
const emit = defineEmits<{
  (event: 'contextmenu-entry', mouseEvent: MouseEvent, entry: FileEntry): void
  (event: 'open-entry', entry: FileEntry): void
}>()

const effectiveProfile = computed(() => props.profile === undefined ? filesStore.currentProfile : props.profile)
const workspaceMode = computed(() => Boolean(filesStore.currentWorkspaceSessionId || filesStore.currentWorkspaceRoomId))
const rootLabel = computed(() => {
  const workspace = String(props.workspaceKey || '').replace(/[\\/]+$/, '')
  return workspace ? workspace.split(/[\\/]/).pop() || workspace : t('files.breadcrumbRoot')
})

interface GitTreeOption extends TreeOption {
  entry: FileEntry
  gitStatus?: GitFileStatus
  gitStatusCount?: number
}

const treeData = ref<GitTreeOption[]>([])
const selectedKeys = ref<string[]>([])
const treeInstanceKey = ref(0)
const rootDragOver = ref(false)
const draggedEntry = ref<FileEntry | null>(null)
const rootGitStatus = ref<GitFileStatus>()
const rootGitStatusCount = ref(0)
let rootLoadSeq = 0

async function loadChildren(path: string): Promise<GitTreeOption[]> {
  try {
    const result = filesStore.currentWorkspaceSessionId || filesStore.currentWorkspaceRoomId
      ? await filesStore.listEntries(path)
      : await filesStore.fetchDirectory(path, { profile: effectiveProfile.value })
    if (!path) {
      rootGitStatus.value = result.gitStatus
      rootGitStatusCount.value = result.gitStatusCount || 0
    }
    return result.entries
      .filter(entry => workspaceMode.value || entry.isDir)
      .sort((a, b) => a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1)
      .map(e => ({
        key: e.path,
        label: e.name,
        isLeaf: !e.isDir,
        entry: e,
        gitStatus: e.gitStatus,
        gitStatusCount: e.gitStatusCount,
      }))
  } catch {
    if (!path) {
      rootGitStatus.value = undefined
      rootGitStatusCount.value = 0
    }
    return []
  }
}

async function handleLoad(node: TreeOption): Promise<void> {
  const seq = rootLoadSeq
  const children = await loadChildren(node.key as string)
  if (seq === rootLoadSeq) node.children = children
}

function findOption(options: GitTreeOption[], key: string): GitTreeOption | undefined {
  for (const option of options) {
    if (String(option.key) === key) return option
    const child = findOption((option.children || []) as GitTreeOption[], key)
    if (child) return child
  }
  return undefined
}

async function handleSelect(keys: string[]) {
  if (!keys.length) return
  selectedKeys.value = keys
  const option = findOption(treeData.value, keys[0])
  if (!option) return
  if (option.entry.isDir) {
    if (workspaceMode.value) filesStore.selectDirectory(option.entry.path)
    else await filesStore.navigateTo(option.entry.path, { profile: effectiveProfile.value })
  }
}

function handleRootClick() {
  selectedKeys.value = []
  if (workspaceMode.value) filesStore.selectDirectory('')
  else void filesStore.navigateTo('', { profile: effectiveProfile.value })
}

/* The root header is also a valid drop target (move back to the top level). */
function handleRootDragEnter(event: DragEvent) {
  event.preventDefault()
  rootDragOver.value = true
}
function handleRootDragOver(event: DragEvent) {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  rootDragOver.value = true
}
function handleRootDragLeave(event: DragEvent) {
  event.preventDefault()
  rootDragOver.value = false
}

async function handleRootDrop(event: DragEvent) {
  event.preventDefault()
  rootDragOver.value = false
  const source = draggedEntry.value
  draggedEntry.value = null
  if (!source) return
  if (!parentOf(source.path)) return
  await moveInto(source, null)
}

function renderLabel({ option }: { option: TreeOption }) {
  const gitOption = option as GitTreeOption
  const label = String(option.label || '')
  return h('span', {
    class: ['tree-node-label', gitStatusClass(gitOption.gitStatus)],
    title: label,
  }, label)
}

function renderSuffix({ option }: { option: TreeOption }) {
  const gitOption = option as GitTreeOption
  const badge = gitStatusBadge(gitOption.gitStatus)
  if (!badge) return null
  const count = gitOption.gitStatusCount || 0
  return h('span', {
    class: ['git-status-badge', gitStatusClass(gitOption.gitStatus)],
    title: count > 1 ? `${badge} · ${count}` : badge,
  }, badge)
}

function renderPrefix({ option }: { option: TreeOption }) {
  const entry = (option as GitTreeOption).entry
  return entry.isDir
    ? h('svg', { class: 'tree-node-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
        h('path', { d: 'M1.5 3.5h5l1.5 2h6.5v7.5h-13z' }),
      ])
    : h('svg', { class: 'tree-node-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
        h('path', { d: 'M3 1.5h6l4 4v9H3z' }),
        h('path', { d: 'M9 1.5v4h4' }),
      ])
}

/**
 * Drag-and-drop uses plain HTML5 events on each node instead of Naive's tree
 * DnD: Naive only accepts "inside" drops on nodes it considers expandable and
 * ignores collapsed lazy folders, which made every subfolder a dead target.
 */
const DRAG_MIME = 'application/x-ekko-tree-path'

function canDropInto(source: FileEntry | null, target: FileEntry | null | undefined): boolean {
  if (!source || !target || !target.isDir) return false
  const src = String(source.path).replace(/\/+$/, '')
  const dest = String(target.path).replace(/\/+$/, '')
  if (!src || !dest || src === dest) return false
  if (source.isDir && (dest === src || dest.startsWith(`${src}/`))) return false
  const srcParent = src.includes('/') ? src.slice(0, src.lastIndexOf('/')) : ''
  return srcParent !== dest
}

/**
 * Capture-phase dragstart: the row element carries `data-path`, so the entry
 * is resolved before Naive's own (now inert) handler can interfere.
 */
function handleDragStartCapture(event: DragEvent) {
  const target = event.target as HTMLElement | null
  const row = target?.closest?.('[data-path]') as HTMLElement | null
  const path = row?.getAttribute('data-path') || ''
  const option = path ? findOption(treeData.value, path) : undefined
  if (!option) return
  event.stopPropagation()
  draggedEntry.value = option.entry
  clearDropTargets()
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(DRAG_MIME, option.entry.path)
    event.dataTransfer.setData('text/plain', option.entry.path)
  }
}

function handleDragEndCapture() {
  draggedEntry.value = null
  clearDropTargets()
}

function setDropTarget(event: DragEvent, on: boolean) {
  const el = event.currentTarget as HTMLElement | null
  if (el) el.classList.toggle('tree-drop-target', on)
}

function clearDropTargets() {
  document.querySelectorAll('.tree-drop-target').forEach(el => el.classList.remove('tree-drop-target'))
}

/** Reload one already-loaded folder so moved entries disappear/appear at once. */
async function refreshFolder(path: string) {
  const normalized = String(path || '').replace(/\/+$/, '')
  if (!normalized) {
    treeData.value = await loadChildren('')
    return
  }
  const option = findOption(treeData.value, normalized)
  if (!option || !option.children) return
  option.children = await loadChildren(normalized)
}

function parentOf(path: string): string {
  const clean = String(path || '').replace(/\/+$/, '')
  return clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : ''
}

async function moveInto(source: FileEntry, target: FileEntry | null) {
  const destPath = target ? target.path : ''
  const destLabel = target ? target.name : rootLabel.value
  try {
    const moved = await filesStore.moveEntry(source, destPath)
    if (!moved) {
      message.warning(t('files.moveConflict'))
      return
    }
    message.success(t('files.moved', { folder: destLabel }))
    await refreshFolder(parentOf(source.path))
    if (destPath) await refreshFolder(destPath)
  } catch (err: any) {
    message.error(err?.message || t('files.moveFailed'))
  }
}

function nodeProps({ option }: { option: TreeOption }) {
  const gitOption = option as GitTreeOption
  const entry = gitOption.entry
  return {
    class: gitStatusClass(gitOption.gitStatus),
    // Naive overwrites `draggable`/`onDragstart` on the row in block-line mode,
    // so the drag origin is tracked from a capture listener on the tree root
    // using this attribute instead.
    'data-path': entry.path,
    onClick: () => {
      if (entry.isDir) return
      selectedKeys.value = [String(gitOption.key)]
      emit('open-entry', entry)
    },
    onContextmenu: (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      emit('contextmenu-entry', event, entry)
    },
    onDragend: (event: DragEvent) => {
      event.stopPropagation()
      draggedEntry.value = null
      clearDropTargets()
    },
    onDragenter: (event: DragEvent) => {
      event.stopPropagation()
      if (!canDropInto(draggedEntry.value, entry)) return
      event.preventDefault()
      setDropTarget(event, true)
    },
    onDragover: (event: DragEvent) => {
      event.stopPropagation()
      if (!canDropInto(draggedEntry.value, entry)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      setDropTarget(event, true)
    },
    onDragleave: (event: DragEvent) => {
      setDropTarget(event, false)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
      setDropTarget(event, false)
      const source = draggedEntry.value
      draggedEntry.value = null
      if (!canDropInto(source, entry)) return
      void moveInto(source as FileEntry, entry)
    },
  }
}

const treeThemeOverrides = {
  fontSize: 'calc(var(--font-size-base, 14px) * 13 / 14)',
  nodeHeight: '24px',
  nodeWrapperPadding: '0',
  nodeBorderRadius: '0',
  nodeColorHover: 'rgba(var(--accent-primary-rgb), 0.06)',
  nodeColorPressed: 'rgba(var(--accent-primary-rgb), 0.1)',
  nodeColorActive: 'rgba(var(--accent-primary-rgb), 0.1)',
}

watch([effectiveProfile, () => filesStore.currentWorkspaceSessionId, () => filesStore.currentWorkspaceRoomId, () => props.workspaceKey], async () => {
  const seq = ++rootLoadSeq
  selectedKeys.value = []
  treeInstanceKey.value += 1
  const nextTreeData = await loadChildren('')
  if (seq === rootLoadSeq) treeData.value = nextTreeData
}, { immediate: true })

watch(() => filesStore.entries, async () => {
  if (!workspaceMode.value) return
  const seq = ++rootLoadSeq
  treeInstanceKey.value += 1
  const nextTreeData = await loadChildren('')
  if (seq === rootLoadSeq) treeData.value = nextTreeData
})
</script>

<template>
  <div
    class="file-tree"
    @dragstart.capture="handleDragStartCapture"
    @dragend.capture="handleDragEndCapture"
  >
    <div
      class="tree-header"
      :class="[gitStatusClass(rootGitStatus), { 'root-drop-over': rootDragOver }]"
      :title="workspaceKey || rootLabel"
      @click="handleRootClick"
      @dragenter="handleRootDragEnter"
      @dragover="handleRootDragOver"
      @dragleave="handleRootDragLeave"
      @drop="handleRootDrop"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round">
        <path d="M1.5 3.5h5l1.5 2h6.5v7.5h-13z" />
      </svg>
      <span class="tree-root-label">{{ rootLabel }}</span>
      <span
        v-if="rootGitStatus"
        class="git-status-badge root-status-badge"
        :class="gitStatusClass(rootGitStatus)"
        :title="rootGitStatusCount > 1 ? `${gitStatusBadge(rootGitStatus)} · ${rootGitStatusCount}` : gitStatusBadge(rootGitStatus)"
      >{{ gitStatusBadge(rootGitStatus) }}</span>
    </div>
    <NTree
      :key="treeInstanceKey"
      :data="treeData"
      :selected-keys="selectedKeys"
      :on-load="handleLoad"
      :render-label="renderLabel"
      :render-prefix="renderPrefix"
      :render-suffix="renderSuffix"
      :node-props="nodeProps"
      :theme-overrides="treeThemeOverrides"
      :indent="6"
      :draggable="true"
      expand-on-click
      block-line
      @update:selected-keys="handleSelect"
    />
  </div>
</template>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.file-tree {
  padding: 0 calc(4px * var(--spacing-scale, 1)) calc(8px * var(--spacing-scale, 1));
}

.tree-header {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--spacing-scale, 1));
  min-height: 24px;
  padding: 0 calc(6px * var(--spacing-scale, 1));
  cursor: pointer;
  border-radius: 0;
  font-size: calc(var(--font-size-base, 14px) * 13 / 14);
  font-weight: 600;
  color: $text-primary;

  &:hover {
    background-color: rgba(var(--accent-primary-rgb), 0.06);
  }

  &.root-drop-over {
    background-color: rgba(var(--accent-primary-rgb), 0.14);
    box-shadow: inset 0 0 0 1px rgba(var(--accent-primary-rgb), 0.5);
  }
}

.tree-root-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.tree-drop-target) {
  background-color: rgba(var(--accent-primary-rgb), 0.16);
  box-shadow: inset 0 0 0 1px rgba(var(--accent-primary-rgb), 0.55);
  border-radius: 4px;
}

:deep(.tree-node-label) {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
}

:deep(.n-tree-node-content__prefix) {
  margin-inline-end: 6px;
}

:deep(.n-tree-node-content__text) {
  min-width: 0;
}

:deep(.n-tree-node-content__suffix) {
  margin-inline-start: auto;
}

:deep(.tree-node-icon) {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: $text-muted;
  stroke-width: 1.15;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.git-status-modified,
:deep(.git-status-modified) {
  color: var(--git-decoration-modified);
}

.git-status-added,
:deep(.git-status-added) {
  color: var(--git-decoration-added);
}

.git-status-untracked,
:deep(.git-status-untracked) {
  color: var(--git-decoration-untracked);
}

.git-status-deleted,
:deep(.git-status-deleted) {
  color: var(--git-decoration-deleted);
}

.git-status-conflicted,
:deep(.git-status-conflicted) {
  color: var(--git-decoration-conflicting);
}

.git-status-renamed,
:deep(.git-status-renamed) {
  color: var(--git-decoration-renamed);
}

.git-status-badge,
:deep(.git-status-badge) {
  flex: 0 0 auto;
  min-width: 14px;
  margin-inline-start: 8px;
  font-family: var(--font-code, $font-code);
  font-size: calc(var(--font-size-base, 14px) * 12 / 14);
  font-weight: 600;
  text-align: center;
}

.root-status-badge {
  margin-inline-start: auto;
}
</style>

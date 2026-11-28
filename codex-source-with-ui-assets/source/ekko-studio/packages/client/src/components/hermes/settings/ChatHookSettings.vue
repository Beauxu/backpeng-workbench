<script setup lang="ts">
import { computed, h, onMounted, reactive, ref } from 'vue'
import {
  NButton,
  NDataTable,
  NForm,
  NFormItem,
  NInput,
  NInputNumber,
  NModal,
  NPopconfirm,
  NSelect,
  NSpace,
  NSwitch,
  NTag,
  NText,
  useMessage,
  type DataTableColumns,
} from 'naive-ui'
import { fetchSessions, type SessionSummary } from '@/api/studio/sessions'
import {
  createChatHookEndpoint,
  deleteChatHookEndpoint,
  fetchChatHookEndpoints,
  fetchChatHookEvents,
  rotateChatHookToken,
  updateChatHookEndpoint,
  type ChatHookEndpoint,
  type ChatHookEvent,
  type ChatHookSecret,
} from '@/api/studio/chat-hooks'

// 入口（inbound webhook）与上方出口（outbound webhook）是同一套配置页的两半：
// 出口把会话事件推出去，入口把外部事件灌进指定会话。
const message = useMessage()

const endpoints = ref<ChatHookEndpoint[]>([])
const events = ref<ChatHookEvent[]>([])
const sessions = ref<SessionSummary[]>([])
const loading = ref(false)
const saving = ref(false)
const showModal = ref(false)
const editingId = ref<string | null>(null)
const secret = ref<ChatHookSecret | null>(null)
const eventsHookId = ref<string | null>(null)

const form = reactive({
  name: '',
  session_id: '',
  default_kind: 'external.event',
  rate_limit_per_min: 30,
  prompt_template: '',
  enabled: true,
})

const sessionOptions = computed(() => sessions.value.map(session => ({
  label: session.title || session.id.slice(0, 12),
  value: session.id,
})))

function formatTime(value: number): string {
  if (!value) return '—'
  return new Date(value).toLocaleString()
}

function statusType(status: string) {
  if (status === 'completed') return 'success' as const
  if (status === 'failed') return 'error' as const
  if (status === 'requires_action') return 'warning' as const
  if (status === 'accepted') return 'info' as const
  return 'default' as const
}

const statusLabel: Record<string, string> = {
  accepted: '已接收',
  completed: '已完成',
  failed: '失败',
  requires_action: '待处理',
  duplicate: '重复',
}

const columns = computed<DataTableColumns<ChatHookEndpoint>>(() => [
  { title: '名称', key: 'name', minWidth: 140 },
  {
    title: '目标会话',
    key: 'session_id',
    minWidth: 200,
    ellipsis: { tooltip: true },
    render: row => h(NText, { depth: 2 }, {
      default: () => sessions.value.find(item => item.id === row.session_id)?.title || row.session_id,
    }),
  },
  { title: '默认类型', key: 'default_kind', minWidth: 130 },
  {
    title: '限流',
    key: 'rate_limit_per_min',
    width: 100,
    render: row => `${row.rate_limit_per_min}/分`,
  },
  {
    title: '令牌',
    key: 'token_prefix',
    width: 150,
    render: row => h(NText, { depth: 3 }, { default: () => `${row.token_prefix}…` }),
  },
  {
    title: '启用',
    key: 'enabled',
    width: 80,
    render: row => h(NTag, { size: 'small', bordered: false, type: row.enabled ? 'success' : 'default' }, {
      default: () => (row.enabled ? '启用' : '停用'),
    }),
  },
  {
    title: '最近投递',
    key: 'last_used_at',
    width: 170,
    render: row => formatTime(row.last_used_at),
  },
  {
    title: '操作',
    key: 'actions',
    width: 220,
    render: row => h(NSpace, { size: 8 }, {
      default: () => [
        h(NButton, { size: 'tiny', onClick: () => openEdit(row) }, { default: () => '编辑' }),
        h(NButton, { size: 'tiny', onClick: () => rotate(row) }, { default: () => '换令牌' }),
        h(NPopconfirm, { onPositiveClick: () => remove(row) }, {
          trigger: () => h(NButton, { size: 'tiny', type: 'error', ghost: true }, { default: () => '删除' }),
          default: () => `删除入口「${row.name}」？令牌会立刻失效。`,
        }),
      ],
    }),
  },
])

const eventColumns = computed<DataTableColumns<ChatHookEvent>>(() => [
  { title: '时间', key: 'created_at', width: 170, render: row => formatTime(row.created_at) },
  { title: '类型', key: 'kind', width: 140 },
  { title: '来源', key: 'source', width: 120 },
  {
    title: '状态',
    key: 'status',
    width: 100,
    render: row => h(NTag, { size: 'small', bordered: false, type: statusType(row.status) }, {
      default: () => statusLabel[row.status] || row.status,
    }),
  },
  {
    title: 'run',
    key: 'run_id',
    width: 140,
    ellipsis: { tooltip: true },
    render: row => h(NText, { depth: 3 }, { default: () => row.run_id || '—' }),
  },
  {
    title: '说明',
    key: 'error',
    minWidth: 180,
    ellipsis: { tooltip: true },
    render: row => h(NText, { depth: row.error ? 1 : 3 }, { default: () => row.error || '—' }),
  },
])

async function load() {
  loading.value = true
  try {
    const [list, recent] = await Promise.all([
      fetchChatHookEndpoints(),
      fetchChatHookEvents(eventsHookId.value || undefined, 30),
    ])
    endpoints.value = list
    events.value = recent
  } catch (error: any) {
    message.error(error?.message || '读取入口配置失败')
  } finally {
    loading.value = false
  }
}

async function loadSessions() {
  try {
    sessions.value = await fetchSessions(undefined, 100)
  } catch {
    sessions.value = []
  }
}

function resetForm() {
  form.name = ''
  form.session_id = ''
  form.default_kind = 'external.event'
  form.rate_limit_per_min = 30
  form.prompt_template = ''
  form.enabled = true
}

function openCreate() {
  editingId.value = null
  resetForm()
  showModal.value = true
  if (!sessions.value.length) void loadSessions()
}

function openEdit(endpoint: ChatHookEndpoint) {
  editingId.value = endpoint.id
  form.name = endpoint.name
  form.session_id = endpoint.session_id
  form.default_kind = endpoint.default_kind
  form.rate_limit_per_min = endpoint.rate_limit_per_min
  form.prompt_template = endpoint.prompt_template
  form.enabled = endpoint.enabled
  showModal.value = true
  if (!sessions.value.length) void loadSessions()
}

async function submit() {
  if (!form.session_id) {
    message.warning('先选一个目标会话')
    return
  }
  saving.value = true
  try {
    const input = {
      name: form.name.trim() || '未命名入口',
      session_id: form.session_id,
      default_kind: form.default_kind.trim() || 'external.event',
      rate_limit_per_min: form.rate_limit_per_min,
      prompt_template: form.prompt_template,
      enabled: form.enabled,
    }
    if (editingId.value) {
      await updateChatHookEndpoint(editingId.value, input)
      message.success('已保存')
    } else {
      secret.value = await createChatHookEndpoint(input)
      message.success('入口已创建，令牌只显示这一次')
    }
    showModal.value = false
    await load()
  } catch (error: any) {
    message.error(error?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function rotate(endpoint: ChatHookEndpoint) {
  try {
    secret.value = await rotateChatHookToken(endpoint.id)
    message.success('令牌已更换，旧令牌立即失效')
    await load()
  } catch (error: any) {
    message.error(error?.message || '更换令牌失败')
  }
}

async function remove(endpoint: ChatHookEndpoint) {
  try {
    await deleteChatHookEndpoint(endpoint.id)
    message.success('已删除')
    await load()
  } catch (error: any) {
    message.error(error?.message || '删除失败')
  }
}

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value)
    message.success(`${label}已复制`)
  } catch {
    message.error('复制失败，请手动选中')
  }
}

function curlExample(): string {
  if (!secret.value) return ''
  return secret.value.example
    || `curl -X POST '${secret.value.url}' -H 'Content-Type: application/json' -d '{"kind":"external.event","source":"demo","event_id":"<唯一ID>","text":"<事件内容>"}'`
}

onMounted(async () => {
  await Promise.all([load(), loadSessions()])
})
</script>

<template>
  <section class="chat-hook-settings">
    <div class="toolbar">
      <div>
        <h3 class="section-title">入口 · 外部事件 → 会话</h3>
        <p class="section-desc">
          给一个会话配一条带令牌的地址，外部系统 POST 过来就在该会话里跑一轮。
          带 <code>event_id</code> 的重复投递只会跑一次；超过限流直接 429。
        </p>
      </div>
      <NSpace>
        <NButton :loading="loading" @click="load">刷新</NButton>
        <NButton type="primary" @click="openCreate">新建入口</NButton>
      </NSpace>
    </div>

    <NDataTable
      :columns="columns"
      :data="endpoints"
      :loading="loading"
      :bordered="false"
      :single-line="false"
      :scroll-x="1300"
      size="small"
    />

    <div class="toolbar events-toolbar">
      <div>
        <h3 class="section-title">最近投递</h3>
        <p class="section-desc">每次 POST 一条记录，能看到跑没跑、失败原因。</p>
      </div>
      <NSpace>
        <NSelect
          v-model:value="eventsHookId"
          :options="[{ label: '全部入口', value: null }, ...endpoints.map(item => ({ label: item.name, value: item.id }))]"
          size="small"
          style="width: 180px"
          @update:value="load"
        />
        <NButton size="small" :loading="loading" @click="load">刷新</NButton>
      </NSpace>
    </div>

    <NDataTable
      :columns="eventColumns"
      :data="events"
      :loading="loading"
      :bordered="false"
      :single-line="false"
      :scroll-x="1000"
      size="small"
    />

    <NModal
      :show="showModal"
      preset="card"
      :title="editingId ? '编辑入口' : '新建入口'"
      style="width: min(680px, 92vw)"
      @update:show="value => { if (!value) showModal = false }"
    >
      <NForm label-placement="top">
        <NFormItem label="名称">
          <NInput v-model:value="form.name" placeholder="例如：邮件收件、表单提交、监控告警" />
        </NFormItem>
        <NFormItem label="目标会话">
          <NSelect
            v-model:value="form.session_id"
            :options="sessionOptions"
            filterable
            placeholder="选一个会话，外部事件会灌进这里"
          />
        </NFormItem>
        <NFormItem label="默认类型（请求没带 kind 时使用）">
          <NInput v-model:value="form.default_kind" placeholder="external.event" />
        </NFormItem>
        <NFormItem label="每分钟最多投递次数">
          <NInputNumber v-model:value="form.rate_limit_per_min" :min="1" :max="600" />
        </NFormItem>
        <NFormItem label="提示词模板">
          <NInput
            v-model:value="form.prompt_template"
            type="textarea"
            :autosize="{ minRows: 4, maxRows: 10 }"
            placeholder="留空用默认：&#10;[外部事件] kind={{kind}} source={{source}} event_id={{event_id}}&#10;&#10;{{text}}"
          />
        </NFormItem>
        <NFormItem label="启用" label-placement="left">
          <NSwitch v-model:value="form.enabled" />
        </NFormItem>
      </NForm>
      <template #action>
        <NButton @click="showModal = false">取消</NButton>
        <NButton type="primary" :loading="saving" @click="submit">保存</NButton>
      </template>
    </NModal>

    <NModal
      :show="Boolean(secret)"
      preset="card"
      title="令牌只显示这一次"
      style="width: min(760px, 92vw)"
      @update:show="value => { if (!value) secret = null }"
    >
      <div v-if="secret" class="secret-body">
        <p class="secret-hint">关掉这个窗口就看不到完整地址了；丢了只能点「换令牌」重新生成。</p>
        <div class="secret-line">
          <code class="secret-value">{{ secret.url }}</code>
          <NButton size="small" @click="copy(secret.url, '地址')">复制地址</NButton>
        </div>
        <div class="secret-line">
          <pre class="secret-code">{{ curlExample() }}</pre>
          <NButton size="small" @click="copy(curlExample(), 'curl')">复制 curl</NButton>
        </div>
      </div>
    </NModal>
  </section>
</template>

<style scoped lang="scss">
@use "@/styles/variables" as *;

.chat-hook-settings {
  margin-top: 40px;
  padding-top: 28px;
  padding-bottom: calc(8px * var(--spacing-scale, 1));
  border-top: var(--border-width, 1px) solid $border-color;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: calc(16px * var(--spacing-scale, 1));
  margin-bottom: 16px;
}

.section-title {
  margin: 0 0 6px;
  font-size: calc(var(--font-size-base, 14px) * 16 / 14);
  font-weight: 600;
  color: $text-primary;
}

.section-desc {
  margin: 0;
  font-size: calc(var(--font-size-base, 14px) * 13 / 14);
  color: $text-muted;

  code {
    padding: 1px 4px;
    border-radius: 4px;
    background: $bg-secondary;
    font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
}

.events-toolbar {
  margin-top: 28px;
}

.secret-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.secret-hint {
  margin: 0;
  font-size: 13px;
  color: $text-muted;
}

.secret-line {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.secret-value {
  flex: 1;
  padding: 8px 10px;
  overflow-wrap: anywhere;
  border-radius: var(--radius-component, 8px);
  background: $bg-secondary;
  color: $text-primary;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.secret-code {
  flex: 1;
  max-height: 200px;
  margin: 0;
  padding: 10px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border-radius: var(--radius-component, 8px);
  background: $bg-secondary;
  color: $text-primary;
  font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
</style>

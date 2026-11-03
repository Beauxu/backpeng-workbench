<script setup lang="ts">
import { usePageLoadingTask } from '@/composables/usePageLoading'
import { NSpin, NInput, NButton, NEmpty, NModal, NSelect, useMessage } from 'naive-ui'
import { ref, computed, onMounted } from 'vue'

import { useModelsStore } from '@/stores/hermes/models'
import { updateProvider, testProviderConnectivity } from '@/api/hermes/system'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const modelsStore = useModelsStore()
const message = useMessage()

const savingKey = ref<string | null>(null)
const editKeys = ref<Record<string, string>>({})

// --- Connectivity probe -----------------------------------------------------
const testVisible = ref(false)
const testProviderKey = ref('')
const testModel = ref('')
const testing = ref(false)
const testResult = ref<{ success: boolean; latency_ms: number; sample: string; error?: string } | null>(null)

const testGroup = computed(
  () => modelsStore.providers.find(p => p.provider === testProviderKey.value) || null,
)
const testModelOptions = computed(() =>
  (testGroup.value?.models || []).map(m => ({ label: m, value: m })),
)

function openTest(providerKey: string) {
  const group = modelsStore.providers.find(p => p.provider === providerKey)
  testProviderKey.value = providerKey
  testModel.value = group?.models?.[0] || ''
  testResult.value = null
  testVisible.value = true
}

async function runTest() {
  const model = testModel.value.trim()
  if (!model) {
    message.warning('请先选择一个要测试的模型')
    return
  }
  testing.value = true
  testResult.value = null
  try {
    testResult.value = await testProviderConnectivity({ provider: testProviderKey.value, model })
  } catch (error: any) {
    testResult.value = { success: false, latency_ms: 0, sample: '', error: error?.message || String(error) }
  } finally {
    testing.value = false
  }
}

onMounted(() => {
  if (modelsStore.providers.length === 0) {
    modelsStore.fetchProviders()
  }
})

const isCustom = (provider: string) => {
  const g = modelsStore.providers.find(p => p.provider === provider)
  return !g?.builtin && provider.startsWith('custom:')
}

function getEditKey(provider: string): string {
  if (!(provider in editKeys.value)) {
    const g = modelsStore.providers.find(p => p.provider === provider)
    editKeys.value[provider] = g?.api_key || ''
  }
  return editKeys.value[provider]
}

async function handleSaveApiKey(providerKey: string) {
  const key = getEditKey(providerKey)
  if (!key.trim()) {
    message.warning(t('settings.models.apiKeyPlaceholder'))
    return
  }
  savingKey.value = providerKey
  try {
    await updateProvider(providerKey, { api_key: key.trim() })
    message.success(t('settings.models.saved'))
    await modelsStore.fetchProviders()
  } catch (e: any) {
    message.error(e.message || t('settings.models.saveFailed'))
  } finally {
    savingKey.value = null
  }
}

async function handleSaveCustom(providerKey: string) {
  const key = getEditKey(providerKey)
  savingKey.value = providerKey
  try {
    await updateProvider(providerKey, { api_key: key.trim() })
    message.success(t('settings.models.saved'))
    await modelsStore.fetchProviders()
  } catch (e: any) {
    message.error(e.message || t('settings.models.saveFailed'))
  } finally {
    savingKey.value = null
  }
}

usePageLoadingTask(() => modelsStore.loading)
</script>

<template>
  <section class="settings-section">
    <NSpin :show="modelsStore.loading">
      <div v-if="modelsStore.providers.length === 0" class="empty-hint">
        <NEmpty :description="t('settings.models.noProviders')" />
      </div>

      <div v-for="g in modelsStore.providers" :key="g.provider" class="provider-section">
        <div class="provider-header">
          <h4 class="provider-name">{{ g.label }}</h4>
          <span class="type-badge" :class="isCustom(g.provider) ? 'custom' : 'builtin'">
            {{ isCustom(g.provider) ? t('models.customType') : t('models.builtIn') }}
          </span>
          <NButton size="tiny" quaternary type="primary" @click="openTest(g.provider)">
            测试连通性
          </NButton>
        </div>

        <!-- Built-in provider: only API key -->
        <div v-if="!isCustom(g.provider)" class="provider-fields">
          <div class="field-row">
            <NInput
              :value="getEditKey(g.provider)"
              type="password"
              show-password-on="click"
              :placeholder="t('settings.models.apiKeyPlaceholder')"
              autocomplete="off"
              @update:value="v => editKeys[g.provider] = v"
            />
            <NButton
              type="primary"
              size="small"
              :loading="savingKey === g.provider"
              @click="handleSaveApiKey(g.provider)"
            >
              {{ t('settings.models.save') }}
            </NButton>
          </div>
        </div>

        <!-- Custom provider: API key -->
        <div v-else class="provider-fields">
          <div class="field-row">
            <NInput
              :value="getEditKey(g.provider)"
              type="password"
              show-password-on="click"
              :placeholder="t('settings.models.apiKeyPlaceholder')"
              autocomplete="off"
              @update:value="v => editKeys[g.provider] = v"
            />
            <NButton
              type="primary"
              size="small"
              :loading="savingKey === g.provider"
              @click="handleSaveCustom(g.provider)"
            >
              {{ t('settings.models.save') }}
            </NButton>
          </div>
        </div>
      </div>
    </NSpin>

    <NModal
      v-model:show="testVisible"
      preset="card"
      style="width: 520px"
      title="测试模型连通性"
    >
      <div class="test-body">
        <div class="test-row">
          <span class="test-label">Provider</span>
          <span class="test-value">{{ testGroup?.label || testProviderKey }}</span>
        </div>
        <div class="test-row">
          <span class="test-label">模型</span>
          <NSelect
            v-model:value="testModel"
            :options="testModelOptions"
            filterable
            tag
            placeholder="选择或直接输入模型名"
          />
        </div>
        <NButton type="primary" :loading="testing" class="test-run" @click="runTest">
          开始测试
        </NButton>
        <div v-if="testResult" class="test-result" :class="testResult.success ? 'ok' : 'bad'">
          <div v-if="testResult.success">连接成功 · {{ testResult.latency_ms }} ms</div>
          <div v-else>连接失败 · {{ testResult.error }}</div>
          <div v-if="testResult.sample" class="test-sample">返回内容：{{ testResult.sample }}</div>
        </div>
      </div>
    </NModal>
  </section>
</template>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.settings-section {
  margin-top: 16px;
}

.empty-hint {
  padding: calc(40px * var(--spacing-scale, 1)) 0;
}

.provider-section {
  border: var(--border-width, 1px) solid $border-color;
  border-radius: $radius-md;
  padding: calc(16px * var(--spacing-scale, 1));
  margin-bottom: 14px;
  background: var(--theme-card-bg, $bg-card);
}

.provider-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.provider-name {
  font-size: calc(var(--font-size-base, 14px) * 14 / 14);
  font-weight: 600;
  color: $text-primary;
  margin: 0;
}

.type-badge {
  font-size: calc(var(--font-size-base, 14px) * 11 / 14);
  padding: calc(2px * var(--spacing-scale, 1)) calc(8px * var(--spacing-scale, 1));
  border-radius: var(--radius-component, 10px);
  font-weight: 500;

  &.builtin {
    background: rgba(var(--accent-primary-rgb), 0.12);
    color: $accent-primary;
  }

  &.custom {
    background: rgba(var(--success-rgb), 0.12);
    color: $success;
  }
}

.provider-fields {
  display: flex;
  flex-direction: column;
  gap: calc(10px * var(--spacing-scale, 1));
}

.field-row {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--spacing-scale, 1));

  .n-input {
    flex: 1;
  }
}
</style>

<style scoped lang="scss">
.test-body { display: flex; flex-direction: column; gap: 10px; }
.test-row { display: flex; align-items: center; gap: 10px; }
.test-label { width: 68px; color: #8b8f96; font-size: 13px; }
.test-value { font-size: 13px; }
.test-run { align-self: flex-start; }
.test-result {
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.6;
  &.ok { background: rgba(24, 160, 88, 0.12); color: #18a058; }
  &.bad { background: rgba(208, 48, 80, 0.12); color: #d03050; }
}
.test-sample { margin-top: 4px; opacity: 0.85; word-break: break-all; }
</style>

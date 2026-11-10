<script setup lang="ts">
// 手机端从工作台整屏跳转进入 Ekko 时，提供一个明确的退出口。
// PWA standalone 模式下没有浏览器返回按钮，系统手势也未必可用，
// 所以这里固定显示一枚小胶囊按钮，不参与布局流。
import { onMounted, onUnmounted, ref } from 'vue'

const visible = ref(false)

function sync() {
  if (typeof window === 'undefined') return
  const fromWorkbench = new URLSearchParams(window.location.search).get('from') === 'workbench'
  const narrow = window.matchMedia('(max-width: 768px)').matches
  visible.value = fromWorkbench && narrow
}

function goBack() {
  if (window.history.length > 1) window.history.back()
  else window.location.href = '/'
}

onMounted(() => {
  sync()
  window.addEventListener('resize', sync)
})

onUnmounted(() => {
  window.removeEventListener('resize', sync)
})
</script>

<template>
  <button
    v-if="visible"
    class="workbench-return-pill"
    type="button"
    aria-label="返回工作台"
    title="返回工作台"
    @click="goBack"
  >
    <span aria-hidden="true">←</span>
  </button>
</template>

<style scoped>
.workbench-return-pill {
  position: fixed;
  left: 12px;
  /* 与移动端汉堡按钮竖排（汉堡 top 10px / 高 36px），形成「二级页面返回」的层级感。
     不放屏幕底部：底部是输入框与工具条，浮标会压住附件按钮。 */
  top: calc(52px + env(safe-area-inset-top, 0px));
  /* 低于移动端抽屉的 999 与汉堡的 99，抽屉展开时自动被盖住，不会压住导航图标 */
  z-index: 98;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(120, 100, 70, 0.18);
  background: rgba(255, 253, 249, 0.94);
  backdrop-filter: blur(12px);
  box-shadow: 0 4px 12px rgba(23, 18, 12, 0.12);
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
  color: #3f3a33;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.workbench-return-pill:active {
  transform: scale(0.94);
}
</style>
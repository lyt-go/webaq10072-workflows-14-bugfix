<script setup lang="ts">
import { computed, ref } from 'vue'
import { acceptRecheck, receivingDesks, resolveRecheck, supplyRecheckOriginal, type Recheck } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import type { ReceiptDocument } from '@/handover/fileReceipt'

const { ledger, notice, error, run } = useLedger()
const filter = ref('全部')
const events = computed(() => ledger.value.events.filter(r => filter.value === '全部' || r.desk === filter.value).slice().reverse())
const labels = computed(() => new Map([
  ...ledger.value.checks.map(r => [r.id, r.title] as const),
  ...ledger.value.materials.map(r => [r.id, r.title] as const),
  ...ledger.value.handovers.map(r => [r.id, ledger.value.materials.find(m => m.id === r.materialId)?.title ?? '归档材料'] as const),
  ...ledger.value.rechecks.map(r => [r.id, r.materialTitle] as const),
]))
const rechecks = computed(() => ledger.value.rechecks.slice().reverse())
const selected = ref('')
const current = computed(() => ledger.value.rechecks.find(r => r.id === selected.value))
const result = ref<'相符' | '有出入'>('相符')
const resultNote = ref('')
const desk = ref<'早班' | '晚班' | '发布值守'>('早班')
const supplied = ref<ReceiptDocument>()
const suppliedLabel = ref('')

function pick(item: Recheck) {
  selected.value = item.id
  resultNote.value = ''
  desk.value = item.desk ?? '早班'
}

function accept() {
  if (!current.value) return
  run(() => acceptRecheck(current.value!.id, desk.value), '已承接复点')
}

function complete() {
  if (!current.value) return
  if (run(() => resolveRecheck(current.value!.id, result.value, resultNote.value, desk.value), '复点结果已登记')) resultNote.value = ''
}

async function supplyFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const input = event.target as HTMLInputElement
  error.value = ''
  supplied.value = undefined
  suppliedLabel.value = ''
  if (!file) return
  try {
    const { readReceipt } = await import('@/handover/fileReceipt')
    const doc = await readReceipt(file)
    supplied.value = doc
    suppliedLabel.value = `${doc.materialTitle} · 第 ${doc.revision} 版`
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  } finally {
    input.value = ''
  }
}

function supply() {
  if (!current.value || !supplied.value) return
  run(() => supplyRecheckOriginal(current.value!.id, {
    materialTitle: supplied.value!.materialTitle, revision: supplied.value!.revision,
    body: supplied.value!.body, handoverId: supplied.value!.handoverId,
  }), '已补齐原件，可继续承接')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>交接核对</h2><p class="page-desc">按席位核对核发、领取及办结等实际办理记录。</p></div></header>
    <label>办理席位 <select v-model="filter"><option>全部</option><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
    <div class="table-scroll">
      <table class="data-table"><thead><tr><th>办理时间</th><th>材料</th><th>办理动作</th><th>接班席</th></tr></thead><tbody>
        <tr v-for="event in events" :key="event.id"><td>{{ new Date(event.at).toLocaleString() }}</td><td>{{ labels.get(event.target) }}</td><td>{{ event.action }}</td><td>{{ event.desk ?? '—' }}</td></tr>
      </tbody></table>
    </div>
    <p v-if="!events.length">暂无匹配的办理记录</p>
    <section aria-label="复点事项">
      <h3>复点事项</h3>
      <ul class="handover-list">
        <li v-for="item in rechecks" :key="item.id">
          <button class="btn" type="button" @click="pick(item)">{{ item.materialTitle }} · 第 {{ item.revision }} 版 · {{ item.state }}</button>
          <span v-if="item.result">{{ item.result }} · {{ item.resolution }}</span>
        </li>
        <li v-if="!rechecks.length">暂无可承接的复点</li>
      </ul>
      <section v-if="current" class="handover-card" aria-label="复点办理">
        <h3>{{ current.materialTitle }} · 第 {{ current.revision }} 版 · {{ current.state }}</h3>
        <p class="handover-body">东台正文 {{ current.body }}</p>
        <p class="handover-body">原说明 {{ current.note }}</p>
        <p v-if="current.state === '待补原件'" class="hint-text">当前原件未安全确认，先接一笔待补原件的复点，不能直接登记结果。</p>
        <label>承接席位 <select v-model="desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
        <div class="recheck-actions">
          <button v-if="current.state === '可承接'" class="btn primary" type="button" @click="accept">承接复点</button>
        </div>
        <template v-if="current.state === '待补原件'">
          <label>补交东台内部回执 <input type="file" accept="application/json,.json" @change="supplyFile" /></label>
          <p v-if="suppliedLabel" class="hint-text">已读取 {{ suppliedLabel }}</p>
          <button v-if="supplied" class="btn" type="button" @click="supply">补齐原件</button>
        </template>
        <template v-if="current.state === '已承接'">
          <label>复点结论 <select v-model="result"><option>相符</option><option>有出入</option></select></label>
          <label>复点结论说明 <input v-model="resultNote" maxlength="300" /></label>
          <button class="btn primary" type="button" @click="complete">登记复点结果</button>
        </template>
        <p v-if="current.resolution" class="handover-body">复点结论 {{ current.result }} · {{ current.resolution }}</p>
      </section>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>

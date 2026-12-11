<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  acceptRecheck, createRecheck, publicCatalog, receiptDraftOf, recordReceiptCheck, resolveRecheck,
  saveReceiptDraft, supplyRecheckOriginal, type ReceiptCheck, type ReceiptDraft, type Recheck,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import type { ReceiptDocument } from '@/handover/fileReceipt'

const { ledger, notice, error, run } = useLedger()
const receipt = ref<ReceiptDocument>()
const selection = ref(0)
const note = ref('')
const catalog = computed(() => publicCatalog(ledger.value))
const other = computed(() => catalog.value[selection.value])
const history = computed(() => ledger.value.checks.slice().reverse())
const drafts = computed(() => ledger.value.receiptDrafts.slice().reverse())
const rechecks = computed(() => ledger.value.rechecks.slice().reverse())
const selectedRecheck = ref('')
const currentRecheck = computed(() => ledger.value.rechecks.find(r => r.id === selectedRecheck.value))
const recheckNote = ref('')
const recheckDesk = ref<'早班' | '晚班' | '发布值守'>('早班')
// 只有本次复核真正从磁盘打开过的内部回执才算“原件已确认”。
const opened = ref<ReceiptDocument>()
let loadRequest = 0

const currentOpened = computed(() => {
  const document = receipt.value
  if (!document || !opened.value) return false
  return Boolean(opened.value.handoverId)
    && opened.value.handoverId === document.handoverId
    && opened.value.materialTitle === document.materialTitle
    && opened.value.revision === document.revision
    && opened.value.body === document.body
})

function restoreDraft(document: ReceiptDocument) {
  note.value = receiptDraftOf(ledger.value, document)?.note ?? ''
}

// 说明改动即时按其原事项留存；换文件、取回说明都走这里，不会把别人的文字写进来。
function keepNote(document: { handoverId?: string; materialTitle: string; revision: number; body: string; receivedAt: string }, value: string) {
  const text = value.trim()
  const saved = receiptDraftOf(ledger.value, document)?.note ?? ''
  if (text === saved) return
  run(() => saveReceiptDraft(document, text), '')
}

function onNoteInput() {
  if (receipt.value) keepNote(receipt.value, note.value)
}

async function openFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const input = event.target as HTMLInputElement
  const current = ++loadRequest
  error.value = ''
  notice.value = ''
  if (!file) return
  try {
    const { readReceipt } = await import('@/handover/fileReceipt')
    const next = await readReceipt(file)
    if (current !== loadRequest) return
    receipt.value = next
    opened.value = next
    selection.value = 0
    restoreDraft(next)
  } catch (cause) {
    if (current !== loadRequest) return
    // 换文件失败时保留原来打开的回执和尚未提交的说明，只提示这次选择的文件不能使用。
    error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  } finally {
    if (current === loadRequest) input.value = ''
  }
}

function complete(result: ReceiptCheck['result']) {
  const document = receipt.value
  if (!document) return
  if (run(() => recordReceiptCheck(document.materialTitle, document.revision, result, note.value,
    { handoverId: opened.value?.handoverId }), '核对结果已保存')) {
    note.value = ''
    if (receiptDraftOf(ledger.value, document)) run(() => saveReceiptDraft(document, ''), '')
  }
}

function restoreNote(draft: ReceiptDraft) {
  const match = catalog.value.find(item => item.title === draft.materialTitle && item.version === draft.revision)
  receipt.value = { materialTitle: draft.materialTitle, body: draft.body || match?.body || '', revision: draft.revision,
    receivedAt: draft.receivedAt, kind: match?.kind, reconstructed: true }
  opened.value = undefined
  // 取回的是这个事项自己的说明，不会跟着当前参照材料换。
  note.value = receiptDraftOf(ledger.value, receipt.value)?.note ?? draft.note
  notice.value = `已从${draft.materialTitle}事项取回原说明`
}

function handOff() {
  const document = receipt.value
  if (!document) return
  const text = note.value.trim() || receiptDraftOf(ledger.value, document)?.note || ''
  if (!text) { error.value = '请先写下这段说明再交班'; return }
  if (run(() => createRecheck({ materialTitle: document.materialTitle, revision: document.revision,
    body: document.body, note: text, originalConfirmed: currentOpened.value,
    handoverId: opened.value?.handoverId }), currentOpened.value ? '复点已登记，可在交接核对承接' : '原件未确认，已登记待补原件的复点')) {
    note.value = ''
  }
}

// 从留存说明直接交给下一班：手上没有这次真正打开的原件，只能挂为待补原件。
function handOffDraft(draft: ReceiptDraft) {
  if (run(() => createRecheck({ materialTitle: draft.materialTitle, revision: draft.revision,
    body: draft.body, note: draft.note, originalConfirmed: false, handoverId: draft.handoverId }),
  '原件未确认，已登记待补原件的复点')) {
    notice.value = '原件未确认，已登记待补原件的复点'
  }
}

function accept() {
  if (!currentRecheck.value) return
  run(() => acceptRecheck(currentRecheck.value!.id, recheckDesk.value), '已承接复点')
}

function completeRecheck(result: ReceiptCheck['result']) {
  if (!currentRecheck.value) return
  if (run(() => resolveRecheck(currentRecheck.value!.id, result, recheckNote.value, recheckDesk.value), '复点结果已登记')) recheckNote.value = ''
}

function supply() {
  const document = receipt.value
  if (!document || !currentRecheck.value) return
  if (!currentOpened.value) { error.value = '请先单独打开东台的内部回执，再用它补齐原件'; return }
  run(() => supplyRecheckOriginal(currentRecheck.value!.id, {
    materialTitle: document.materialTitle, revision: document.revision, body: document.body, handoverId: opened.value?.handoverId,
  }), '已补齐原件，可继续承接')
}

function recheckLabel(item: Recheck) {
  return `${item.materialTitle} · 第 ${item.revision} 版 · ${item.state}`
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>回执复核</h2><p class="page-desc">打开已领取的本地回执，与仍在发布目录里的材料交叉核对。</p></div></header>
    <label>打开内部回执 <input type="file" accept="application/json,.json" @change="openFile" /></label>
    <div class="review-slot">
      <section v-if="receipt" class="handover-card" aria-label="回执正文">
        <h3>{{ receipt.materialTitle }} · 第 {{ receipt.revision }} 版</h3>
        <p class="handover-body">{{ receipt.body }}</p>
        <time v-if="receipt.receivedAt" :datetime="receipt.receivedAt">{{ new Date(receipt.receivedAt).toLocaleString() }}</time>
        <p v-if="!receipt.receivedAt" class="hint-text">尚未重新打开这份内部回执，说明按原事项取回。</p>
        <label v-if="catalog.length">选择参照材料 <select v-model.number="selection"><option v-for="(item, index) in catalog" :key="index" :value="index">{{ item.title }} · 第 {{ item.version }} 版</option></select></label>
        <p v-if="other" class="handover-body">{{ other.body }}</p>
        <p v-else>当前没有可对照的已核发材料</p>
        <label>核对说明 <input v-model="note" maxlength="300" @input="onNoteInput" /></label>
        <button class="btn primary" @click="complete('相符')">记为相符</button>
        <button class="btn" @click="complete('有出入')">记录出入</button>
      </section>
      <section v-else class="review-empty" aria-label="回执正文"></section>
    </div>
    <div class="review-status">
      <p v-if="error" role="alert" class="error-text">{{ error }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>
    </div>
    <section class="review-history" aria-label="复核历史">
      <h3>复核历史</h3>
      <ul class="handover-list"><li v-for="item in history" :key="item.id">{{ item.title }} · 第 {{ item.revision }} 版 · {{ item.result }} · {{ item.note }}</li></ul>
      <p v-if="!history.length">暂无回执核对结果</p>
    </section>
    <section v-if="drafts.length" aria-label="留存说明">
      <h3>留存说明</h3>
      <ul class="handover-list">
        <li v-for="draft in drafts" :key="draft.id">
          <span>{{ draft.materialTitle }} · 第 {{ draft.revision }} 版：{{ draft.note }}</span>
          <button v-if="draft.handoverId" class="btn" type="button" @click="restoreNote(draft)">从该事项取回说明</button>
          <button class="btn" type="button" @click="handOffDraft(draft)">交给下一班复点</button>
        </li>
      </ul>
    </section>
    <section v-if="receipt" class="handover-card">
      <h3>交下一班复点</h3>
      <p v-if="!receipt.handoverId" class="hint-text">当前回执没有交接凭据，交班后先挂为待补原件，补齐后才能承接。</p>
      <button class="btn" type="button" @click="handOff">交给下一班复点</button>
    </section>
    <section aria-label="复点事项">
      <h3>复点事项</h3>
      <ul class="handover-list">
        <li v-for="item in rechecks" :key="item.id">
          <button class="btn" type="button" @click="selectedRecheck = item.id; recheckNote = ''">{{ recheckLabel(item) }}</button>
          <span v-if="item.resolution">{{ item.result }} · {{ item.resolution }}</span>
        </li>
        <li v-if="!rechecks.length">暂无复点事项</li>
      </ul>
      <section v-if="currentRecheck" class="handover-card" aria-label="复点办理">
        <h3>{{ currentRecheck.materialTitle }} · 第 {{ currentRecheck.revision }} 版 · {{ currentRecheck.state }}</h3>
        <p class="handover-body">原说明 {{ currentRecheck.note }}</p>
        <p v-if="!currentRecheck.originalConfirmed" class="hint-text">原件尚未确认，需要再次打开东台的内部回执补齐。</p>
        <label>承接席位 <select v-model="recheckDesk"><option>早班</option><option>晚班</option><option>发布值守</option></select></label>
        <div class="recheck-actions">
          <button v-if="currentRecheck.state === '待补原件'" class="btn" type="button" @click="supply">用当前打开的内部回执补齐原件</button>          <button v-if="currentRecheck.state === '可承接'" class="btn primary" type="button" @click="accept">承接复点</button>
        </div>
        <template v-if="currentRecheck.state === '已承接'">
          <label>复点结论说明 <input v-model="recheckNote" maxlength="300" /></label>
          <button class="btn primary" type="button" @click="completeRecheck('相符')">复点记为相符</button>
          <button class="btn" type="button" @click="completeRecheck('有出入')">复点记录出入</button>
        </template>
        <p v-if="currentRecheck.resolution" class="handover-body">复点结论 {{ currentRecheck.result }} · {{ currentRecheck.resolution }}</p>
      </section>
    </section>
  </section>
</template>

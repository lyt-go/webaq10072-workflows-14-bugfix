import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source }
type Handover = { id: string; materialId: string; revision: number; desk: Desk; state: '待领取' | '已领取' | '已办结' | '已退回'; createdAt: string; receipt?: Receipt }
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string; handoverId?: string; recheckId?: string }
// 一次未完成的回执复核可以沿原事项交给下一班复点。原件只有在本次复核里
// 确实读取到东台的真实内部回执后才算确认，未确认时先挂起为“待补原件”。
export type RecheckState = '待补原件' | '可承接' | '已承接' | '已登记'
export type Recheck = {
  id: string
  materialTitle: string
  revision: number
  body: string
  note: string
  state: RecheckState
  originalConfirmed: boolean
  handoverId?: string
  desk?: Desk
  result?: ReceiptCheck['result']
  resolution?: string
  acceptedAt?: string
  checkedAt?: string
  createdAt: string
}
// 回执复核页里尚未提交的说明按原事项留存，换文件时不会串到别的材料上。
export type ReceiptDraft = {
  id: string
  handoverId?: string
  materialTitle: string
  revision: number
  body: string
  receivedAt: string
  note: string
  updatedAt: string
}
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[]; rechecks: Recheck[]; receiptDrafts: ReceiptDraft[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [], rechecks: [], receiptDrafts: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return { version: 1, materials: loaded.materials, handovers: loaded.handovers, events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
    rechecks: Array.isArray(loaded.rechecks) ? loaded.rechecks : [],
    receiptDrafts: Array.isArray(loaded.receiptDrafts) ? loaded.receiptDrafts : [] }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = { materialTitle: material.title, body: revision.body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

// 按“事项”定位说明草稿：优先用回执里的交接 id，其次用回执正文特征。
// 换了一份别的回执时不会命中东台的草稿，也就不会把东台的文字带过去。
export function receiptDraftOf(ledger: Ledger, doc: { handoverId?: string; materialTitle: string; revision: number; receivedAt: string }) {
  if (doc.handoverId) return ledger.receiptDrafts.find(r => r.handoverId === doc.handoverId)
  return ledger.receiptDrafts.find(r => !r.handoverId && r.materialTitle === doc.materialTitle
    && r.revision === doc.revision && r.receivedAt === doc.receivedAt)
}

export function saveReceiptDraft(doc: { handoverId?: string; materialTitle: string; revision: number; body: string; receivedAt: string }, note: string) {
  const text = note.trim()
  if (text.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    let draft = receiptDraftOf(ledger, doc)
    if (!text) {
      if (draft) ledger.receiptDrafts = ledger.receiptDrafts.filter(r => r.id !== draft!.id)
      return
    }
    if (!draft) {
      draft = { id: id(), handoverId: doc.handoverId, materialTitle: doc.materialTitle, revision: doc.revision,
        body: doc.body, receivedAt: doc.receivedAt, note: text, updatedAt: now() }
      ledger.receiptDrafts.push(draft)
    } else {
      draft.note = text
      draft.updatedAt = now()
    }
    return draft.id
  })
}

// 原事项的说明交给下一班复点：原件已在本次复核读取到真实内部回执时可承接，
// 否则先登记为待补原件。两种情况都保留原来的已完成核对，不新增核对结论。
export function createRecheck(input: { materialTitle: string; revision: number; body: string; note: string; originalConfirmed: boolean; handoverId?: string; desk?: Desk }) {
  const explanation = input.note.trim()
  if (!explanation || explanation.length > 300) throw new Error('复点说明须为 1 至 300 字符')
  return update(ledger => {
    const duplicated = ledger.rechecks.some(r => r.state !== '已登记' && (
      (input.handoverId && r.handoverId === input.handoverId)
      || (r.materialTitle === input.materialTitle && r.revision === input.revision && r.body === input.body)))
    if (duplicated) throw new Error('这笔复点已经交班，请在交接核对继续办理')
    const item: Recheck = {
      id: id(), materialTitle: input.materialTitle, revision: input.revision, body: input.body,
      note: explanation, state: input.originalConfirmed ? '可承接' : '待补原件',
      originalConfirmed: input.originalConfirmed, createdAt: now(),
    }
    if (input.handoverId) item.handoverId = input.handoverId
    if (input.desk) item.desk = input.desk
    ledger.rechecks.push(item)
    append(ledger, item.originalConfirmed ? '登记可承接复点' : '登记待补原件复点', item.id, input.desk)
    return item.id
  })
}

export function supplyRecheckOriginal(key: string, doc: { materialTitle: string; revision: number; body: string; handoverId?: string }) {
  return update(ledger => {
    const item = ledger.rechecks.find(r => r.id === key)
    if (!item) throw new Error('没有找到此复点')
    if (item.state !== '待补原件') throw new Error('此复点当前不需要补原件')
    if (item.materialTitle !== doc.materialTitle || item.revision !== doc.revision || item.body !== doc.body) {
      throw new Error('补交的文件与这笔复点的原件不一致')
    }
    if (doc.handoverId && item.handoverId && doc.handoverId !== item.handoverId) {
      throw new Error('补交的文件与这笔复点的原件不一致')
    }
    item.originalConfirmed = true
    item.state = '可承接'
    append(ledger, '补齐复点原件', key)
  })
}

export function acceptRecheck(key: string, desk?: Desk) {
  return update(ledger => {
    const item = ledger.rechecks.find(r => r.id === key)
    if (!item) throw new Error('没有找到此复点')
    if (!item.originalConfirmed || item.state === '待补原件') throw new Error('原件未确认，不能承接此复点')
    if (item.state === '已承接') throw new Error('此复点已经承接')
    if (item.state === '已登记') throw new Error('此复点已经登记结果')
    item.state = '已承接'
    item.acceptedAt = now()
    append(ledger, '承接复点', key, desk ?? item.desk)
  })
}

// 复点的结论只在承接之后登记一次，并且不能替代或重复生成原来的已完成核对。
export function resolveRecheck(key: string, result: ReceiptCheck['result'], note: string, desk?: Desk) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('复核结论说明须为 1 至 300 字符')
  return update(ledger => {
    const item = ledger.rechecks.find(r => r.id === key)
    if (!item) throw new Error('没有找到此复点')
    if (!item.originalConfirmed || item.state === '待补原件') throw new Error('原件未确认，不能登记结果')
    if (item.state === '已登记') throw new Error('此复点已经登记结果')
    if (item.state !== '已承接') throw new Error('需先承接这笔复点才能登记结果')
    item.state = '已登记'
    item.result = result
    item.resolution = explanation
    item.checkedAt = now()
    const check: ReceiptCheck = { id: id(), title: item.materialTitle, revision: item.revision, result,
      note: explanation, checkedAt: item.checkedAt, recheckId: item.id }
    if (item.handoverId) check.handoverId = item.handoverId
    ledger.checks.push(check)
    append(ledger, `复点复核${result}`, item.id, desk ?? item.desk)
    return check.id
  })
}

export function hasOpenRecheck(ledger: Ledger, handoverId: string) {
  return ledger.rechecks.some(r => r.handoverId === handoverId && r.state !== '已登记')
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string,
  extra?: { handoverId?: string; recheckId?: string }) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item: ReceiptCheck = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    if (extra?.handoverId) item.handoverId = extra.handoverId
    if (extra?.recheckId) item.recheckId = extra.recheckId
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}

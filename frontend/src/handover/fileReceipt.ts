export type ReceiptDocument = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  kind?: string
  handoverId?: string
  materialId?: string
  desk?: string
  reconstructed?: boolean
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value)) throw new Error('未识别的回执格式')
  // 发布目录下载的是公开清单，只有 materials 列表，不是内部回执。
  if (Array.isArray(value.materials) && !record(value.receipt)) throw new Error('该文件是公开清单，不能用于本次复核')
  if (value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  // 内部回执在顶层携带所对应的交接。公开清单只有 materials 列表，不会走到这里。
  const document: ReceiptDocument = { materialTitle, body, revision, receivedAt }
  if (typeof value.id === 'string' && value.id) document.handoverId = value.id
  if (typeof value.materialId === 'string' && value.materialId) document.materialId = value.materialId
  if (typeof value.receipt.kind === 'string' && value.receipt.kind) document.kind = value.receipt.kind
  if (typeof value.desk === 'string' && value.desk) document.desk = value.desk
  return document
}

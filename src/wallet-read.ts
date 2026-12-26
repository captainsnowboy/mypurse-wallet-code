/**
 * What a wallet shows us, whichever wallet it is. Shared by Loop
 * and by every wallet on the Canton wallet standard (CIP-103).
 */
export interface WalletHolding {
  symbol: string; name: string; amount: number; locked: number; imageUrl: string | null
}
/** A position kept inside an app, seen as a contract in the wallet.
 *  The amount is a first guess that she checks before it is saved. */
export interface AppFind { app: 'alpend'; kind: 'supply' | 'borrow'; symbol: string | null; amount: number | null }
export interface WalletRead {
  partyId: string; holdings: WalletHolding[]; apps: AppFind[]
  /** True when the wallet really showed its contracts, so a missing
   *  deposit means it was taken out and not that the read failed. */
  appsRead?: boolean
}

export const walletSymbol = (id: string) => (/^amulet$/i.test(id.trim()) ? 'CC' : id.trim())

/** A pool share held as a token, for example "TC CC/USDCx LP". */
export function poolShare(h: Pick<WalletHolding, 'symbol' | 'name'>): { name: string; pair: [string, string] } | null {
  for (const text of [h.symbol, h.name]) {
    const m = text.match(/([A-Za-z0-9.$-]+)\s*\/\s*([A-Za-z0-9.$-]+)\s+LP\b/i)
    if (m) return { name: text.trim(), pair: [walletSymbol(m[1]), walletSymbol(m[2])] }
  }
  return null
}

type Loose = Record<string, unknown>
const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Every simple value inside a contract, with the name it sits under. */
function flatten(value: unknown, key = '', out: Array<[string, string]> = [], depth = 0): Array<[string, string]> {
  if (depth > 6 || out.length > 200) return out
  if (typeof value === 'string' || typeof value === 'number') out.push([key, String(value)])
  else if (Array.isArray(value)) value.slice(0, 20).forEach((v) => flatten(v, key, out, depth + 1))
  else if (isObject(value)) for (const [k, v] of Object.entries(value)) flatten(v, k, out, depth + 1)
  return out
}

const AMOUNT_KEYS = [/^principal/i, /^amount$/i, /deposit.*amount|supplied/i, /amount|balance|quantity/i]

/**
 * Alpend keeps each deposit and loan as a contract signed by the
 * user and the pool operator, so the wallet can see it. Only the
 * names Alpend's audit gives are relied on. Anything unclear is
 * left blank for her to fill in, never guessed.
 */
export function findApps(contracts: ReadonlyArray<unknown>, known: ReadonlySet<string>): AppFind[] {
  const out: AppFind[] = []
  for (const raw of contracts) {
    if (!isObject(raw)) continue
    const template = String(raw.template_id ?? raw.templateId ?? '')
    const args = [raw.create_arguments, raw.createArguments, raw.create_argument, raw.createArgument, raw.payload, raw.arguments].find(isObject) ?? raw
    const values = flatten(args)
    const alpend = /alpend/i.test(`${template} ${String(raw.package_name ?? raw.packageName ?? '')}`)
      || values.some(([k]) => k === 'poolOperator')
    const entity = template.split(':').pop() ?? ''
    const kind = /borrow|debt/i.test(entity) ? 'borrow' : /deposit|supply/i.test(entity) ? 'supply' : null
    if (!alpend || !kind) continue
    const symbol = values.map(([, v]) => walletSymbol(v)).find((v) => known.has(v.toUpperCase())) ?? null
    let amount: number | null = null
    for (const test of AMOUNT_KEYS) {
      const hit = values.find(([k, v]) => test.test(k) && Number(v) > 0)
      if (hit) { amount = Number(hit[1]); break }
    }
    const same = out.find((f) => f.kind === kind && f.symbol === symbol && symbol !== null)
    if (same) same.amount = same.amount !== null && amount !== null ? same.amount + amount : null
    else out.push({ app: 'alpend', kind, symbol, amount })
  }
  return out
}

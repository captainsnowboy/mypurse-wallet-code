'use client'
import { canonicalSymbol } from './symbols'
import { walletSymbol, type WalletHolding, type WalletRead } from './wallet-read'

/**
 * Any wallet on Canton's shared wallet standard, CIP-103. Such a
 * wallet lives in the browser, as an extension or as the wallet
 * app's own browser, and answers when a page asks who is there.
 * MyPurse sends five questions only: connect, who are you, which
 * account, the ledger position, and what the account holds. The
 * methods that sign or send are never called.
 */
export interface CantonWallet { id: string; name: string; icon: string | null; target: string }
type Method = 'connect' | 'status' | 'listAccounts' | 'ledgerApi' | 'disconnect'
const HOLDING = '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding'

export async function findWallets(waitMs = 500): Promise<CantonWallet[]> {
  const found = new Map<string, CantonWallet>()
  const hear = (e: Event) => {
    const d = (e as CustomEvent).detail as Partial<CantonWallet> | undefined
    if (typeof d?.id !== 'string' || typeof d.name !== 'string' || !d.id || !d.name || found.has(d.id)) return
    const icon = typeof d.icon === 'string' && /^(https:\/\/|data:image\/)/.test(d.icon) ? d.icon : null
    found.set(d.id, { id: d.id, name: d.name.slice(0, 28), icon, target: typeof d.target === 'string' ? d.target : d.id })
  }
  window.addEventListener('canton:announceProvider', hear)
  window.dispatchEvent(new CustomEvent('canton:requestProvider', { detail: {} }))
  await new Promise((r) => setTimeout(r, waitMs))
  window.removeEventListener('canton:announceProvider', hear)
  return [...found.values()]
}

export class WalletError extends Error {
  constructor(readonly why: 'refused' | 'unsupported' | 'network' | 'silent' | 'blocked') { super(why) }
}

function ask<T>(wallet: CantonWallet, method: Method, params?: unknown, waitMs = 25000): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const done = () => { clearTimeout(timer); window.removeEventListener('message', hear) }
    const hear = (e: MessageEvent) => {
      const d = e.data
      if (e.source !== window || d?.type !== 'SPLICE_WALLET_RESPONSE' || d.response?.id !== id) return
      done()
      if (d.response.error) {
        const code = Number(d.response.error.code)
        reject(new WalletError(code === 4001 ? 'refused' : code === 4200 || code === -32601 ? 'unsupported' : 'silent'))
      } else resolve(d.response.result as T)
    }
    const timer = setTimeout(() => { done(); reject(new WalletError('silent')) }, waitMs)
    window.addEventListener('message', hear)
    window.postMessage({
      type: 'SPLICE_WALLET_REQUEST', target: wallet.target,
      request: { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) },
    }, window.location.origin)
  })
}

/** One question to one wallet, whatever carries it. */
export type Asker = <T>(method: 'listAccounts' | 'ledgerApi', params?: unknown, waitMs?: number) => Promise<T>
const askerFor = (wallet: CantonWallet): Asker => <T,>(method: 'listAccounts' | 'ledgerApi', params?: unknown, waitMs?: number) => ask<T>(wallet, method, params, waitMs)

/** Some wallets answer with the ledger's reply as text. */
const unwrap = (v: unknown): unknown => {
  const r = v && typeof v === 'object' && 'response' in v ? (v as { response: unknown }).response : v
  if (typeof r !== 'string') return r
  try { return JSON.parse(r) } catch { return null }
}

interface HoldingView {
  owner?: string; amount?: string; lock?: unknown
  instrumentId?: { admin?: string; id?: string }
  meta?: { values?: Record<string, string> }
}
export function mapLedgerHoldings(entries: unknown, party: string): WalletHolding[] {
  const out = new Map<string, WalletHolding>()
  if (!Array.isArray(entries)) return []
  for (const entry of entries) {
    const views = entry?.contractEntry?.JsActiveContract?.createdEvent?.interfaceViews
    if (!Array.isArray(views)) continue
    for (const view of views) {
      const h = view?.viewValue as HoldingView | undefined
      const id = h?.instrumentId?.id
      const amount = Number(h?.amount)
      if (!h || !id || h.owner !== party || !(amount > 0)) continue
      const key = `${h.instrumentId?.admin}|${id}`
      const prev = out.get(key) ?? { symbol: canonicalSymbol(walletSymbol(id)), name: walletSymbol(id), amount: 0, locked: 0, imageUrl: null }
      prev.amount += amount
      if (h.lock) prev.locked += amount
      out.set(key, prev)
    }
  }
  return [...out.values()]
}

export async function readAccount(ask: Asker, onlyParty?: string): Promise<WalletRead> {
  const accounts = await ask<Array<{ partyId?: string; primary?: boolean; networkId?: string }>>('listAccounts')
  const list = Array.isArray(accounts) ? accounts.filter((a) => a.partyId) : []
  const account = onlyParty ? list.find((a) => a.partyId === onlyParty) : list.find((a) => a.primary) ?? list[0]
  if (!account?.partyId) throw new WalletError('silent')
  // Test money must never be counted as real money.
  if (account.networkId && !/mainnet/i.test(account.networkId)) throw new WalletError('network')
  const party = account.partyId
  const end = unwrap(await ask('ledgerApi', { requestMethod: 'get', resource: '/v2/state/ledger-end' })) as { offset?: number } | null
  if (end?.offset === undefined) throw new WalletError('unsupported')
  const reply = unwrap(await ask('ledgerApi', {
    requestMethod: 'post', resource: '/v2/state/active-contracts',
    body: {
      activeAtOffset: end.offset,
      eventFormat: {
        verbose: false,
        filtersByParty: { [party]: { cumulative: [{ identifierFilter: { InterfaceFilter: { value: { interfaceId: HOLDING, includeInterfaceView: true, includeCreatedEventBlob: false } } } }] } },
      },
    },
  }))
  // Anything but a list is a failed read, never an empty wallet.
  if (!Array.isArray(reply)) throw new WalletError('silent')
  return { partyId: party, holdings: mapLedgerHoldings(reply, party), apps: [] }
}

/** Asks the wallet, waits for her yes, then reads what it holds. */
export async function connectWallet(wallet: CantonWallet, onApproved: () => void): Promise<WalletRead> {
  const r = await ask<{ isConnected?: boolean }>(wallet, 'connect', undefined, 180000)
  if (r?.isConnected === false) throw new WalletError('refused')
  onApproved()
  return readAccount(askerFor(wallet))
}

/** Reads again without a new question. Null when that is not possible. */
export async function rereadWallet(walletId: string, party: string): Promise<WalletRead | null> {
  try {
    const wallet = (await findWallets()).find((w) => w.id === walletId)
    return wallet ? await readAccount(askerFor(wallet), party) : null
  } catch { return null }
}
export async function forgetWallet(walletId: string): Promise<void> {
  try {
    const wallet = (await findWallets()).find((w) => w.id === walletId)
    if (wallet) await ask(wallet, 'disconnect', undefined, 5000)
  } catch { /* nothing to end */ }
}

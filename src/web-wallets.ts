'use client'
import { readAccount, WalletError, type Asker } from './canton-wallets'
import type { WalletRead } from './wallet-read'

/**
 * Wallets that are websites: Walley and Cauri. Each opens its own
 * window for her yes, through its own kit, then answers the same
 * reading questions as any wallet on the Canton standard. The kits can
 * also ask to sign and send. MyPurse never calls those.
 */
export type WebWalletId = 'walley' | 'cauri'
export const isWebWallet = (id?: string): id is WebWalletId => id === 'walley' || id === 'cauri'
type Ask = { request: (args: { method: string; params?: unknown }) => Promise<unknown> }
type Kit = { provider: () => unknown; restore: () => Promise<unknown> }

const kits = new Map<WebWalletId, Promise<Kit>>()
export const preloadWebWallet = (id: WebWalletId): Promise<Kit> => {
  const have = kits.get(id)
  if (have) return have
  const made: Promise<Kit> = (id === 'walley'
    ? import('@k2flabs/walley-dapp-sdk').then((m) => new m.WalleyAdapter({ host: 'https://walley.cc' }) as unknown as Kit)
    : import('@lithiumdigital/cauri-dapp-sdk').then((m) => m.createCauriAdapter({ apiBase: 'https://api.mainnet.cauri.cc', walletUiBase: 'https://cauri.cc' }) as unknown as Kit)
  ).catch((e) => { kits.delete(id); throw e })
  kits.set(id, made)
  return made
}

const why = (e: unknown): WalletError => {
  if (e instanceof WalletError) return e
  const x = e as { code?: number; reason?: string; message?: string } | null
  if (x?.reason === 'popup_blocked' || /popup blocked/i.test(x?.message ?? '')) return new WalletError('blocked')
  if (x?.code === 4001 || x?.reason === 'rejected' || x?.reason === 'popup_closed' || /reject|declin|denied/i.test(x?.message ?? '')) return new WalletError('refused')
  return new WalletError('silent')
}
const within = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new WalletError('silent')), ms) })]).finally(() => clearTimeout(t))
}
const askerFor = (id: WebWalletId, from: Ask): Asker => async <T,>(method: 'listAccounts' | 'ledgerApi', params?: unknown) => {
  // Walley passes the body straight to the web, so it goes as text.
  const p = params as { body?: unknown } | undefined
  const sent = id === 'walley' && p?.body !== undefined ? { ...p, body: JSON.stringify(p.body) } : params
  return await within(from.request({ method, ...(sent === undefined ? {} : { params: sent }) }), 30000) as T
}

/** Fluvia opens a window for every question, so it is asked only one: who
 *  are you. Her CC is then read from the public record by that address. */
export const FLUVIA_ID = 'fluvia'
let fluvia: Promise<{ connect: () => Promise<unknown>; getPrimaryAccount: () => Promise<{ partyId?: string }>; disconnect: () => Promise<unknown> }> | null = null
export const preloadFluvia = () => {
  fluvia ??= import('@fluvia-labs/sdk').then((m) => m.createFluviaClient()).catch((e) => { fluvia = null; throw e })
  return fluvia
}
export async function fluviaAddress(): Promise<string> {
  try {
    const kit = await preloadFluvia()
    await kit.connect()
    const { partyId } = await kit.getPrimaryAccount()
    if (!partyId) throw new WalletError('silent')
    return partyId
  } catch (e) { throw why(e) }
}

export async function connectWebWallet(id: WebWalletId, onApproved: () => void): Promise<WalletRead> {
  try {
    const from = (await preloadWebWallet(id)).provider() as Ask
    const r = await from.request({ method: 'connect' }) as { isConnected?: boolean } | null
    if (r?.isConnected === false) throw new WalletError('refused')
    onApproved()
    return await readAccount(askerFor(id, from))
  } catch (e) { throw why(e) }
}

/** Reads again while her yes still stands. When it has run out, the
 *  wallet is opened again only if she tapped Refresh herself. */
export async function rereadWebWallet(id: WebWalletId, party: string, quiet: boolean): Promise<WalletRead | null> {
  try {
    const from = await (await preloadWebWallet(id)).restore() as Ask | null
    if (from) {
      try { return await readAccount(askerFor(id, from), party) } catch { if (quiet) return null }
    }
    if (quiet) return null
    const r = await connectWebWallet(id, () => undefined)
    return r.partyId === party ? r : null
  } catch { return null }
}
export async function forgetWebWallet(id: WebWalletId): Promise<void> {
  try {
    const from = await (await preloadWebWallet(id)).restore() as Ask | null
    if (from) await within(from.request({ method: 'disconnect' }), 5000)
  } catch { /* nothing to end */ }
}

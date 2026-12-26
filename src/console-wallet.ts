'use client'
import { WalletError } from './canton-wallets'
import { canonicalSymbol } from './symbols'
import { walletSymbol, type WalletRead } from './wallet-read'

/**
 * Console, through its own kit. On a phone it opens the Console app
 * and comes back; on a computer it uses the extension or a code to
 * scan. Only connect, account, network and balances are called.
 */
export const CONSOLE_ID = 'console'
type Kit = (typeof import('@console-wallet/dapp-sdk'))['consoleWallet']
let loading: Promise<Kit> | null = null
export const preloadConsole = () => {
  loading ??= import('@console-wallet/dapp-sdk').then((m) => m.consoleWallet).catch((e) => { loading = null; throw e })
  return loading
}
const within = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new WalletError('silent')), ms) })]).finally(() => clearTimeout(t))
}

async function read(kit: Kit, party?: string): Promise<WalletRead> {
  const account = await within(kit.getPrimaryAccount(), 60000)
  if (!account?.partyId) throw new WalletError('silent')
  if (party && account.partyId !== party) throw new WalletError('refused')
  const network = await within(kit.getActiveNetwork(), 60000)
  if (network?.id !== 'CANTON_NETWORK') throw new WalletError('network')
  const coins = await within(kit.getCoinsBalance({ party: account.partyId, network: network.id }), 60000)
  if (!Array.isArray(coins?.tokens)) throw new WalletError('silent')
  return {
    partyId: account.partyId, apps: [],
    holdings: coins.tokens.map((t) => ({
      symbol: canonicalSymbol(walletSymbol(String(t.symbol ?? ''))), name: String(t.name ?? t.symbol ?? '').trim(),
      amount: Number(t.balance) || 0, locked: 0,
      imageUrl: /^https:\/\//.test(t.imageSrc ?? '') ? t.imageSrc : null,
    })).filter((h) => h.symbol && h.amount > 0),
  }
}

export async function connectConsole(onApproved: () => void): Promise<WalletRead> {
  const kit = await preloadConsole().catch(() => { throw new WalletError('silent') })
  try {
    // The extension when this browser has it, the phone app otherwise.
    const here = await kit.checkExtensionAvailability().catch(() => null)
    const r = await kit.connect({ name: 'MyPurse', icon: `${window.location.origin}/apple-icon.png`, target: here?.status === 'installed' ? 'local' : 'remote' })
    if (!r?.isConnected) throw new WalletError('refused')
  } catch (e) {
    if (e instanceof WalletError) throw e
    throw new WalletError(Number((e as { code?: number })?.code) === 4001 ? 'refused' : 'silent')
  }
  onApproved()
  return read(kit).catch((e) => { throw e instanceof WalletError ? e : new WalletError('silent') })
}

/** Quiet: only when Console is still connected. Otherwise Console is
 *  opened again, because she asked for it. */
export async function rereadConsole(party: string, quiet: boolean): Promise<WalletRead | null> {
  try {
    const kit = await preloadConsole()
    const on = await within(kit.status(), quiet ? 8000 : 6000).then((s) => s.connection.isConnected).catch(() => false)
    if (on) return await read(kit, party)
    if (quiet) return null
    const r = await connectConsole(() => undefined)
    return r.partyId === party ? r : null
  } catch { return null }
}
export async function forgetConsole(): Promise<void> {
  try { await within((await preloadConsole()).disconnect(), 5000) } catch { /* nothing to end */ }
}

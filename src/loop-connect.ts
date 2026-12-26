'use client'
/**
 * Real wallet connect through Loop, a Canton wallet, with its own
 * SDK. Used for one thing only: reading what the wallet holds.
 * MyPurse never calls a transfer, a signature or a transaction.
 * The kit is loaded ahead of the tap, because a phone only lets
 * a new window open straight from the tap itself.
 */
import { findApps, type WalletHolding, type WalletRead } from './wallet-read'

type LoopModule = typeof import('@fivenorth/loop-sdk')
let modulePromise: Promise<LoopModule> | null = null
let loaded: LoopModule | null = null
/** While she approves a wallet, a background update must keep out:
 *  the kit holds one conversation at a time. */
let busy = false

export function preloadLoop(): Promise<LoopModule> {
  modulePromise ??= import('@fivenorth/loop-sdk').then((m) => { loaded = m; return m })
    .catch((e) => { modulePromise = null; throw e })
  return modulePromise
}


interface RawHolding {
  symbol: string; org_name: string; image: string
  total_unlocked_coin: string; total_locked_coin: string
}

export function mapHoldings(raw: ReadonlyArray<RawHolding>): WalletHolding[] {
  return raw.map((h) => {
    const unlocked = Number(h.total_unlocked_coin) || 0
    const locked = Number(h.total_locked_coin) || 0
    return {
      symbol: String(h.symbol ?? '').trim(),
      name: String(h.org_name ?? '').trim() || String(h.symbol ?? '').trim(),
      amount: unlocked + locked, locked,
      imageUrl: /^https:\/\//.test(h.image ?? '') ? h.image : null,
    }
  }).filter((h) => h.symbol && h.amount > 0)
}

interface LoopProvider {
  party_id: string; getHolding: () => Promise<RawHolding[]>
  getActiveContracts?: () => Promise<unknown[]>
}
/** Coins first. Contracts inside apps are a bonus: when Loop does
 *  not share them, the coins still come in. */
const read = async (provider: LoopProvider, known: ReadonlySet<string> | null): Promise<WalletRead> => {
  const within = <T,>(p: Promise<T>, ms: number, other: T) =>
    Promise.race([p.catch(() => other), new Promise<T>((r) => setTimeout(() => r(other), ms))])
  const [raw, contracts] = await Promise.all([
    provider.getHolding(),
    known && provider.getActiveContracts ? within(provider.getActiveContracts(), 12000, []) : Promise.resolve([]),
  ])
  return {
    partyId: provider.party_id, holdings: mapHoldings(raw),
    apps: known ? findApps(Array.isArray(contracts) ? contracts : [], known) : [],
    appsRead: Array.isArray(contracts) && contracts.length > 0,
  }
}

/** Opens Loop. Call straight from a tap, after preloadLoop. */
export function connectLoop(handlers: {
  onApproved: () => void
  onRead: (result: WalletRead) => void
  onRejected: () => void
  onError: () => void
}, known: ReadonlySet<string>): () => void {
  let live = true
  busy = true
  if (!loaded) { busy = false; handlers.onError(); return () => { live = false } }
  const { loop } = loaded
  try {
    loop.init({
      appName: 'MyPurse', network: 'mainnet',
      onAccept: (provider) => {
        if (!live) return
        handlers.onApproved()
        read(provider as unknown as LoopProvider, known)
          .then((r) => { if (live) handlers.onRead(r) })
          .catch(() => { if (live) handlers.onError() })
          .finally(() => { busy = false })
      },
      onReject: () => { busy = false; if (live) handlers.onRejected() },
    })
    // A fresh approval each time, so a second wallet can be added.
    loop.logout()
    try { localStorage.removeItem('loop_connect') } catch { /* blocked */ }
    Promise.resolve(loop.connect()).catch(() => { if (live) handlers.onError() })
  } catch { handlers.onError() }
  return () => { live = false; busy = false }
}

/** Reads again with the approval Loop already gave. Null when that
 *  approval is gone or belongs to another wallet. */
export async function rereadLoop(partyId: string, known: ReadonlySet<string> | null = null): Promise<WalletRead | null> {
  if (busy) return null
  try {
    const { loop } = await preloadLoop()
    return await new Promise<WalletRead | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 15000)
      let accepted = false
      const done = (r: WalletRead | null) => { clearTimeout(timer); resolve(r) }
      loop.init({
        appName: 'MyPurse', network: 'mainnet',
        onAccept: (provider) => {
          accepted = true
          const p = provider as unknown as LoopProvider
          if (p.party_id !== partyId) { done(null); return }
          read(p, known).then(done).catch(() => done(null))
        },
        onReject: () => done(null),
      })
      // No stored approval: autoConnect ends without calling back.
      Promise.resolve(loop.autoConnect())
        .then(() => { if (!accepted) done(null) })
        .catch(() => done(null))
    })
  } catch { return null }
}

/** Ends the approval on this device. */
export async function forgetLoop(): Promise<void> {
  try {
    const { loop } = await preloadLoop()
    loop.init({ appName: 'MyPurse', network: 'mainnet' })
    // Load the stored approval first, so Loop is told it ended.
    await loop.autoConnect().catch(() => undefined)
    loop.logout()
  } catch { /* nothing to end */ }
  try { localStorage.removeItem('loop_connect') } catch { /* blocked */ }
}

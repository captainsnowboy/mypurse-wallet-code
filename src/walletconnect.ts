'use client'
import { readAccount, WalletError, type Asker } from './canton-wallets'
import type { WalletRead } from './wallet-read'

/**
 * WalletConnect: the way to a wallet app on a phone. MyPurse shows
 * a link or a code, the wallet app opens, she approves, and the two
 * talk through an encrypted relay. Only the three reading methods
 * are ever asked for, so the wallet is never offered a transfer.
 * It appears once the project ID is set.
 */
const PROJECT = process.env.NEXT_PUBLIC_WALLETCONNECT_ID ?? ''
export const WC_ID = 'walletconnect'
export const phoneWalletsReady = PROJECT.length > 0
const CHAIN = 'canton:mainnet'
const METHODS = ['canton_status', 'canton_listAccounts', 'canton_ledgerApi']

type Client = Awaited<ReturnType<(typeof import('@walletconnect/sign-client'))['default']['init']>>
let starting: Promise<Client> | null = null
const start = () => {
  starting ??= import('@walletconnect/sign-client').then(({ default: C }) => C.init({
    projectId: PROJECT,
    metadata: { name: 'MyPurse', description: 'Sees your Canton coins. Never moves them.', url: window.location.origin, icons: [`${window.location.origin}/apple-icon.png`] },
  })).catch((e) => { starting = null; throw e })
  return starting
}

const asker = (client: Client, topic: string): Asker => async <T,>(method: string, params?: unknown, waitMs = 40000) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      client.request<T>({ topic, chainId: CHAIN, request: { method: `canton_${method}`, params: params ?? {} } }),
      new Promise<never>((_, no) => { timer = setTimeout(() => no(new WalletError('silent')), waitMs) }),
    ])
  } catch (e) {
    if (e instanceof WalletError) throw e
    const code = Number((e as { code?: number })?.code)
    throw new WalletError(code === 4001 || code === 5000 ? 'refused' : code === 4200 || code === -32601 || code === 10001 ? 'unsupported' : 'silent')
  } finally { clearTimeout(timer) }
}

export async function connectPhoneWallet(on: { link: (uri: string) => void; approved: () => void }): Promise<WalletRead> {
  const client = await start().catch(() => { throw new WalletError('silent') })
  const { uri, approval } = await client.connect({
    optionalNamespaces: { canton: { chains: [CHAIN], methods: METHODS, events: ['accountsChanged'] } },
  }).catch(() => { throw new WalletError('silent') })
  if (!uri) throw new WalletError('silent')
  on.link(uri)
  const session = await approval().catch(() => { throw new WalletError('refused') })
  if (!session.namespaces?.canton) throw new WalletError('network')
  on.approved()
  return readAccount(asker(client, session.topic))
}

export async function rereadPhoneWallet(party: string): Promise<WalletRead | null> {
  if (!phoneWalletsReady) return null
  try {
    const client = await start()
    for (const s of client.session.getAll()) {
      if (!s.namespaces?.canton) continue
      const read = await readAccount(asker(client, s.topic), party).catch(() => null)
      if (!read) continue
      // Her yes lasts a week. While she keeps coming back, keep it going.
      if (s.expiry * 1000 - Date.now() < 4 * 86400000) void client.extend({ topic: s.topic }).catch(() => undefined)
      return read
    }
  } catch { /* offline */ }
  return null
}

export async function forgetPhoneWallet(party: string): Promise<void> {
  if (!phoneWalletsReady) return
  try {
    const client = await start()
    for (const s of client.session.getAll()) {
      const accounts = s.namespaces?.canton?.accounts ?? []
      if (accounts.some((a) => decodeURIComponent(a).endsWith(party))) {
        await client.disconnect({ topic: s.topic, reason: { code: 6000, message: 'Disconnected in MyPurse' } })
      }
    }
  } catch { /* nothing to end */ }
}

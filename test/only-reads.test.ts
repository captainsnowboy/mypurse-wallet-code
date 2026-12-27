import { readdirSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every wallet here is a pretend one that writes down whatever MyPurse
 * asks for. Anything outside the short lists below fails the test.
 */
const PARTY = `me::1220${'ab'.repeat(32)}`
const asked: string[] = []
beforeEach(() => { asked.length = 0; vi.resetModules() })

/** The only questions MyPurse may ask a wallet on the Canton standard. */
const STANDARD = ['connect', 'listAccounts', 'ledgerApi get /v2/state/ledger-end', 'ledgerApi post /v2/state/active-contracts', 'disconnect']
const holding = (id: string, amount: string) => ({ contractEntry: { JsActiveContract: { createdEvent: { interfaceViews: [{ viewValue: { owner: PARTY, amount, instrumentId: { admin: 'a', id } } }] } } } })
function answer(method: string, params?: { requestMethod?: string; resource?: string }) {
  asked.push(method === 'ledgerApi' ? `ledgerApi ${params?.requestMethod} ${params?.resource}` : method)
  if (method === 'connect') return { isConnected: true }
  if (method === 'listAccounts') return [{ partyId: PARTY, primary: true, networkId: 'canton:mainnet' }]
  if (method === 'ledgerApi') return params?.resource === '/v2/state/ledger-end' ? { offset: 5 } : [holding('Amulet', '120.5')]
  return {}
}
/** An object that notes which of its functions are used, and refuses
 *  to have any function that is not named here. */
const strict = <T extends object>(name: string, has: T): T => new Proxy(has, {
  get(target, key) {
    if (typeof key === 'symbol' || key === 'then') return undefined
    if (!(key in target)) throw new Error(`MyPurse asked ${name} for "${String(key)}"`)
    const value = (target as Record<string, unknown>)[key]
    if (typeof value === 'function') asked.push(`${name}.${key}`)
    return value
  },
})
const onlyFrom = (allowed: string[]) => {
  expect(asked.length).toBeGreaterThan(0)
  expect([...new Set(asked)].filter((a) => !allowed.includes(a))).toEqual([])
}

describe('MyPurse only reads', () => {
  it('any wallet on the Canton standard (CIP-103)', async () => {
    // The page and the wallet talk by messages. This plays the wallet.
    window.postMessage = ((m: { type: string; request: { id: string; method: string; params?: object } }) => {
      if (m.type !== 'SPLICE_WALLET_REQUEST') return
      const result = answer(m.request.method, m.request.params)
      setTimeout(() => window.dispatchEvent(new MessageEvent('message', { source: window, data: { type: 'SPLICE_WALLET_RESPONSE', response: { id: m.request.id, result } } })), 1)
    }) as typeof window.postMessage
    window.addEventListener('canton:requestProvider', () => window.dispatchEvent(new CustomEvent('canton:announceProvider', { detail: { id: 'w', name: 'Pretend' } })))
    const m = await import('../src/canton-wallets')
    const [wallet] = await m.findWallets(5)
    const read = await m.connectWallet(wallet, () => undefined)
    expect(read.holdings).toMatchObject([{ symbol: 'CC', amount: 120.5 }])
    await m.rereadWallet('w', PARTY); await m.forgetWallet('w')
    onlyFrom(STANDARD)
  })

  it('Walley and Cauri', async () => {
    const provider = { request: async ({ method, params }: { method: string; params?: object }) => answer(method, params) }
    const kit = () => strict('kit', { provider: () => provider, restore: async () => provider })
    vi.doMock('@k2flabs/walley-dapp-sdk', () => ({ WalleyAdapter: class { constructor() { return kit() } } }))
    vi.doMock('@lithiumdigital/cauri-dapp-sdk', () => ({ createCauriAdapter: kit }))
    const m = await import('../src/web-wallets')
    for (const id of ['walley', 'cauri'] as const) {
      expect((await m.connectWebWallet(id, () => undefined)).partyId).toBe(PARTY)
      expect(await m.rereadWebWallet(id, PARTY, true)).not.toBeNull()
      await m.forgetWebWallet(id)
    }
    onlyFrom([...STANDARD, 'kit.provider', 'kit.restore'])
  })

  it('Loop', async () => {
    const provider = strict('account', {
      party_id: PARTY, getHolding: async () => [{ symbol: 'CC', org_name: 'Canton Coin', image: '', total_unlocked_coin: '9', total_locked_coin: '1' }], getActiveContracts: async () => [],
    })
    let on: { onAccept: (p: unknown) => void }
    const loop = strict('loop', { init: (o: typeof on) => { on = o }, logout: () => undefined, connect: async () => { on.onAccept(provider) }, autoConnect: async () => { on.onAccept?.(provider) } })
    vi.doMock('@fivenorth/loop-sdk', () => ({ loop }))
    const m = await import('../src/loop-connect')
    await m.preloadLoop()
    const read = await new Promise<{ holdings: unknown[] }>((done, no) => { m.connectLoop({ onApproved: () => undefined, onRead: done, onRejected: no, onError: no }, new Set(['CC'])) })
    expect(read.holdings).toMatchObject([{ symbol: 'CC', amount: 10 }])
    await new Promise((r) => setTimeout(r, 5))
    expect(await m.rereadLoop(PARTY)).not.toBeNull()
    await m.forgetLoop()
    onlyFrom(['loop.init', 'loop.logout', 'loop.connect', 'loop.autoConnect', 'account.getHolding', 'account.getActiveContracts'])
  })

  it('Console', async () => {
    const consoleWallet = strict('console', {
      checkExtensionAvailability: async () => ({ status: 'notInstalled' }), connect: async () => ({ isConnected: true }), status: async () => ({ connection: { isConnected: true } }),
      getPrimaryAccount: async () => ({ partyId: PARTY }), getActiveNetwork: async () => ({ id: 'CANTON_NETWORK' }),
      getCoinsBalance: async () => ({ tokens: [{ symbol: 'CC', name: 'Canton Coin', balance: '4' }] }), disconnect: async () => undefined,
    })
    vi.doMock('@console-wallet/dapp-sdk', () => ({ consoleWallet }))
    const m = await import('../src/console-wallet')
    expect((await m.connectConsole(() => undefined)).holdings).toMatchObject([{ symbol: 'CC', amount: 4 }])
    await m.rereadConsole(PARTY, true); await m.forgetConsole()
    onlyFrom(['checkExtensionAvailability', 'connect', 'status', 'getPrimaryAccount', 'getActiveNetwork', 'getCoinsBalance', 'disconnect'].map((x) => `console.${x}`))
  })

  it('WalletConnect', async () => {
    process.env.NEXT_PUBLIC_WALLETCONNECT_ID = 'test'
    let offered: string[] = []
    const session = { topic: 't', namespaces: { canton: { accounts: [`canton:mainnet:${encodeURIComponent(PARTY)}`] } } }
    const client = {
      connect: async (o: { optionalNamespaces: { canton: { methods: string[] } } }) => { offered = o.optionalNamespaces.canton.methods; return { uri: 'wc:x', approval: async () => session } },
      request: async ({ request }: { request: { method: string; params?: object } }) => answer(request.method.replace('canton_', ''), request.params),
      session: { getAll: () => [session] }, disconnect: async () => { asked.push('disconnect') },
    }
    vi.doMock('@walletconnect/sign-client', () => ({ default: { init: async () => client } }))
    const m = await import('../src/walletconnect')
    expect((await m.connectPhoneWallet({ link: () => undefined, approved: () => undefined })).partyId).toBe(PARTY)
    await m.rereadPhoneWallet(PARTY); await m.forgetPhoneWallet(PARTY)
    // What the wallet is told MyPurse may ever ask.
    expect(offered).toEqual(['canton_status', 'canton_listAccounts', 'canton_ledgerApi'])
    onlyFrom(STANDARD)
  })

  it('no code here signs, sends or writes, and nothing asks for a key', () => {
    for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))) {
      const code = readFileSync(`src/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
      for (const word of [/\btransfer/i, /\bsign(Message|Transaction|Raw|And)/i, /submit/i, /prepareExecute/i, /\bapprove\(/i, /\/v2\/commands/, /interactive-submission/i, /seed ?phrase|mnemonic|private ?key/i]) {
        expect({ file, found: code.match(word)?.[0] ?? null }).toEqual({ file, found: null })
      }
      // Reading wallets needs no other server, so this code has none.
      expect({ file, found: code.match(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket\(/)?.[0] ?? null }).toEqual({ file, found: null })
      // The ledger is asked two things only.
      for (const path of code.match(/\/v2\/[a-z/-]+/g) ?? []) expect(['/v2/state/ledger-end', '/v2/state/active-contracts']).toContain(path)
    }
  })
})

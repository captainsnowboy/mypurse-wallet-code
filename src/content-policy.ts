import { PARTNERS } from './plugin/partners'

/**
 * What the page may do in someone's browser. Only MyPurse's own code runs,
 * each page view with its own one time pass, and it may only talk to
 * MyPurse and the wallets below. Anything slipped in from elsewhere is
 * stopped by the browser itself.
 *
 * Adding a wallet that connects? Add its address here, or it is blocked.
 * Google sign in runs on our own server, so it needs nothing here.
 */
const WALLETS = [
  'https://cantonloop.com', 'wss://cantonloop.com', 'https://wallet.looptech.io', 'wss://wallet.looptech.io',
  'https://consolewallet.io', 'wss://consolewallet.io', 'https://*.consolewallet.io', 'wss://*.consolewallet.io',
  'https://walley.cc', 'https://*.walley.cc',
  'https://cauri.cc', 'https://api.mainnet.cauri.cc',
  'https://*.walletconnect.org', 'https://*.walletconnect.com', 'wss://*.walletconnect.org', 'wss://*.walletconnect.com',
]
/** Apps that share by themselves (lib/plugin/partners) are let in here. */
const APPS = PARTNERS.flatMap((p) => p.reads)
export function contentPolicy(nonce: string, dev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // Coin pictures come from many hosts. A picture cannot run code.
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' blob: data: ${[...WALLETS, ...APPS].join(' ')}${dev ? ' ws:' : ''}`,
    'frame-src https://verify.walletconnect.org https://verify.walletconnect.com',
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

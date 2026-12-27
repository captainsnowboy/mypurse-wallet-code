/**
 * Apps that may keep a purse up to date by themselves. MyPurse only ever
 * reads from the addresses written here, so a made up link can never send
 * it anywhere else. An app is added after its owner has written to us and
 * we have checked that the address is really theirs. Never add a guess.
 *
 * Any other app can still send positions once, through its link. They are
 * added as they are and marked with their date.
 *
 * id: the same id the app has in lib/apps. reads: https origins only.
 */
export interface Partner { id: string; reads: string[] }
export const PARTNERS: Partner[] = []

/** The demo on /apps, so an app owner can see it working. */
export const DEMO_APP = 'mypurse-demo'
export const DEMO_READ = '/api/plugin/demo'

export function mayRead(app: string, url: string): boolean {
  let to: URL
  try { to = new URL(url) } catch { return false }
  if (app === DEMO_APP) return typeof window !== 'undefined' && to.origin === window.location.origin && to.pathname === DEMO_READ
  return to.protocol === 'https:' && !!PARTNERS.find((p) => p.id === app)?.reads.includes(to.origin)
}

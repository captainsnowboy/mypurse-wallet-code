/** Canonical display symbol for any alias the data sources use. */
export function canonicalSymbol(raw: string): string {
  const s = raw.trim()
  const map: Record<string, string> = {
    CBTC: 'cBTC', CETH: 'cETH', EXAU: 'eXAU', EXAG: 'eXAG',
    EDELX: 'EDELx', USDCX: 'USDCx', 'USDC.B': 'USDC.B',
  }
  return map[s.toUpperCase()] ?? s
}

// Leitura de código de barras EAN-13 / UPC-A / EAN-8 a partir de uma imagem (quadro da câmera),
// para navegadores sem BarcodeDetector (iPhone/Safari, Firefox). Lê várias linhas horizontais,
// mede a largura das barras, compara com as tabelas do padrão e confere o dígito verificador.

const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map((s) => s.split('').map(Number))
const G = L.map((w) => [...w].reverse())
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

function matchDigit(runs: number[], table: number[][]): { d: number; err: number } {
  const total = runs[0] + runs[1] + runs[2] + runs[3]
  const norm = runs.map((r) => (r * 7) / total)
  let best = { d: -1, err: Infinity }
  table.forEach((w, d) => {
    const err = Math.abs(norm[0] - w[0]) + Math.abs(norm[1] - w[1]) + Math.abs(norm[2] - w[2]) + Math.abs(norm[3] - w[3])
    if (err < best.err) best = { d, err }
  })
  return best
}

const checksumOk = (digits: number[]) => {
  const body = digits.slice(0, -1).reverse()
  const sum = body.reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === digits[digits.length - 1]
}

const guardOk = (r: number[], i: number, n: number, m: number) => {
  for (let k = 0; k < n; k++) if (r[i + k] < m * 0.4 || r[i + k] > m * 2) return false
  return true
}

/** Tenta decodificar a partir de comprimentos de faixas (começando por uma barra escura). */
function decodeRuns(r: number[]): string | null {
  for (let i = 1; i + 43 <= r.length; i += 2) { // i = índice de uma barra (escuras nos índices ímpares)
    const m = (r[i] + r[i + 1] + r[i + 2]) / 3
    if (!guardOk(r, i, 3, m) || r[i - 1] < m * 2.5) continue
    // EAN-13 / UPC-A: 3 + 24 + 5 + 24 + 3 = 59 faixas
    if (i + 59 <= r.length) {
      const left: number[] = [], par: string[] = []
      let ok = true
      let p = i + 3
      for (let k = 0; k < 6 && ok; k++, p += 4) {
        const seg = r.slice(p, p + 4)
        const a = matchDigit(seg, L), b = matchDigit(seg, G)
        const best = a.err <= b.err ? { ...a, t: 'L' } : { ...b, t: 'G' }
        if (best.err > 1.9) ok = false
        left.push(best.d); par.push(best.t)
      }
      if (ok && guardOk(r, p, 5, m)) {
        p += 5
        const right: number[] = []
        for (let k = 0; k < 6 && ok; k++, p += 4) {
          const a = matchDigit(r.slice(p, p + 4), L)
          if (a.err > 1.9) ok = false
          right.push(a.d)
        }
        const first = PARITY.indexOf(par.join(''))
        if (ok && first >= 0 && guardOk(r, p, 3, m)) {
          const digits = [first, ...left, ...right]
          if (checksumOk(digits)) return digits.join('')
        }
      }
    }
    // EAN-8: 3 + 16 + 5 + 16 + 3 = 43 faixas
    {
      const digits: number[] = []
      let ok = true
      let p = i + 3
      for (let k = 0; k < 4 && ok; k++, p += 4) { const a = matchDigit(r.slice(p, p + 4), L); if (a.err > 1.4) ok = false; digits.push(a.d) }
      if (ok && guardOk(r, p, 5, m)) {
        p += 5
        for (let k = 0; k < 4 && ok; k++, p += 4) { const a = matchDigit(r.slice(p, p + 4), L); if (a.err > 1.4) ok = false; digits.push(a.d) }
        if (ok && guardOk(r, p, 3, m) && checksumOk(digits)) return digits.join('')
      }
    }
  }
  return null
}

/** Faixas com bordas em fração de pixel (cruzamento do limiar), começando por claro. */
function runsFrom(gray: ArrayLike<number>, thr: (x: number) => number): number[] {
  const n = gray.length
  const edges: number[] = []
  let prevDark = gray[0] < thr(0)
  for (let x = 1; x < n; x++) {
    const t = thr(x)
    const isDark = gray[x] < t
    if (isDark !== prevDark) {
      const a = gray[x - 1] - t, b = gray[x] - t
      edges.push(x - 1 + (a === b ? 0.5 : a / (a - b)))
      prevDark = isDark
    }
  }
  const startsDark = gray[0] < thr(0)
  const pts = [0, ...edges, n - 1]
  const runs: number[] = []
  for (let i = 1; i < pts.length; i++) runs.push(Math.max(0.01, pts[i] - pts[i - 1]))
  if (startsDark) runs.unshift(n) // garante começar por claro
  if ((runs.length % 2) === 0) runs.push(n) // e terminar por claro
  return runs
}

/** Lê uma linha de pixels (cinza 0–255) e devolve o código, se achar. */
export function decodeRow(gray: ArrayLike<number>): string | null {
  const n = gray.length
  if (n < 60) return null
  let lo = 255, hi = 0
  for (let x = 0; x < n; x++) { if (gray[x] < lo) lo = gray[x]; if (gray[x] > hi) hi = gray[x] }
  if (hi - lo < 35) return null
  const pre = new Float64Array(n + 1)
  for (let x = 0; x < n; x++) pre[x + 1] = pre[x] + gray[x]
  const thresholds: ((x: number) => number)[] = []
  for (const div of [10, 20, 40]) {
    const win = Math.max(8, Math.round(n / div))
    thresholds.push((x) => { const a = Math.max(0, x - win), b = Math.min(n, x + win); return (pre[b] - pre[a]) / (b - a) })
  }
  thresholds.push(() => (lo + hi) / 2)
  for (const thr of thresholds) {
    const runs = runsFrom(gray, thr)
    const code = decodeRuns(runs) ?? decodeRuns(runs.slice().reverse())
    if (code) return code
  }
  return null
}

/** Varre linhas horizontais no meio da imagem. */
export function decodeImage(data: Uint8ClampedArray, width: number, height: number): string | null {
  const rows = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7]
  const gray = new Uint8Array(width)
  for (const f of rows) {
    const y = Math.round(height * f)
    // média de 3 linhas para reduzir ruído
    for (let x = 0; x < width; x++) {
      let s = 0
      for (let dy = -1; dy <= 1; dy++) {
        const o = ((Math.min(height - 1, Math.max(0, y + dy)) * width) + x) * 4
        s += data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114
      }
      gray[x] = s / 3
    }
    const code = decodeRow(gray)
    if (code) return code
  }
  return null
}

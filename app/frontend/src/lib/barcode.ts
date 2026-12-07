/** Código de barras Code 128 (conjunto B) em SVG — lido por qualquer leitor USB/Bluetooth. */
const P = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]

/** Larguras das barras/espaços (módulos) para o texto, com dígito verificador e fim.
 *  Só números com quantidade par de dígitos usa o conjunto C (dois dígitos por símbolo: código bem mais curto). */
export function code128(text: string): number[] {
  const numeric = /^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4
  const chars = numeric
    ? text.match(/\d{2}/g)!.map(Number)
    : [...text].map((c) => { const v = c.charCodeAt(0) - 32; return v >= 0 && v <= 94 ? v : 0 })
  const codes = [numeric ? 105 : 104, ...chars]
  const check = codes.reduce((sum, v, i) => sum + v * (i === 0 ? 1 : i), 0) % 103
  return [...codes, check, 106].flatMap((c) => [...P[c]].map(Number))
}

/** SVG do código (barras pretas em fundo branco, com margem silenciosa). */
export function barcodeSvg(text: string, height = 40, module = 1.4): string {
  const widths = code128(text)
  const quiet = 10
  let x = quiet, bars = ''
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars += `<rect x="${(x * module).toFixed(2)}" y="0" width="${(w * module).toFixed(2)}" height="${height}"/>`
    x += w
  })
  const total = (x + quiet) * module
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(2)} ${height}" width="${total.toFixed(2)}" height="${height}" preserveAspectRatio="none"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars}</g></svg>`
}

// ---------------------------------------------------------------- EAN-13 / EAN-8 (padrão dos produtos no varejo)
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

export function eanValid(code: string) {
  if (!/^(\d{8}|\d{13})$/.test(code)) return false
  const d = code.split('').map(Number)
  const body = d.slice(0, -1).reverse()
  const sum = body.reduce((s, x, i) => s + x * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === d[d.length - 1]
}

/** Sequência de módulos (1 = barra, 0 = espaço) do EAN-13 ou EAN-8. */
export function eanBits(code: string): string {
  const d = code.split('').map(Number)
  if (code.length === 8) return '101' + d.slice(0, 4).map((x) => EAN_L[x]).join('') + '01010' + d.slice(4).map((x) => EAN_R[x]).join('') + '101'
  const par = EAN_PARITY[d[0]]
  return '101' + d.slice(1, 7).map((x, i) => (par[i] === 'L' ? EAN_L : EAN_G)[x]).join('') + '01010' + d.slice(7).map((x) => EAN_R[x]).join('') + '101'
}

/** Código de barras escolhido sozinho: EAN quando o código é um EAN válido, senão Code 128.
 *  Devolve SVG que estica na largura disponível (preserveAspectRatio="none"). */
export function smartBarcodeSvg(text: string, height = 40): string {
  let bits: string
  if (eanValid(text)) bits = eanBits(text)
  else bits = code128(text).map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(w)).join('')
  const quiet = eanValid(text) ? 9 : 10
  const total = bits.length + quiet * 2
  let rects = '', i = 0
  while (i < bits.length) {
    if (bits[i] !== '1') { i++; continue }
    let w = 0
    while (bits[i + w] === '1') w++
    rects += `<rect x="${quiet + i}" y="0" width="${w}" height="${height}"/>`
    i += w
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects}</g></svg>`
}

/** Quantos módulos o código ocupa (para saber se cabe legível na etiqueta). */
export function barcodeModules(text: string) {
  return eanValid(text) ? eanBits(text).length + 18 : code128(text).reduce((a, b) => a + b, 0) + 20
}

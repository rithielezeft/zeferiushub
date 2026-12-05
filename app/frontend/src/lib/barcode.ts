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

/** Larguras das barras/espaços (módulos) para o texto, com início B, dígito verificador e fim. */
export function code128(text: string): number[] {
  const chars = [...text].map((c) => { const v = c.charCodeAt(0) - 32; return v >= 0 && v <= 94 ? v : 0 })
  const codes = [104, ...chars]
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

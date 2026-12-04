/** Reduz uma imagem enviada pelo usuário e devolve um data URL (webp, ou jpeg se o navegador não gerar webp). */
export async function resizeImage(file: Blob, maxPx = 640, maxChars = 380_000): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem.')
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image()
      i.onload = () => ok(i)
      i.onerror = () => fail(new Error('Não foi possível abrir a imagem.'))
      i.src = url
    })
    let size = maxPx
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, size / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(img.width * scale))
      c.height = Math.max(1, Math.round(img.height * scale))
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      for (const q of [0.82, 0.7, 0.55]) {
        let out = c.toDataURL('image/webp', q)
        if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', q)
        if (out.length <= maxChars) return out
      }
      size = Math.round(size * 0.75)
    }
    throw new Error('A imagem é grande demais. Tente outra foto.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

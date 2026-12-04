// Baixar um arquivo gerado na página. No app publicado usa um link comum; dentro da
// visualização do Claude (que bloqueia links de download) usa o recurso "downloads" do visualizador.
type Downloads = { save: (r: { filename: string; data: Blob | string }) => Promise<unknown> }
type ClaudeHost = { use: (name: string) => Promise<unknown> }

export async function saveFile(filename: string, data: Blob): Promise<void> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude
  if (host?.use) {
    const dl = (await host.use('downloads').catch(() => null)) as Downloads | null
    if (dl) {
      try {
        await dl.save({ filename, data })
      } catch (e) {
        const code = (e as { code?: string }).code
        if (code === 'declined') return
        throw new Error('Não foi possível baixar o arquivo aqui. Tente no app publicado.')
      }
      return
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

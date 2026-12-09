import { useRef, useState } from 'react'
import { Download, RotateCcw, ShieldCheck, Upload } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { exportAllData, readBackup, restoreBackup, type BackupFile, type RestoreResult } from '../lib/export'
import { saveFile } from '../lib/download'
import { Alert, Button, Card, Modal, PageHeader } from '../components/ui'

const nf = (n: number) => n.toLocaleString('pt-BR')

/** Empresa → Backup: baixar todos os dados e restaurar a partir de um backup (.zip) gerado pelo sistema. */
export default function Backup() {
  const { current } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'' | 'download' | 'read' | 'restore'>('')
  const [msg, setMsg] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)
  const [file, setFile] = useState<{ name: string; data: BackupFile } | null>(null)
  const [progress, setProgress] = useState<{ text: string; done: number; total: number } | null>(null)
  const [result, setResult] = useState<Record<string, RestoreResult> | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})

  if (!current) return null
  const tenant = current.tenant

  async function download() {
    setBusy('download'); setMsg(null)
    try {
      const blob = await exportAllData(tenant.id, tenant.name, (m) => setMsg({ kind: 'info', text: m }))
      await saveFile(`backup-${tenant.name.replace(/[^\p{L}\d]+/gu, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`, blob)
      setMsg({ kind: 'success', text: 'Backup gerado. Guarde o arquivo em um lugar seguro.' })
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy('')
  }

  async function pick(f: File | undefined) {
    if (!f) return
    setBusy('read'); setMsg(null); setResult(null)
    try {
      const data = await readBackup(f)
      setFile({ name: f.name, data })
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setBusy('')
    if (input.current) input.current.value = ''
  }

  async function restore() {
    if (!file) return
    setBusy('restore'); setMsg(null)
    try {
      const r = await restoreBackup(tenant.id, file.data, (text, done, total) => setProgress({ text, done, total }))
      setLabels(Object.fromEntries(file.data.parts.map((p) => [p.table, p.label])))
      setResult(r); setFile(null)
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
    setProgress(null); setBusy('')
  }

  const total = file ? file.data.parts.reduce((n, p) => n + p.rows.length, 0) : 0
  const sum = result ? Object.values(result).reduce((a, r) => ({ inserted: a.inserted + r.inserted, skipped: a.skipped + r.skipped, errors: a.errors + r.errors }), { inserted: 0, skipped: 0, errors: 0 }) : null
  const labelOf = (table: string) => labels[table] ?? table.replace(/_/g, ' ')

  return (
    <>
      <PageHeader title="Backup" subtitle="Baixe uma cópia de todos os dados da empresa ou restaure a partir de um backup" />
      {msg && <div className="mb-4"><Alert kind={msg.kind}>{msg.text}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-2 flex items-center gap-2 font-semibold"><Download size={18} className="text-brand-600" /> Baixar backup</div>
          <p className="mb-4 text-sm text-slate-500">Um arquivo .zip com uma planilha para cada parte do sistema: clientes, ordens de serviço, orçamentos, contratos, financeiro, produtos, vendas, compras, agenda e chamados. Abre no Excel.</p>
          <Button onClick={download} loading={busy === 'download'} disabled={!!busy && busy !== 'download'} data-testid="backup-download"><Download size={16} /> Baixar backup completo</Button>
        </Card>

        <Card className="p-5">
          <div className="mb-2 flex items-center gap-2 font-semibold"><Upload size={18} className="text-brand-600" /> Restaurar backup</div>
          <p className="mb-3 text-sm text-slate-500">Envie um arquivo .zip gerado aqui em “Baixar backup”. O sistema recria o que estiver faltando.</p>
          <ul className="mb-4 grid gap-1 text-sm text-slate-600">
            <li className="flex gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-600" /> Nada é apagado nem sobrescrito: o que já existe continua como está.</li>
            <li className="flex gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-600" /> Nenhuma mensagem de WhatsApp ou aviso é enviado aos clientes durante a restauração.</li>
          </ul>
          <input ref={input} type="file" accept=".zip,application/zip" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="backup-file" />
          <Button variant="secondary" onClick={() => input.current?.click()} loading={busy === 'read'} disabled={!!busy && busy !== 'read'} data-testid="backup-pick"><Upload size={16} /> Escolher arquivo de backup</Button>
        </Card>
      </div>

      {sum && result && (
        <Card className="mt-4 p-5" data-testid="backup-result">
          <p className="mb-1 font-semibold">Restauração concluída</p>
          <p className="mb-3 text-sm text-slate-600">
            <b>{nf(sum.inserted)}</b> registro(s) recriado(s), <b>{nf(sum.skipped)}</b> já existia(m)
            {sum.errors > 0 && <>, <b className="text-red-600">{nf(sum.errors)}</b> não puderam ser restaurados</>}.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Parte</th><th className="py-1 text-right">Recriados</th><th className="py-1 text-right">Já existiam</th><th className="py-1 text-right">Com erro</th></tr></thead>
              <tbody>
                {Object.entries(result).filter(([, r]) => r.inserted + r.skipped + r.errors > 0).map(([t, r]) => (
                  <tr key={t} className="border-t border-slate-100 align-top">
                    <td className="py-1.5 capitalize">{labelOf(t)}{r.messages.length > 0 && <p className="text-xs normal-case text-red-600">{r.messages[0]}</p>}</td>
                    <td className="py-1.5 text-right">{nf(r.inserted)}</td><td className="py-1.5 text-right">{nf(r.skipped)}</td><td className="py-1.5 text-right">{nf(r.errors)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={!!file} title="Restaurar backup" onClose={() => busy !== 'restore' && setFile(null)}>
        {file && (
          <div className="flex flex-col gap-4" data-testid="backup-preview">
            <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
              <p><b>Arquivo:</b> {file.name}</p>
              {file.data.company && <p><b>Empresa do backup:</b> {file.data.company}</p>}
              {file.data.createdAt && <p><b>Gerado em:</b> {file.data.createdAt}</p>}
              <p><b>Restaurar em:</b> {tenant.name}</p>
            </div>
            {file.data.company && file.data.company !== tenant.name && (
              <Alert kind="info">Este backup é de outra empresa ({file.data.company}). Os dados serão adicionados em {tenant.name}.</Alert>
            )}
            <ul className="grid max-h-60 gap-1 overflow-y-auto text-sm sm:grid-cols-2">
              {file.data.parts.filter((p) => p.rows.length).map((p) => (
                <li key={p.table} className="flex justify-between gap-2 rounded bg-white px-2 py-1 ring-1 ring-slate-100"><span className="capitalize">{p.label}</span><b>{nf(p.rows.length)}</b></li>
              ))}
            </ul>
            {total === 0 && <Alert>O arquivo não tem registros para restaurar.</Alert>}
            {progress && (
              <div>
                <p className="mb-1 text-sm text-slate-600">{progress.text} {nf(progress.done)} de {nf(progress.total)}</p>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-600 transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setFile(null)} disabled={busy === 'restore'}>Cancelar</Button>
              <Button onClick={restore} loading={busy === 'restore'} disabled={total === 0} data-testid="backup-restore"><RotateCcw size={16} /> Restaurar {nf(total)} registro(s)</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}

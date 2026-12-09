import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, ImagePlus, Lightbulb, MessageSquare, Send, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { fmtDateTime, MODULE_LABEL } from '../lib/format'
import { resizeImage } from '../lib/image'
import { usePeople } from '../lib/hooks'
import { FR_CATEGORY, FR_STATUS, FeedbackThread, feedbackChanged, moduleLabel, type FeatureRequest, type FrCategory } from '../components/Feedback'
import { Alert, Badge, Button, Card, Empty, Field, Input, PageHeader, Select, Spinner, Textarea } from '../components/ui'

/** Sugestões de melhoria: qualquer pessoa pede, acompanha a situação e conversa com a equipe. */
export default function Suggestions() {
  const { current, profile, can } = useAuth()
  const { people } = usePeople()
  const admin = can('owner', 'admin')
  const [list, setList] = useState<FeatureRequest[] | null>(null)
  const [scope, setScope] = useState<'mine' | 'company'>('mine')
  const [open, setOpen] = useState<FeatureRequest | null>(null)
  const [f, setF] = useState({ title: '', description: '', category: 'melhoria' as FrCategory, module: '' })
  const [image, setImage] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    if (!current || !profile) return
    let q = supabase.from('feature_requests').select('id, number, tenant_id, user_id, title, description, category, module, image, status, user_unread, admin_unread, created_at, last_message_at')
      .eq('tenant_id', current.tenant.id).order('last_message_at', { ascending: false }).limit(200)
    if (scope === 'mine') q = q.eq('user_id', profile.id)
    const { data } = await q
    setList((data as FeatureRequest[]) ?? [])
  }, [current, profile, scope])
  useEffect(() => { load() }, [load])

  const nameOf = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people])

  async function send() {
    if (!current) return
    setMsg(null); setBusy(true)
    const { error } = await supabase.rpc('submit_feature_request', {
      p_tenant: current.tenant.id, p_title: f.title, p_description: f.description, p_category: f.category, p_module: f.module || null, p_image: image,
    })
    setBusy(false)
    if (error) return setMsg({ kind: 'error', text: error.message.replace(/^.*?ERROR:\s*/, '') })
    setF({ title: '', description: '', category: 'melhoria', module: '' }); setImage(null)
    setMsg({ kind: 'success', text: 'Obrigado! Sua sugestão chegou para a equipe. As respostas aparecem aqui embaixo.' })
    setScope('mine'); load(); feedbackChanged()
  }

  async function pick(file?: File) {
    if (!file) return
    try { setImage(await resizeImage(file, 1280, 380_000)) } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }) }
  }

  return (
    <>
      <PageHeader title="Sugestões de melhoria" subtitle="Conte o que ajudaria no seu dia a dia. A equipe lê todas e responde por aqui." />
      {current?.tenant.plan === 'empresarial' && <div className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" data-testid="fr-priority-note">⭐ <b>Plano Empresarial:</b> suas sugestões têm prioridade na fila da equipe.</div>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card className="flex flex-col gap-3 p-4 lg:self-start" data-testid="fr-form">
          <p className="flex items-center gap-2 font-semibold"><Lightbulb size={18} className="text-amber-500" /> Nova sugestão</p>
          <div className="grid grid-cols-2 gap-2">
            {(Object.entries(FR_CATEGORY) as [FrCategory, typeof FR_CATEGORY[FrCategory]][]).map(([k, c]) => (
              <button key={k} type="button" onClick={() => setF({ ...f, category: k })} data-testid={`fr-cat-${k}`}
                className={`rounded-xl border-2 p-2.5 text-left transition ${f.category === k ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><c.icon size={15} /> {c.label}</span>
                <span className="block text-xs text-slate-500">{c.desc}</span>
              </button>
            ))}
          </div>
          <Field label="Resumo em uma frase">
            <Input value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Enviar lembrete de pagamento pelo WhatsApp" data-testid="fr-title" />
          </Field>
          <Field label="Em qual parte do sistema? (opcional)">
            <Select value={f.module} onChange={(e) => setF({ ...f, module: e.target.value })}>
              <option value="">Geral / não sei</option>
              {Object.entries(MODULE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="relatorios">Relatórios</option><option value="equipe">Equipe e permissões</option><option value="celular">Uso no celular</option>
            </Select>
          </Field>
          <Field label="Explique o que você precisa">
            <Textarea rows={5} maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="fr-description"
              placeholder={'Como você faz hoje, o que atrapalha e como gostaria que funcionasse.\nEx.: hoje eu mando a cobrança pelo celular, um por um. Queria que o sistema mandasse sozinho 1 dia antes do vencimento.'} />
            <span className="mt-1 block text-right text-xs text-slate-400">{f.description.length}/4000</span>
          </Field>
          <div>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
            {image ? (
              <div className="relative inline-block">
                <img src={image} alt="Imagem anexada" className="max-h-32 rounded-lg border border-slate-200" />
                <button onClick={() => setImage(null)} className="absolute -right-2 -top-2 rounded-full bg-slate-800 p-1 text-white" aria-label="Remover imagem"><X size={12} /></button>
              </div>
            ) : (
              <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 text-sm text-brand-600 hover:underline"><ImagePlus size={16} /> Anexar print da tela (opcional)</button>
            )}
          </div>
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <Button onClick={send} loading={busy} disabled={f.title.trim().length < 3 || f.description.trim().length < 10} data-testid="fr-submit"><Send size={16} /> Enviar sugestão</Button>
        </Card>

        <div className="flex flex-col gap-3">
          {admin && (
            <div className="inline-flex self-start rounded-xl bg-slate-200/70 p-1">
              {([['mine', 'Minhas'], ['company', 'Da empresa toda']] as const).map(([k, l]) => (
                <button key={k} onClick={() => setScope(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${scope === k ? 'bg-white shadow-sm' : 'text-slate-600'}`} data-testid={`fr-scope-${k}`}>{l}</button>
              ))}
            </div>
          )}
          {!list ? <Spinner /> : list.length === 0 ? (
            <Card className="p-4"><Empty title="Nenhuma sugestão ainda" text="Mande a primeira ao lado. Toda sugestão é lida pela equipe." /></Card>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="fr-list">
              {list.map((r) => {
                const Cat = FR_CATEGORY[r.category]
                const unread = r.user_unread && r.user_id === profile?.id
                return (
                  <li key={r.id}>
                    <button onClick={() => setOpen(r)} data-testid="fr-item"
                      className={`flex w-full items-center gap-3 rounded-xl border bg-white p-3 text-left transition hover:border-brand-500 ${unread ? 'border-brand-300 ring-1 ring-brand-200' : 'border-slate-200'}`}>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><Cat.icon size={17} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2"><span className="truncate font-medium">{r.title}</span>{unread && <span className="shrink-0 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold text-white" data-testid="fr-unread">Nova resposta</span>}</span>
                        <span className="block truncate text-xs text-slate-500">
                          nº {r.number}{scope === 'company' && r.user_id ? ` · ${r.user_id === profile?.id ? 'você' : nameOf.get(r.user_id) ?? 'equipe'}` : ''}{moduleLabel(r.module) ? ` · ${moduleLabel(r.module)}` : ''} · {fmtDateTime(r.last_message_at)}
                        </span>
                      </span>
                      <Badge tone={FR_STATUS[r.status].tone}>{FR_STATUS[r.status].label}</Badge>
                      <ChevronRight size={16} className="shrink-0 text-slate-300" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="flex items-center gap-1.5 text-xs text-slate-500"><MessageSquare size={13} /> Quando a equipe responder, aparece "Nova resposta" aqui e um aviso no menu.</p>
        </div>
      </div>
      {open && <FeedbackThread request={open} authorName={open.user_id && open.user_id !== profile?.id ? nameOf.get(open.user_id) : undefined} onClose={() => { setOpen(null); load() }} />}
    </>
  )
}

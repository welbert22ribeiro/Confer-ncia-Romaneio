import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, hasSupabaseConfig } from './lib/supabase'
import type { Session } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { FileUp, TrainFront, ClipboardCheck, Clock3, Search, CircleCheck, CircleAlert, Upload, ShieldCheck, LogOut, RefreshCw } from 'lucide-react'

type Profile = { id: string; full_name: string; role: 'admin' | 'conferente' | 'consulta' }
type Manifest = { id: string; title: string; source_file_name: string; imported_at: string; item_count: number; status: string }
type Conference = { id: string; status: 'VEIO' | 'NAO_VEIO'; storage_address: string | null; checked_at: string; checked_by: string; version: number }
type Item = { id: string; invoice_number: string; wagon: string; lot: string; weight: number; material_description: string; material_code: string; city: string; source_row: number; conference: Conference | null }
type ImportItem = Omit<Item, 'id' | 'conference'> & { manifest_id?: string }
const required = ['Nota Fiscal','Vagão','Lote','Peso','Descr Material','Material','Cidade']

function parseWeight(value: unknown) {
  const s = String(value ?? '').trim().replace(/\s/g, '')
  if (s.includes(',') && s.includes('.')) return Number(s.replace(/\./g, '').replace(',', '.'))
  return Number(s.replace(',', '.'))
}
function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [authMode, setAuthMode] = useState<'login'|'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [manifests, setManifests] = useState<Manifest[]>([])
  const [manifestId, setManifestId] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [selectedWagon, setSelectedWagon] = useState('Todos')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState<Item | null>(null)
  const [status, setStatus] = useState<'VEIO'|'NAO_VEIO'>('VEIO')
  const [address, setAddress] = useState('')
  const [occurrence, setOccurrence] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return }
    supabase.auth.getSession().then(({data}) => { setSession(data.session); setAuthReady(true) })
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event,next) => setSession(next))
    return () => subscription.unsubscribe()
  }, [])

  const loadProfile = useCallback(async () => {
    if (!supabase || !session?.user) { setProfile(null); return }
    const {data,error} = await supabase.from('profiles').select('id,full_name,role').eq('id',session.user.id).maybeSingle()
    if (error) { setError('Não foi possível carregar seu perfil: '+error.message); return }
    setProfile(data as Profile | null)
  }, [session])
  useEffect(() => { void loadProfile() }, [loadProfile])

  const loadManifests = useCallback(async () => {
    if (!supabase || !session) return
    const {data,error} = await supabase.from('manifests').select('id,title,source_file_name,imported_at,item_count,status').order('imported_at',{ascending:false})
    if (error) { setError('Falha ao carregar romaneios: '+error.message); return }
    const list = (data ?? []) as Manifest[]
    setManifests(list)
    setManifestId(current => current && list.some(x=>x.id===current) ? current : (list[0]?.id ?? ''))
  }, [session])
  useEffect(() => { void loadManifests() }, [loadManifests])

  const loadItems = useCallback(async () => {
    if (!supabase || !session || !manifestId) { setItems([]); return }
    const {data:rows,error:itemsError} = await supabase.from('manifest_items').select('id,invoice_number,wagon,lot,weight,material_description,material_code,city,source_row').eq('manifest_id',manifestId).order('wagon').order('lot')
    if (itemsError) { setError('Falha ao carregar lotes: '+itemsError.message); return }
    const itemIds = (rows ?? []).map((r:any)=>r.id)
    if (!itemIds.length) { setItems([]); return }
    const {data:confs,error:confError} = await supabase.from('conferences').select('id,manifest_item_id,status,storage_address,checked_at,checked_by,version').in('manifest_item_id',itemIds)
    if (confError) { setError('Falha ao carregar conferências: '+confError.message); return }
    const byItem = new Map((confs ?? []).map((c:any)=>[c.manifest_item_id,c] as [string, any]))
    setItems((rows ?? []).map((r:any)=>({...r,conference:byItem.get(r.id) ?? null})) as Item[])
  }, [session,manifestId])
  useEffect(() => { void loadItems() }, [loadItems])

  useEffect(() => {
    if (!supabase || !session || !manifestId) return
    const channel = supabase.channel('conference-live-'+manifestId)
      .on('postgres_changes',{event:'*',schema:'public',table:'conferences'},()=>{ void loadItems() })
      .subscribe()
    return () => { void supabase?.removeChannel(channel) }
  }, [session,manifestId,loadItems])

  const wagons = useMemo(()=>['Todos',...Array.from(new Set(items.map(x=>x.wagon))).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))],[items])
  const filtered = useMemo(()=>items.filter(x=>(selectedWagon==='Todos'||x.wagon===selectedWagon) && [x.lot,x.wagon,x.invoice_number,x.material_code,x.city,x.material_description].some(v=>String(v).toLowerCase().includes(query.toLowerCase()))),[items,selectedWagon,query])
  const done = items.filter(x=>x.conference).length
  const openEditor = (item:Item) => { setEditing(item); setStatus(item.conference?.status ?? 'VEIO'); setAddress(item.conference?.storage_address ?? ''); setOccurrence(''); setError(''); setNotice('') }

  const onFile = async (file?:File) => {
    if (!file || !supabase || !session) return
    setBusy(true); setError(''); setNotice('')
    try {
      const book = XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false})
      const sheet = book.Sheets[book.SheetNames[0]]
      if (!sheet) throw new Error('A primeira aba não foi encontrada.')
      const rows = XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{defval:'',raw:false})
      if (!rows.length) throw new Error('A primeira aba não contém registros.')
      const headers = Object.keys(rows[0]).map(x=>x.trim())
      const missing = required.filter(h=>!headers.includes(h))
      if (missing.length) throw new Error('Colunas não encontradas: '+missing.join(', '))
      const parsed:ImportItem[] = rows.map((r,i)=>{
        const weight = parseWeight(r['Peso'])
        const item = {invoice_number:String(r['Nota Fiscal']).trim(),wagon:String(r['Vagão']).trim(),lot:String(r['Lote']).trim(),weight,material_description:String(r['Descr Material']).trim(),material_code:String(r['Material']).trim(),city:String(r['Cidade']).trim(),source_row:i+2}
        if (!item.invoice_number||!item.wagon||!item.lot||!item.material_description||!item.material_code||!item.city||!Number.isFinite(weight)||weight<0) throw new Error('Dados inválidos na linha '+item.source_row+'.')
        return item
      })
      const seen=new Set<string>()
      for (const x of parsed) { if(seen.has(x.lot)) throw new Error('Lote duplicado no arquivo: '+x.lot); seen.add(x.lot) }
      const {data,error:rpcError}=await supabase.rpc('import_manifest',{p_title:file.name.replace(/\.(xlsx|xls)$/i,''),p_source_file_name:file.name,p_items:parsed})
      if (rpcError) throw new Error(rpcError.message)
      await loadManifests()
      setManifestId(data as string)
      setNotice('Romaneio importado com sucesso: '+parsed.length+' lotes.')
    } catch(e) { setError(e instanceof Error?e.message:'Não foi possível importar o Excel.') }
    finally { setBusy(false) }
  }

  const saveConference = async () => {
    if (!supabase || !session || !editing) return
    if (status==='VEIO' && !address.trim()) { setError('Informe o endereço de armazenamento para o lote que veio.'); return }
    setSaving(true); setError(''); setNotice('')
    const payload = {status,storage_address:status==='VEIO'?address.trim():null,occurrence:occurrence.trim()||null,checked_by:session.user.id}
    try {
      if (editing.conference) {
        const {data,error} = await supabase.from('conferences').update(payload).eq('id',editing.conference.id).eq('version',editing.conference.version).select('id').maybeSingle()
        if (error) throw error
        if (!data) throw new Error('Esta conferência foi alterada por outra pessoa. Atualize a tela e confira o registro antes de tentar novamente.')
      } else {
        const {error} = await supabase.from('conferences').insert({...payload,manifest_item_id:editing.id})
        if (error) {
          if (error.code==='23505') throw new Error('Outro usuário já conferiu este lote. A lista será atualizada.')
          throw error
        }
      }
      setEditing(null); setNotice('Conferência salva.'); await loadItems()
    } catch(e:any) { setError(e?.message ?? 'Não foi possível salvar a conferência.'); await loadItems() }
    finally { setSaving(false) }
  }

  const signIn = async () => {
    if (!supabase) return
    setBusy(true); setError('')
    const result = authMode==='login'
      ? await supabase.auth.signInWithPassword({email,password})
      : await supabase.auth.signUp({email,password,options:{data:{full_name:fullName}}})
    if (result.error) setError(result.error.message)
    else if (authMode==='signup' && !result.data.session) setNotice('Cadastro recebido. Verifique seu e-mail para confirmar a conta e depois entre.')
    setBusy(false)
  }
  const signOut = async () => { await supabase?.auth.signOut(); setProfile(null); setItems([]); setManifests([]) }

  if (!hasSupabaseConfig) return <main className="shell"><div className="auth-card"><TrainFront size={34}/><h1>Conferência de Romaneio</h1><p>O endereço e a chave pública do Supabase ainda não foram configurados neste ambiente.</p><p>Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY nas variáveis de ambiente da hospedagem.</p></div></main>
  if (!authReady) return <main className="shell"><div className="empty">Carregando...</div></main>
  if (!session) return <main className="auth-shell"><section className="auth-card"><div className="brand-icon"><TrainFront size={24}/></div><p className="eyebrow">CONTROLE DE RECEBIMENTO</p><h1>Conferência de Romaneio</h1><p>Acesse sua conta para consultar e conferir os lotes.</p>
    {authMode==='signup'&&<input value={fullName} onChange={e=>setFullName(e.target.value)} placeholder="Nome completo"/>}
    <input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="E-mail"/>
    <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Senha (mínimo 6 caracteres)"/>
    {error&&<div className="error"><CircleAlert size={16}/>{error}</div>}{notice&&<div className="file-note">{notice}</div>}
    <button className="primary" disabled={busy||!email||password.length<6||(authMode==='signup'&&!fullName.trim())} onClick={()=>void signIn()}>{busy?'Aguarde...':authMode==='login'?'Entrar':'Criar conta'}</button>
    <button className="text-button" onClick={()=>{setAuthMode(authMode==='login'?'signup':'login');setError('');setNotice('')}}>{authMode==='login'?'Primeiro acesso? Criar conta':'Já possui conta? Entrar'}</button>
  </section></main>

  return <main className="shell">
    <header className="topbar"><div className="brand"><div className="brand-icon"><TrainFront size={22}/></div><div><span>OPERAÇÃO LOGÍSTICA</span><h1>Conferência de Romaneio</h1></div></div><div className="user-tools"><span>{profile?.full_name ?? session.user.email} · {profile?.role ?? 'perfil pendente'}</span><button className="quiet" onClick={()=>void signOut()}><LogOut size={15}/> Sair</button></div></header>
    <section className="intro"><div><p className="eyebrow">CONTROLE DE RECEBIMENTO</p><h2>Conferência de vagões</h2><p>Selecione um vagão e registre a chegada de cada lote.</p></div>{profile?.role==='admin'&&<label className="upload"><FileUp size={18}/>{busy?'Importando...':'Importar romaneio Excel'}<input type="file" accept=".xlsx,.xls" disabled={busy} onChange={e=>{void onFile(e.target.files?.[0]);e.currentTarget.value=''}}/></label>}</section>
    {error&&<div className="error"><CircleAlert size={17}/>{error}</div>}{notice&&<div className="file-note"><CircleCheck size={17}/>{notice}</div>}
    <section className="stats"><article><span>LOTES NO ROMANEIO</span><strong>{items.length||'—'}</strong><small>Registros do arquivo original</small></article><article><span>VAGÕES</span><strong>{items.length?new Set(items.map(x=>x.wagon)).size:'—'}</strong><small>Identificados no romaneio</small></article><article><span>CONFERIDOS</span><strong>{items.length?done:'—'}</strong><small>Registros salvos no banco</small></article><article><span>PENDENTES</span><strong>{items.length?items.length-done:'—'}</strong><small>Aguardando conferência</small></article></section>
    <section className="panel"><div className="panel-head"><div><h3><ClipboardCheck size={19}/> Romaneio</h3><p>{manifests.length? 'Arquivo selecionado e conferência compartilhada entre usuários':'Nenhum romaneio importado ainda'}</p></div><div className="filters">{manifests.length>0&&<select value={manifestId} onChange={e=>setManifestId(e.target.value)}>{manifests.map(m=><option key={m.id} value={m.id}>{m.title} · {new Date(m.imported_at).toLocaleDateString('pt-BR')}</option>)}</select>}<div className="search"><Search size={16}/><input placeholder="Buscar lote, vagão ou nota..." value={query} onChange={e=>setQuery(e.target.value)}/></div><select value={selectedWagon} onChange={e=>setSelectedWagon(e.target.value)}>{wagons.map(w=><option key={w}>{w}</option>)}</select><button className="quiet" onClick={()=>void loadItems()} title="Atualizar"><RefreshCw size={15}/></button></div></div>
    {!items.length?<div className="empty"><div><Upload size={28}/></div><b>Nenhum lote disponível</b><span>O administrador precisa importar um romaneio para iniciar a conferência.</span></div>:<div className="table-wrap"><table><thead><tr><th>Nota fiscal</th><th>Vagão</th><th>Lote</th><th>Peso (t)</th><th>Descrição</th><th>Material</th><th>Cidade</th><th>Status</th><th>Ação</th></tr></thead><tbody>{filtered.map(x=><tr key={x.id}><td>{x.invoice_number}</td><td>{x.wagon}</td><td className="lot">{x.lot}</td><td>{Number(x.weight).toLocaleString('pt-BR',{minimumFractionDigits:3,maximumFractionDigits:3})}</td><td>{x.material_description}</td><td>{x.material_code}</td><td>{x.city}</td><td>{x.conference?<span className={x.conference.status==='VEIO'?'arrived':'missing'}><CircleCheck size={13}/>{x.conference.status==='VEIO'?'Lote veio':'Lote não veio'}</span>:<span className="pending"><Clock3 size={13}/> Pendente</span>}</td><td>{(profile?.role==='admin'||profile?.role==='conferente')?<button className="small-action" onClick={()=>openEditor(x)}>{x.conference?'Ver / corrigir':'Conferir lote'}</button>:<span className="audit-note">Somente leitura</span>}</td></tr>)}</tbody></table></div>}
    {items.length>0&&<div className="table-foot">Exibindo {filtered.length} de {items.length} lotes · atualização em tempo real ativa.</div>}</section>
    <footer><span>Conferência de Romaneio · acesso autenticado</span><span><ShieldCheck size={14}/> Registro com usuário, data e histórico</span></footer>
    {editing&&<div className="modal-backdrop"><section className="modal"><div className="modal-head"><div><p className="eyebrow">CONFERÊNCIA DO LOTE</p><h3>{editing.lot} · Vagão {editing.wagon}</h3><p>Nota {editing.invoice_number} · Material {editing.material_code}</p></div><button className="quiet" onClick={()=>setEditing(null)}>Fechar</button></div><label>Status do lote</label><div className="choice-row"><button className={status==='VEIO'?'choice active':'choice'} onClick={()=>setStatus('VEIO')}>Lote veio</button><button className={status==='NAO_VEIO'?'choice active':'choice'} onClick={()=>{setStatus('NAO_VEIO');setAddress('')}}>Lote não veio</button></div>{status==='VEIO'&&<><label>Endereço de armazenamento *</label><input value={address} onChange={e=>setAddress(e.target.value)} placeholder="Informe o endereço do lote"/></>}<label>Observação (opcional)</label><textarea value={occurrence} onChange={e=>setOccurrence(e.target.value)} placeholder="Registre alguma ocorrência, se necessário." rows={3}/>{editing.conference&&<p className="audit-note">Última conferência: {new Date(editing.conference.checked_at).toLocaleString('pt-BR')} · versão {editing.conference.version}</p>}{error&&<div className="error"><CircleAlert size={16}/>{error}</div>}<button className="primary" disabled={saving||(status==='VEIO'&&!address.trim())} onClick={()=>void saveConference()}>{saving?'Salvando...':'Salvar conferência'}</button></section></div>}
  </main>
}
export default App

import { useMemo, useState } from 'react'
import { FileUp, TrainFront, ClipboardCheck, Clock3, Search, CircleCheck, CircleAlert, Upload, ShieldCheck } from 'lucide-react'
import * as XLSX from 'xlsx'

type Item = { invoice: string; wagon: string; lot: string; weight: number; description: string; material: string; city: string; row: number }
const required = ['Nota Fiscal','Vagão','Lote','Peso','Descr Material','Material','Cidade']
function App() {
  const [items,setItems] = useState<Item[]>([])
  const [fileName,setFileName] = useState('')
  const [error,setError] = useState('')
  const [query,setQuery] = useState('')
  const [selectedWagon,setSelectedWagon] = useState('Todos')
  const [busy,setBusy] = useState(false)
  const wagons = useMemo(()=>['Todos',...Array.from(new Set(items.map(x=>x.wagon))).sort()], [items])
  const filtered = useMemo(()=>items.filter(x=>(selectedWagon==='Todos'||x.wagon===selectedWagon) && [x.lot,x.wagon,x.invoice,x.material,x.city].some(v=>v.toLowerCase().includes(query.toLowerCase()))),[items,selectedWagon,query])
  const onFile = async (file?: File) => {
    if(!file) return
    setBusy(true); setError('')
    try {
      const data = await file.arrayBuffer()
      const book = XLSX.read(data,{type:'array',cellDates:false})
      const sheet = book.Sheets[book.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{defval:'',raw:false})
      if(!rows.length) throw new Error('A primeira aba não contém registros.')
      const headers = Object.keys(rows[0]).map(x=>x.trim())
      const missing = required.filter(h=>!headers.includes(h))
      if(missing.length) throw new Error('Colunas não encontradas: '+missing.join(', '))
      const parsed: Item[] = rows.map((r,i)=>{
        const weight = Number(String(r['Peso']).replace(',','.'))
        const item = { invoice:String(r['Nota Fiscal']).trim(), wagon:String(r['Vagão']).trim(), lot:String(r['Lote']).trim(), weight, description:String(r['Descr Material']).trim(), material:String(r['Material']).trim(), city:String(r['Cidade']).trim(), row:i+2 }
        if(!item.invoice||!item.wagon||!item.lot||!item.description||!item.material||!item.city||!Number.isFinite(weight)) throw new Error('Dados inválidos na linha '+item.row+'.')
        return item
      })
      const seen = new Set<string>()
      for(const item of parsed){ if(seen.has(item.lot)) throw new Error('Lote duplicado no arquivo: '+item.lot); seen.add(item.lot) }
      setItems(parsed); setFileName(file.name); setSelectedWagon('Todos')
    } catch(e){ setItems([]); setFileName(''); setError(e instanceof Error?e.message:'Não foi possível ler o Excel.') }
    finally{ setBusy(false) }
  }
  const wagonCount = new Set(items.map(x=>x.wagon)).size
  return <main className="shell">
    <header className="topbar"><div className="brand"><div className="brand-icon"><TrainFront size={22}/></div><div><span>OPERAÇÃO LOGÍSTICA</span><h1>Conferência de Romaneio</h1></div></div><div className="secure"><ShieldCheck size={16}/> Dados preparados para acesso controlado</div></header>
    <section className="intro"><div><p className="eyebrow">CONTROLE DE RECEBIMENTO</p><h2>Conferência de vagões</h2><p>Importe o romaneio e acompanhe lote a lote, com rastreabilidade.</p></div><label className="upload"><FileUp size={18}/>{busy?'Lendo arquivo...':'Importar romaneio Excel'}<input type="file" accept=".xlsx,.xls" onChange={e=>onFile(e.target.files?.[0])}/></label></section>
    {error&&<div className="error"><CircleAlert size={18}/>{error}</div>}
    {fileName&&<div className="file-note"><CircleCheck size={17}/> Arquivo analisado: <b>{fileName}</b> — pré-visualização local; ainda não gravado no banco.</div>}
    <section className="stats">
      <article><span>LOTES NO ROMANEIO</span><strong>{items.length||'—'}</strong><small>Registros importados na prévia</small></article>
      <article><span>VAGÕES</span><strong>{items.length?wagonCount:'—'}</strong><small>Identificados no arquivo</small></article>
      <article><span>CONFERIDOS</span><strong>—</strong><small>Disponível após conectar o banco</small></article>
      <article><span>PENDENTES</span><strong>{items.length||'—'}</strong><small>Aguardando conferência</small></article>
    </section>
    <section className="panel">
      <div className="panel-head"><div><h3><ClipboardCheck size={19}/> Romaneio</h3><p>Visualização dos registros carregados</p></div><div className="filters"><div className="search"><Search size={16}/><input placeholder="Buscar lote, vagão ou nota..." value={query} onChange={e=>setQuery(e.target.value)}/></div><select value={selectedWagon} onChange={e=>setSelectedWagon(e.target.value)}>{wagons.map(w=><option key={w}>{w}</option>)}</select></div></div>
      {!items.length?<div className="empty"><div><Upload size={28}/></div><b>Nenhum romaneio carregado</b><span>Selecione um arquivo Excel para validar os dados e visualizar os vagões.</span></div>:<div className="table-wrap"><table><thead><tr><th>Nota fiscal</th><th>Vagão</th><th>Lote</th><th>Peso (t)</th><th>Descrição</th><th>Material</th><th>Cidade</th><th>Status</th></tr></thead><tbody>{filtered.map(x=><tr key={x.lot}><td>{x.invoice}</td><td>{x.wagon}</td><td className="lot">{x.lot}</td><td>{x.weight.toLocaleString('pt-BR',{minimumFractionDigits:3,maximumFractionDigits:3})}</td><td>{x.description}</td><td>{x.material}</td><td>{x.city}</td><td><span className="pending"><Clock3 size={13}/> Pendente</span></td></tr>)}</tbody></table></div>}
      {items.length>0&&<div className="table-foot">Exibindo {filtered.length} de {items.length} lotes. Nenhuma conferência foi gravada nesta etapa.</div>}
    </section>
    <footer><span>Conferência de Romaneio · versão inicial</span><span><CircleCheck size={14}/> Validação de planilha ativa</span></footer>
  </main>
}
export default App
import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useStore } from './StoreContext'
import { money, whatsappUrl } from './cms-core'
import './sales.css'

const labels = {requested:'Orçamento solicitado',quoted:'Proposta recebida',pending:'Aguardando pagamento',paid:'Pago',declined:'Proposta recusada',expired:'Pagamento expirado',review:'Em análise',refunded:'Reembolsado'}

function usePaymentReady() {
  const [ready,setReady]=useState(null)
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/.netlify/functions/pay',{signal:controller.signal})
      .then(r=>r.json()).then(data=>setReady(data.ready===true))
      .catch(()=>{if(!controller.signal.aborted)setReady(false)})
    return ()=>controller.abort()
  },[])
  return ready
}

async function pay(id) {
  const {data:{session}} = await supabase.auth.getSession()
  if (!session) throw new Error('Entre novamente para continuar.')
  const response = await fetch('/.netlify/functions/pay',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({id})})
  if (!response.ok) throw new Error(response.status===409?'Confira o status atualizado do pedido.':'Pagamento indisponível. Seu pedido está salvo em Minha conta. Tente novamente mais tarde.')
  const {url} = await response.json()
  if (new URL(url).origin !== 'https://checkout.stripe.com') throw new Error('Endereço de pagamento inválido.')
  location.assign(url)
}

export function Checkout() {
  const ready=usePaymentReady()
  const {data,loading,error} = useStore()
  const [sku,select] = useState(new URLSearchParams(location.search).get('produto')||'')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [saved,setSaved] = useState('')
  const products = data.produtos.filter(p=>p.ativo && !p.demonstrativo && p.estoque>0)
  const item = products.find(p=>p.id===sku)
  const available = item && !item.sobConsulta && item.preco>0 && !data.loja.demonstracao && !error
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const {data:{user}} = await supabase.auth.getUser()
      if (!user) return location.assign('/login?produto='+encodeURIComponent(sku))
      const key='sale:'+user.id+':'+sku+':'+item.preco
      const rid=sessionStorage.getItem(key)||crypto.randomUUID()
      sessionStorage.setItem(key,rid)
      const result=await supabase.rpc('open_sale',{rid,sku,details:'',expected:Math.round(item.preco*100)})
      if(result.error) throw new Error('Não foi possível registrar o pedido. Atualize a página e confira o preço ou fale com a equipe.')
      sessionStorage.removeItem(key)
      setSaved(rid)
      if(ready) await pay(rid)
      else setMessage('Pedido registrado. Acompanhe em Minha conta ou fale com a equipe pelo WhatsApp.')
    } catch(e) {setMessage(e.message)} finally {setBusy(false)}
  }
  return <main className="login-page"><a href="/sites-premium">← Vitrine</a><section className="login-card sales">
    <span className="login-eyebrow">PARADISE / PREMIUM</span><h1>Seu pedido</h1>
    <form onSubmit={submit}><label>Modelo<select disabled={busy||!!saved} value={sku} onChange={e=>select(e.target.value)}><option value="">Escolha um site</option>{products.map(p=><option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
    {item && <><p>{item.descricao}</p><strong>{available?money(item.preco):'Venda online indisponível'}</strong></>}
    <p>{ready?'Pagamento único por Pix ou cartão na Stripe. Acompanhe a confirmação em Minha conta.':ready===null?'Consultando formas de pagamento…':'Pagamento online indisponível. Você pode registrar o pedido sem cobrança e falar com a equipe.'}</p>
    {!saved && <button disabled={loading||busy||!available||ready===null}>{busy?'Registrando…':ready?'Continuar para pagamento ↗':'Registrar pedido'}</button>}</form>
    <p role="status">{message}</p><a href="/minha-conta">Meus pedidos</a> · <a href={whatsappUrl(data.loja.whatsapp,'Olá! Preciso de ajuda com '+(item?.nome||'um pedido Premium')+' '+saved)}>Atendimento via WhatsApp</a>
  </section><a href="/ondemand">Solicitar projeto personalizado</a></main>
}

export function Sales({admin=false,userId}) {
  const ready=usePaymentReady()
  const {data}=useStore()
  const [rows,setRows]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let alive=true
    async function load(){
      let query=supabase.from('sales').select('id,title,customer,created_at,amount,brief,proposal,state').order('created_at',{ascending:false})
      if(!admin) query=query.eq('owner_id',userId)
      const {data,error}=await query
      if(!alive)return
      if(error) setMessage('Não foi possível consultar os pedidos. Tente atualizar.')
      else setRows(data)
    }
    load()
    const timer=setInterval(load,30000)
    return ()=>{alive=false;clearInterval(timer)}
  },[version,admin,userId])
  async function act(o,action,form) {
    setBusy(true);setMessage('')
    try {
      if(action==='pay') return await pay(o.id)
      const cents=form?Math.round(Number(form.get('amount'))*100):o.amount
      const {error}=await supabase.rpc('decide_sale',{rid:o.id,action,cents,terms:form?.get('terms')||null})
      if(error) throw new Error('A proposta não foi alterada. Confira os dados e atualize o pedido.')
      refresh(v=>v+1)
    } catch(e){setMessage(e.message)} finally {setBusy(false)}
  }
  return <section className="sales"><div className="sales-row"><h2>{admin?'Pedidos e orçamentos':'Meus pedidos'}</h2><button type="button" onClick={()=>{setMessage('');refresh(v=>v+1)}}>Atualizar</button></div>
    <p role="status">{message}</p>
    {!rows && !message && <p>Consultando pedidos…</p>}
    {rows?.length===0 && <p>Nenhum pedido ainda.</p>}
    {rows?.map(o=><article key={o.id}>
      <small>{new Date(o.created_at).toLocaleDateString('pt-BR')} · {o.id.slice(0,8)}</small>
      <h3>{o.title}</h3><strong>{labels[o.state]} {o.amount ? ' · '+money(o.amount/100):''}</strong>
      {admin && <p>{o.customer}</p>}
      {o.brief && <p>{o.brief}</p>}{o.proposal && <p><b>Proposta</b><br/>{o.proposal}</p>}
      {admin && o.state==='requested' && <form onSubmit={e=>{e.preventDefault();act(o,'quote',new FormData(e.currentTarget))}}>
        <label>Preço em reais<input required type="number" name="amount" min="1" max="999999.99" step="0.01"/></label>
        <label>Escopo e prazo<textarea name="terms" required minLength={5} maxLength={2000}/></label>
        <button disabled={busy}>Enviar proposta</button></form>}
      {!admin && o.state==='quoted' && <div className="sales-row"><button disabled={busy} onClick={()=>act(o,'accept')}>Aprovar orçamento</button><button disabled={busy} onClick={()=>act(o,'decline')}>Recusar</button></div>}
      {!admin && o.state==='pending' && (ready ? <button disabled={busy} onClick={()=>act(o,'pay')}>Pagar com Pix ou cartão ↗</button> : <a href={whatsappUrl(data.loja.whatsapp,'Olá! Gostaria de consultar o pedido '+o.id)}>Consultar pagamento via WhatsApp ↗</a>)}
    </article>)}
  </section>
}

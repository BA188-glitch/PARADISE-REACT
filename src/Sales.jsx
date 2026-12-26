import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useStore } from './StoreContext'
import { money, whatsappUrl } from './cms-core'
import { downloadHtmlFile } from './ai-builder-core'
import { AiPreviewModal } from './AiProjects'
import './sales.css'

const labels = {
  requested: 'Orçamento solicitado',
  quoted: 'Proposta recebida',
  pending: 'Aguardando pagamento',
  paid: 'Pago',
  declined: 'Proposta recusada',
  expired: 'Pagamento expirado',
  review: 'Em análise',
  refunded: 'Reembolsado'
}

function usePaymentReady() {
  const [ready, setReady] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/.netlify/functions/pay', { signal: controller.signal })
      .then(r => r.json()).then(data => setReady(data.ready === true))
      .catch(() => { if (!controller.signal.aborted) setReady(false) })
    return () => controller.abort()
  }, [])
  return ready
}

async function pay(id) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Entre novamente para continuar.')
  const response = await fetch('/.netlify/functions/pay', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  })
  if (!response.ok) throw new Error(response.status === 409 ? 'Confira o status atualizado do pedido.' : 'Pagamento indisponível. Seu pedido está salvo em Minha conta. Tente novamente mais tarde.')
  const { url } = await response.json()
  if (new URL(url).origin !== 'https://checkout.stripe.com') throw new Error('Endereço de pagamento inválido.')
  location.assign(url)
}

export function Checkout() {
  const ready = usePaymentReady()
  const { data, loading, error } = useStore()
  const [sku, select] = useState(new URLSearchParams(location.search).get('produto') || '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState('')
  const products = data.produtos.filter(p => p.ativo && !p.demonstrativo && p.estoque > 0)
  const item = products.find(p => p.id === sku)
  const available = item && !item.sobConsulta && item.preco > 0 && !data.loja.demonstracao && !error

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return location.assign('/login?produto=' + encodeURIComponent(sku))
      const key = 'sale:' + user.id + ':' + sku + ':' + item.preco
      const rid = sessionStorage.getItem(key) || crypto.randomUUID()
      sessionStorage.setItem(key, rid)
      const result = await supabase.rpc('open_sale', { rid, sku, details: '', expected: Math.round(item.preco * 100) })
      if (result.error) throw new Error('Não foi possível registrar o pedido. Atualize a página e confira o preço ou fale com a equipe.')
      sessionStorage.removeItem(key)
      setSaved(rid)
      if (ready) await pay(rid)
      else setMessage('Pedido registrado. Acompanhe em Minha conta ou fale com a equipe pelo WhatsApp.')
    } catch (err) {
      setMessage(err.message)
    } finally {
      setBusy(false)
    }
  }

  const supportHref = whatsappUrl(
    data.loja.whatsapp,
    'Olá! Preciso de ajuda com ' + (item?.nome || 'um pedido Premium') + (saved ? ' ' + saved : '')
  )

  return (
    <main className="ck-shell">
      <header className="ck-topbar">
        <a href="/" className="ck-brand">
          <span>PARA<b>DISE</b></span>
          <small>DIGITAL EXPERIENCE</small>
        </a>
        <nav className="ck-nav" aria-label="Navegação do checkout">
          <a href="/sites-premium">Vitrine</a>
          <a href="/ondemand">On-Demand</a>
          <a href="/minha-conta" className="ck-nav-pill">Minha conta ↗</a>
        </nav>
      </header>

      <div className="ck-container">
        <div className="ck-intro">
          <span className="ck-eyebrow">PARADISE · CHECKOUT</span>
          <h1>Finalizar pedido</h1>
          <p>Escolha o modelo desejado e avance para o pagamento seguro. Seu pedido fica registrado automaticamente na sua conta.</p>
        </div>

        <form className="ck-grid" onSubmit={submit}>
          <section className="ck-panel" aria-label="Seleção de modelo">
            <div className="ck-panel-head">
              <h2>1. Selecione o modelo</h2>
              <span className="ck-count">{products.length} {products.length === 1 ? 'disponível' : 'disponíveis'}</span>
            </div>

            {products.length > 0 ? (
              <div className="ck-options" role="radiogroup" aria-label="Modelos disponíveis">
                {products.map(p => {
                  const active = p.id === sku
                  const canBuy = !p.sobConsulta && p.preco > 0
                  return (
                    <button
                      type="button"
                      key={p.id}
                      role="radio"
                      aria-checked={active}
                      disabled={busy || !!saved}
                      className={'ck-option' + (active ? ' is-selected' : '')}
                      onClick={() => select(p.id)}
                    >
                      <div className="ck-option-top">
                        <span className="ck-radio" aria-hidden="true" />
                        <div className="ck-option-meta">
                          <strong>{p.nome}</strong>
                          {p.categoria && <small>{p.categoria}</small>}
                        </div>
                        <span className="ck-option-price">
                          {canBuy ? money(p.preco) : 'Sob consulta'}
                        </span>
                      </div>
                      {p.descricao && <p className="ck-option-desc">{p.descricao}</p>}
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="ck-muted">
                {loading ? 'Carregando catálogo…' : 'Nenhum modelo disponível para venda direta no momento.'}
              </p>
            )}

            <div className="ck-guarantees">
              <div className="ck-guarantee">
                <strong>Pagamento único</strong>
                <span>Sem mensalidades ocultas — valor fixado no momento do pedido.</span>
              </div>
              <div className="ck-guarantee">
                <strong>Ambiente Stripe</strong>
                <span>Transação criptografada com confirmação automática em Minha conta.</span>
              </div>
              <div className="ck-guarantee">
                <strong>Precisa de algo sob medida?</strong>
                <span><a href="/ondemand">Solicite um projeto On-Demand ↗</a> para escopo personalizado.</span>
              </div>
            </div>
          </section>

          <aside className="ck-summary" aria-label="Resumo do pedido">
            <span className="ck-summary-label">RESUMO DO PEDIDO</span>

            {item ? (
              <>
                <h2 className="ck-summary-title">{item.nome}</h2>
                {item.descricao && <p className="ck-summary-desc">{item.descricao}</p>}
                <div className="ck-divider" />
                <div className="ck-total-row">
                  <span>Total</span>
                  <strong className="ck-total-value">
                    {available ? money(item.preco) : 'Indisponível'}
                  </strong>
                </div>
              </>
            ) : (
              <div className="ck-summary-empty">
                <p>Selecione um modelo ao lado para visualizar o valor e liberar o pagamento.</p>
              </div>
            )}

            <div className="ck-methods">
              <span>Pix</span>
              <span>Cartão de crédito</span>
              <span>Stripe Checkout</span>
            </div>

            <p className="ck-note">
              {ready
                ? 'Você será redirecionado para a Stripe para concluir o pagamento. A confirmação aparece em Minha conta.'
                : ready === null
                  ? 'Verificando formas de pagamento…'
                  : 'Pagamento online indisponível no momento. Você pode registrar o pedido sem cobrança e falar com a equipe.'}
            </p>

            {!saved && (
              <button
                type="submit"
                className="ck-cta"
                disabled={loading || busy || !available || ready === null}
              >
                {busy
                  ? 'Registrando pedido…'
                  : ready
                    ? 'Continuar para pagamento ↗'
                    : 'Registrar pedido'}
              </button>
            )}

            {message && (
              <p className="ck-status" role="status">{message}</p>
            )}

            <div className="ck-summary-links">
              <a href="/minha-conta">Ver meus pedidos</a>
              {supportHref && (
                <a href={supportHref} target="_blank" rel="noreferrer">Suporte via WhatsApp ↗</a>
              )}
            </div>
          </aside>
        </form>
      </div>
    </main>
  )
}

export function Sales({ admin = false, userId }) {
  const ready = usePaymentReady()
  const { data } = useStore()
  const [rows, setRows] = useState(null)
  const [aiBySale, setAiBySale] = useState({})
  const [previewProject, setPreviewProject] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, refresh] = useState(0)

  useEffect(() => {
    let alive = true
    async function load() {
      let query = supabase
        .from('sales')
        .select('id,title,customer,created_at,amount,brief,proposal,state')
        .order('created_at', { ascending: false })
      if (!admin) query = query.eq('owner_id', userId)
      const { data: result, error } = await query
      if (!alive) return
      if (error) {
        setMessage('Não foi possível consultar os pedidos. Tente atualizar.')
        return
      }
      setRows(result)
      const saleIds = (result || []).map(r => r.id)
      if (saleIds.length > 0) {
        const { data: aiRows, error: aiErr } = await supabase
          .from('ai_projects')
          .select('id,owner_id,customer,title,prompt,style,model,html,history,sale_id,created_at,updated_at')
          .in('sale_id', saleIds)
        if (!alive) return
        if (!aiErr && Array.isArray(aiRows)) {
          const mapped = {}
          for (const proj of aiRows) {
            if (proj.sale_id) mapped[proj.sale_id] = proj
          }
          setAiBySale(mapped)
        }
      } else {
        setAiBySale({})
      }
    }
    load()
    const timer = setInterval(load, 30000)
    return () => { alive = false; clearInterval(timer) }
  }, [version, admin, userId])

  async function act(o, action, form) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'pay') return await pay(o.id)
      const cents = form ? Math.round(Number(form.get('amount')) * 100) : o.amount
      const { error } = await supabase.rpc('decide_sale', {
        rid: o.id,
        action,
        cents,
        terms: form?.get('terms') || null
      })
      if (error) throw new Error('A proposta não foi alterada. Confira os dados e atualize o pedido.')
      refresh(v => v + 1)
    } catch (err) {
      setMessage(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sales">
      <div className="sales-head">
        <div className="sales-head-title">
          <h2>{admin ? 'Pedidos e orçamentos' : 'Meus pedidos'}</h2>
          {rows && <span className="sales-count">{rows.length}</span>}
        </div>
        <button
          type="button"
          className="sales-btn-ghost"
          onClick={() => { setMessage(''); refresh(v => v + 1) }}
        >
          Atualizar
        </button>
      </div>

      {message && <p className="sales-alert" role="status">{message}</p>}
      {!rows && !message && <p className="sales-loading">Consultando pedidos…</p>}

      {rows?.length === 0 && (
        <div className="sales-empty">
          <p>Nenhum pedido registrado ainda.</p>
          {!admin && <a href="/sites-premium" className="sales-btn-ghost">Explorar vitrine ↗</a>}
        </div>
      )}

      <div className="sales-list">
        {rows?.map(o => (
          <article key={o.id} className="sales-card">
            <div className="sales-card-top">
              <span className="sales-meta">
                {new Date(o.created_at).toLocaleDateString('pt-BR')} · #{o.id.slice(0, 8)}
              </span>
              <span className={'sales-badge is-' + o.state}>
                {labels[o.state] || o.state}
              </span>
            </div>

            <div className="sales-card-body">
              <h3>{o.title}</h3>
              {admin && <p className="sales-customer">{o.customer}</p>}
              {o.brief && <p className="sales-brief">{o.brief}</p>}
              {aiBySale[o.id] && (
                <div className="ai-linked-box">
                  <div>
                    <span>Site criado na IA</span>
                    <strong>{aiBySale[o.id].title}</strong>
                  </div>
                  <div className="ai-linked-actions">
                    <button
                      type="button"
                      className="ai-tool-btn is-accent"
                      onClick={() => setPreviewProject(aiBySale[o.id])}
                    >
                      Ver prévia do site IA
                    </button>
                    <button
                      type="button"
                      className="ai-tool-btn"
                      onClick={() => downloadHtmlFile(aiBySale[o.id].html, aiBySale[o.id].title)}
                    >
                      Baixar HTML
                    </button>
                  </div>
                </div>
              )}
              {o.proposal && (
                <div className="sales-proposal">
                  <span>Proposta</span>
                  <p>{o.proposal}</p>
                </div>
              )}
            </div>

            {admin && o.state === 'requested' && (
              <form
                className="sales-quote-form"
                onSubmit={e => { e.preventDefault(); act(o, 'quote', new FormData(e.currentTarget)) }}
              >
                <label>
                  Preço em reais
                  <input required type="number" name="amount" min="1" max="999999.99" step="0.01" placeholder="Ex.: 1500.00" />
                </label>
                <label>
                  Escopo e prazo
                  <textarea name="terms" required minLength={5} maxLength={2000} placeholder="Descreva entregas e prazo estimado…" />
                </label>
                <button className="sales-btn-primary" disabled={busy}>Enviar proposta</button>
              </form>
            )}

            <div className="sales-card-foot">
              <div className="sales-amount">
                {o.amount ? (
                  <>
                    <small>Valor</small>
                    <strong>{money(o.amount / 100)}</strong>
                  </>
                ) : (
                  <span className="sales-amount-tbd">Aguardando orçamento</span>
                )}
              </div>

              <div className="sales-actions">
                {!admin && o.state === 'quoted' && (
                  <>
                    <button
                      type="button"
                      className="sales-btn-ghost"
                      disabled={busy}
                      onClick={() => act(o, 'decline')}
                    >
                      Recusar
                    </button>
                    <button
                      type="button"
                      className="sales-btn-primary"
                      disabled={busy}
                      onClick={() => act(o, 'accept')}
                    >
                      Aprovar orçamento
                    </button>
                  </>
                )}

                {!admin && o.state === 'pending' && (
                  ready ? (
                    <button
                      type="button"
                      className="sales-btn-primary"
                      disabled={busy}
                      onClick={() => act(o, 'pay')}
                    >
                      {busy ? 'Abrindo Stripe…' : 'Pagar com Pix ou cartão ↗'}
                    </button>
                  ) : (
                    <a
                      className="sales-btn-ghost"
                      href={whatsappUrl(data.loja.whatsapp, 'Olá! Gostaria de consultar o pedido ' + o.id)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Consultar via WhatsApp ↗
                    </a>
                  )
                )}
              </div>
            </div>
          </article>
        ))}
      </div>

      {previewProject && (
        <AiPreviewModal
          project={previewProject}
          showCustomer={admin}
          onClose={() => setPreviewProject(null)}
        />
      )}
    </section>
  )
}

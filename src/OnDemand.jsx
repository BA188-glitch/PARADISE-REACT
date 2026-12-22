import { supabase } from './supabase'

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './OnDemand.css'

export default function OnDemand() {
  const navigate = useNavigate()
  const [descricao, setDescricao] = useState(()=>sessionStorage.getItem('paradise-brief')||'')
  const [busy,setBusy]=useState(false)
  const [mensagem, setMensagem] = useState('')

  async function handleCriarSite(e) {
    e.preventDefault()
    if(descricao.trim().length<10) return setMensagem('Descreva sua ideia em pelo menos 10 caracteres.')
    setBusy(true)
    try {
      const {data:{user}}=await supabase.auth.getUser()
      if(!user){sessionStorage.setItem('paradise-brief',descricao);navigate('/login?orcamento=1');return}
      const key='quote-'+user.id
      const old=JSON.parse(sessionStorage.getItem(key)||'null')
      const rid=old?.details===descricao?old.rid:crypto.randomUUID()
      sessionStorage.setItem(key,JSON.stringify({rid,details:descricao}))
      const {error}=await supabase.rpc('open_sale',{rid,sku:null,details:descricao.trim(),expected:null})
      if(error)throw error
      sessionStorage.removeItem(key);sessionStorage.removeItem('paradise-brief');navigate('/minha-conta')
    } catch {setMensagem('Não foi possível registrar seu orçamento. Guarde o texto e tente novamente.')}
    finally {setBusy(false)}
  }

  return (
    <main className="ondemand">
      <header className="ondemand-header">
        <button
          className="ondemand-logo"
          onClick={() => navigate('/')}
        >
          PARADISE<span>.</span>
        </button>

        <span className="ondemand-badge">
          BRIEFING DO PROJETO
        </span>

        <button
          className="ondemand-back"
          onClick={() => navigate('/')}
        >
          Voltar ao início
        </button>
      </header>

      <section className="ondemand-hero">
        <div className="ondemand-label">
          <span className="ondemand-dot" />
          SUA IDEIA GANHA VIDA
        </div>

        <h1>
          Seu próximo projeto começa
          <span> com uma ideia.</span>
        </h1>

        <p className="ondemand-subtitle">
          Descreva o site que você imagina e solicite um orçamento sem compromisso.
          Inclua objetivos, páginas e referências para conversar com a equipe.
        </p>

        <form
          className="ondemand-prompt"
          onSubmit={handleCriarSite}
        >
          <label htmlFor="descricao-site">
            O que vamos criar hoje?
          </label>

          <textarea
            id="descricao-site"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Ex.: Quero um site moderno para minha barbearia, com preços, galeria de cortes, localização e agendamento pelo WhatsApp..."
            rows={5}
            maxLength={3000}
          />

          <div className="ondemand-prompt-footer">
            <span>{descricao.length}/3000 caracteres</span>

            <button
              type="submit"
              disabled={busy||!descricao.trim()}
            >
              {busy?'Enviando…':'Solicitar orçamento ↗'}
            </button>
          </div>
        </form>
        {mensagem && <p role="status" className="ondemand-subtitle">{mensagem}</p>}

        <div className="ondemand-suggestions">
          <span>Precisa de inspiração?</span>

          {[
            'Site para barbearia',
            'Loja virtual',
            'Portfólio profissional',
            'Site para restaurante',
          ].map((sugestao) => (
            <button
              key={sugestao}
              type="button"
              onClick={() =>
                setDescricao(
                  `Quero criar ${sugestao.toLowerCase()}, com visual moderno, adaptado para celulares e informações fáceis de atualizar.`
                )
              }
            >
              {sugestao}
            </button>
          ))}
        </div>

        <div className="ondemand-features">
          <div>
            <span>✦</span>
            <p>Ideias organizadas</p>
          </div>

          <div>
            <span>◈</span>
            <p>Projetos personalizados</p>
          </div>

          <div>
            <span>↗</span>
            <p>Preparado para evoluir</p>
          </div>
        </div>
      </section>

      <footer className="ondemand-footer">
        <span>PARADISE © 2026</span>
        <span>Transformando ideias em projetos.</span>
      </footer>
    </main>
  )
}


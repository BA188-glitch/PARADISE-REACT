import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from './supabase'
import {
  INSPIRATION_TEMPLATES,
  QUICK_REFINEMENTS,
  STYLE_PRESETS,
  buildQuoteBrief,
  downloadHtmlFile,
  extractHtmlTitle,
  withPreviewCsp,
} from './ai-builder-core'
import './OnDemand.css'

const DRAFT_KEY = 'paradise-ai-draft'
const BRIEF_KEY = 'paradise-brief'
const PROVIDER_LABELS = {
  gemini: 'Rápido · Gemini',
  anthropic: 'Editorial · Claude',
}

function readInitialDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed
    }
  } catch {
    // Ignore malformed draft in sessionStorage.
  }
  const legacyBrief = sessionStorage.getItem(BRIEF_KEY) || ''
  return {
    businessName: '',
    prompt: legacyBrief,
    style: 'auto',
  }
}

function isMissingProjectsSchema(error) {
  const msg = String(error?.message || '')
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    error?.code === 'PGRST202' ||
    error?.code === '42883' ||
    /ai_projects|save_ai_project|link_ai_project_sale/i.test(msg)
  )
}

function parseSseChunk(buffer, onEvent) {
  const blocks = buffer.split('\n\n')
  const rest = blocks.pop() || ''
  for (const block of blocks) {
    if (!block.trim()) continue
    let eventName = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) continue
    try {
      const payload = JSON.parse(dataLines.join('\n'))
      onEvent(eventName, payload)
    } catch {
      // Ignore malformed SSE payload.
    }
  }
  return rest
}

function getBuildSteps(raw) {
  const text = String(raw || '')
  return [
    { label: 'Estrutura HTML5', done: /<!doctype\s+html|<html\b/i.test(text) },
    { label: 'Design & CSS', done: /<style\b/i.test(text) },
    { label: 'Seções e conteúdo', done: /<body\b/i.test(text) },
    { label: 'Interatividade JS', done: /<script\b/i.test(text) },
    { label: 'Finalizando documento', done: /<\/html>/i.test(text) },
  ]
}

export default function OnDemand() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const initial = readInitialDraft()

  const [user, setUser] = useState(null)
  const [authLoaded, setAuthLoaded] = useState(false)
  const [aiStatus, setAiStatus] = useState({
    checked: false,
    ready: false,
    gateway: false,
    providers: [],
    defaultProvider: null,
  })
  const [provider, setProvider] = useState('')

  const [businessName, setBusinessName] = useState(initial.businessName || '')
  const [descricao, setDescricao] = useState(initial.prompt || '')
  const [style, setStyle] = useState(initial.style || 'auto')

  const [savedProjects, setSavedProjects] = useState([])
  const [missingTable, setMissingTable] = useState(false)

  const [projectId, setProjectId] = useState('')
  const [title, setTitle] = useState('Site On-Demand')
  const [html, setHtml] = useState('')
  const [history, setHistory] = useState([])
  const [versions, setVersions] = useState([])
  const [modelUsed, setModelUsed] = useState('')
  const [saleId, setSaleId] = useState('')
  const [saveState, setSaveState] = useState('idle')

  const [streaming, setStreaming] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [streamMeta, setStreamMeta] = useState(null)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [quota, setQuota] = useState(null)
  const abortRef = useRef(null)
  const streamCodeRef = useRef(null)

  const [refinement, setRefinement] = useState('')
  const [viewport, setViewport] = useState('desktop')
  const [viewMode, setViewMode] = useState('preview')
  const [fullscreen, setFullscreen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busyQuote, setBusyQuote] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')

  const studioActive = streaming || Boolean(html)
  const requestedProjectId = searchParams.get('projeto') || ''

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/ai-site-builder', { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (controller.signal.aborted) return
        setAiStatus({
          checked: true,
          ready: data.ready === true,
          gateway: data.gateway === true,
          providers: Array.isArray(data.providers) ? data.providers : [],
          defaultProvider: data.defaultProvider || null,
        })
        setProvider((current) =>
          current && Array.isArray(data.providers) && data.providers.includes(current)
            ? current
            : data.defaultProvider || ''
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAiStatus({
            checked: true,
            ready: false,
            gateway: false,
            providers: [],
            defaultProvider: null,
          })
        }
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    let alive = true
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!alive) return
        setUser(data?.user || null)
        setAuthLoaded(true)
      })
      .catch(() => {
        if (alive) setAuthLoaded(true)
      })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return
      const nextUser = session?.user || null
      setUser(nextUser)
      if (!nextUser) setSavedProjects([])
      setAuthLoaded(true)
    })

    return () => {
      alive = false
      listener?.subscription?.unsubscribe()
    }
  }, [])

  const loadUserProjects = useCallback(async (uid) => {
    if (!uid) {
      setSavedProjects([])
      return
    }
    const { data, error } = await supabase
      .from('ai_projects')
      .select('id,title,style,updated_at,sale_id')
      .eq('owner_id', uid)
      .order('updated_at', { ascending: false })
      .limit(25)

    if (error) {
      if (isMissingProjectsSchema(error)) {
        setMissingTable(true)
        setSavedProjects([])
      }
      return
    }
    setMissingTable(false)
    setSavedProjects(data || [])
  }, [])

  const openSavedProject = useCallback(async (id) => {
    if (!id) return
    setErro('')
    setMensagem('')
    const { data, error } = await supabase
      .from('ai_projects')
      .select('id,title,prompt,style,model,html,history,sale_id,updated_at')
      .eq('id', id)
      .single()

    if (error) {
      if (isMissingProjectsSchema(error)) {
        setMissingTable(true)
      } else {
        setErro('Não foi possível abrir esse projeto salvo.')
      }
      return
    }

    const loadedHistory = Array.isArray(data.history) ? data.history : []
    setProjectId(data.id)
    setTitle(data.title || 'Site On-Demand')
    setBusinessName(data.title || '')
    setDescricao(data.prompt || '')
    setStyle(data.style || 'auto')
    setModelUsed(data.model || '')
    setHtml(data.html || '')
    setHistory(loadedHistory)
    setSaleId(data.sale_id || '')
    setVersions([
      {
        id: 'loaded',
        label: 'Versão salva',
        html: data.html || '',
        title: data.title || 'Site On-Demand',
      },
    ])
    setSaveState('saved')
    setViewMode('preview')
    setMensagem('Projeto carregado da sua conta.')
  }, [])

  useEffect(() => {
    const uid = user?.id
    if (!uid) return
    let alive = true
    supabase
      .from('ai_projects')
      .select('id,title,style,updated_at,sale_id')
      .eq('owner_id', uid)
      .order('updated_at', { ascending: false })
      .limit(25)
      .then(({ data, error }) => {
        if (!alive) return
        if (error) {
          if (isMissingProjectsSchema(error)) {
            setMissingTable(true)
            setSavedProjects([])
          }
          return
        }
        setMissingTable(false)
        setSavedProjects(data || [])
      })
    return () => {
      alive = false
    }
  }, [user?.id])

  useEffect(() => {
    if (!user?.id || !requestedProjectId) return
    if (requestedProjectId === projectId) return
    let alive = true
    supabase
      .from('ai_projects')
      .select('id,title,prompt,style,model,html,history,sale_id,updated_at')
      .eq('id', requestedProjectId)
      .single()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) {
          if (isMissingProjectsSchema(error)) {
            setMissingTable(true)
          } else {
            setErro('Não foi possível abrir esse projeto salvo.')
          }
          return
        }
        const loadedHistory = Array.isArray(data.history) ? data.history : []
        setErro('')
        setProjectId(data.id)
        setTitle(data.title || 'Site On-Demand')
        setBusinessName(data.title || '')
        setDescricao(data.prompt || '')
        setStyle(data.style || 'auto')
        setModelUsed(data.model || '')
        setHtml(data.html || '')
        setHistory(loadedHistory)
        setSaleId(data.sale_id || '')
        setVersions([
          {
            id: 'loaded',
            label: 'Versão salva',
            html: data.html || '',
            title: data.title || 'Site On-Demand',
          },
        ])
        setSaveState('saved')
        setViewMode('preview')
        setMensagem('Projeto carregado da sua conta.')
      })
    return () => {
      alive = false
    }
  }, [user?.id, requestedProjectId, projectId])

  useEffect(() => {
    if (!html && descricao) {
      try {
        sessionStorage.setItem(BRIEF_KEY, descricao)
        sessionStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ businessName, prompt: descricao, style })
        )
      } catch {
        // Ignore storage quota errors.
      }
    }
  }, [businessName, descricao, style, html])

  useEffect(() => {
    if (!streaming || !streamCodeRef.current) return
    streamCodeRef.current.scrollTop = streamCodeRef.current.scrollHeight
  }, [streaming, streamText])

  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e) => {
      if (e.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  async function persistProject({
    targetId = projectId,
    targetTitle = title,
    targetPrompt = descricao,
    targetStyle = style,
    targetModel = modelUsed,
    targetHtml = html,
    targetHistory = history,
  } = {}) {
    if (!user?.id || !targetHtml) return null
    setSaveState('saving')

    const cleanHistory = (Array.isArray(targetHistory) ? targetHistory : [])
      .slice(-40)
      .map((item) => ({
        instruction: String(item?.instruction || item || '').trim().slice(0, 1200),
        createdAt: item?.createdAt || new Date().toISOString(),
      }))
      .filter((item) => item.instruction.length > 0)

    const { data, error } = await supabase.rpc('save_ai_project', {
      p_id: targetId || null,
      p_title: (targetTitle || 'Site On-Demand').trim().slice(0, 140),
      p_prompt: (targetPrompt || '').trim().slice(0, 3000),
      p_style: targetStyle || 'auto',
      p_model: (targetModel || '').slice(0, 100),
      p_html: targetHtml,
      p_history: cleanHistory,
    })

    if (error) {
      if (isMissingProjectsSchema(error)) {
        setMissingTable(true)
        setSaveState('local-only')
        return null
      }
      setSaveState('error')
      if (/project_limit/i.test(String(error.message || ''))) {
        setErro(
          'Você atingiu o limite de 25 projetos salvos. Exclua um projeto antigo em Minha conta.'
        )
      } else {
        setErro('O site foi gerado, mas não foi possível salvar na nuvem agora.')
      }
      return null
    }

    setProjectId(data.id)
    setSaveState('saved')
    setSaleId(data.sale_id || '')
    setSearchParams({ projeto: data.id }, { replace: true })
    loadUserProjects(user.id)
    return data
  }

  function stashDraftAndLogin() {
    try {
      sessionStorage.setItem(BRIEF_KEY, descricao)
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ businessName, prompt: descricao, style })
      )
    } catch {
      // Ignore storage errors.
    }
    navigate('/login?orcamento=1')
  }

  async function runGeneration(mode, promptText) {
    const trimmed = String(promptText || '').trim()
    if (mode === 'create' && trimmed.length < 10) {
      setErro('Descreva sua ideia com pelo menos 10 caracteres.')
      return
    }
    if (mode === 'refine' && trimmed.length < 3) {
      setErro('Descreva o ajuste que deseja fazer (mínimo 3 caracteres).')
      return
    }

    setErro('')
    setMensagem('')

    const { data: sessionData } = await supabase.auth.getSession()
    const session = sessionData?.session
    if (!session?.access_token || !session?.user) {
      stashDraftAndLogin()
      return
    }

    if (!aiStatus.ready) {
      setErro(
        'A IA ainda não está ativa neste ambiente. Você ainda pode enviar seu briefing para orçamento manual.'
      )
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setStreaming(true)
    setStreamText('')
    setStreamMeta(null)
    setElapsedSec(0)
    setViewMode('preview')

    try {
      const response = await fetch('/api/ai-site-builder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          mode,
          prompt: trimmed,
          businessName: businessName.trim(),
          style,
          provider: provider || undefined,
          currentHtml: mode === 'refine' ? html : undefined,
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}))
        setErro(
          errBody.error ||
            'Não foi possível iniciar a geração com a IA. Tente novamente.'
        )
        return
      }

      if (!response.body) {
        setErro('Resposta em streaming indisponível neste navegador.')
        return
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let finished = false
      let donePayload = null
      let streamError = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        buffer = parseSseChunk(buffer, (eventName, payload) => {
          if (eventName === 'meta') {
            setStreamMeta(payload)
            if (payload?.quota) setQuota(payload.quota)
          } else if (eventName === 'ping') {
            setElapsedSec(Math.max(1, Math.round((payload?.elapsedMs || 0) / 1000)))
          } else if (eventName === 'chunk') {
            const delta = typeof payload?.text === 'string' ? payload.text : ''
            if (delta) setStreamText((prev) => prev + delta)
          } else if (eventName === 'done') {
            finished = true
            donePayload = payload
          } else if (eventName === 'error') {
            streamError =
              payload?.message || 'Ocorreu uma falha durante a geração do site.'
          }
        })
      }

      if (buffer.trim()) {
        parseSseChunk(`${buffer}\n\n`, (eventName, payload) => {
          if (eventName === 'done') {
            finished = true
            donePayload = payload
          } else if (eventName === 'error') {
            streamError =
              payload?.message || 'Ocorreu uma falha durante a geração do site.'
          }
        })
      }

      if (streamError) {
        setErro(streamError)
        return
      }

      if (!finished || !donePayload?.html) {
        setErro('A geração foi interrompida antes de finalizar o HTML.')
        return
      }

      const nextHtml = donePayload.html
      const nextTitle =
        mode === 'create'
          ? businessName.trim() ||
            donePayload.title ||
            extractHtmlTitle(nextHtml, 'Site On-Demand')
          : title || donePayload.title || extractHtmlTitle(nextHtml, 'Site On-Demand')
      const nextModel = donePayload.model || streamMeta?.model || ''
      const nextHistory =
        mode === 'refine'
          ? [
              ...history,
              {
                instruction: trimmed,
                createdAt: new Date().toISOString(),
              },
            ]
          : []

      setHtml(nextHtml)
      setTitle(nextTitle)
      setModelUsed(nextModel)
      setHistory(nextHistory)
      if (donePayload.quota) setQuota(donePayload.quota)
      setVersions((prev) => [
        ...prev.slice(-7),
        {
          id: crypto.randomUUID(),
          label:
            mode === 'create'
              ? 'Versão inicial'
              : `Ajuste #${nextHistory.length}: ${trimmed.slice(0, 32)}${
                  trimmed.length > 32 ? '…' : ''
                }`,
          html: nextHtml,
          title: nextTitle,
        },
      ])
      if (mode === 'refine') setRefinement('')
      setSaveState('dirty')
      setMensagem(
        mode === 'create'
          ? 'Site criado! Use o painel ao lado para refinar detalhes ou solicitar orçamento.'
          : 'Ajuste aplicado com sucesso!'
      )

      await persistProject({
        targetId: mode === 'create' ? '' : projectId,
        targetTitle: nextTitle,
        targetPrompt: mode === 'create' ? trimmed : descricao,
        targetStyle: style,
        targetModel: nextModel,
        targetHtml: nextHtml,
        targetHistory: nextHistory,
      })
    } catch (err) {
      if (err?.name === 'AbortError') {
        setMensagem('Geração cancelada.')
      } else {
        setErro('A conexão com a IA foi interrompida antes de finalizar. Tente novamente ou troque o Motor de IA (Gemini / Claude).')
      }
    } finally {
      abortRef.current = null
      setStreaming(false)
    }
  }

  function handleResetStudio() {
    abortRef.current?.abort()
    setProjectId('')
    setTitle('Site On-Demand')
    setHtml('')
    setHistory([])
    setVersions([])
    setModelUsed('')
    setSaleId('')
    setSaveState('idle')
    setStreamText('')
    setRefinement('')
    setMensagem('')
    setErro('')
    setFullscreen(false)
    setSearchParams({}, { replace: true })
  }

  function handleRestoreVersion(version) {
    setHtml(version.html)
    setTitle(version.title)
    setSaveState('dirty')
    setMensagem(`Versão restaurada: ${version.label}`)
  }

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(html)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  async function handleSolicitarOrcamento(e) {
    if (e) e.preventDefault()
    setErro('')
    setMensagem('')

    const sourcePrompt = descricao.trim()
    if (sourcePrompt.length < 10) {
      setErro('Descreva sua ideia em pelo menos 10 caracteres.')
      return
    }

    setBusyQuote(true)
    try {
      const {
        data: { user: activeUser },
      } = await supabase.auth.getUser()
      if (!activeUser) {
        stashDraftAndLogin()
        return
      }

      let linkedProjectId = projectId
      if (html && (!linkedProjectId || saveState === 'dirty' || saveState === 'error')) {
        const saved = await persistProject()
        if (saved?.id) linkedProjectId = saved.id
      }

      const details = html
        ? buildQuoteBrief({
            title,
            prompt: sourcePrompt,
            style,
            history,
            projectId: linkedProjectId,
          })
        : sourcePrompt

      const key = `quote-${activeUser.id}`
      const old = JSON.parse(sessionStorage.getItem(key) || 'null')
      const rid = old?.details === details ? old.rid : crypto.randomUUID()
      sessionStorage.setItem(key, JSON.stringify({ rid, details }))

      const { error: saleError } = await supabase.rpc('open_sale', {
        rid,
        sku: null,
        details,
        expected: null,
      })
      if (saleError) throw saleError

      if (linkedProjectId) {
        const { error: linkError } = await supabase.rpc('link_ai_project_sale', {
          p_project_id: linkedProjectId,
          p_sale_id: rid,
        })
        if (!linkError) {
          setSaleId(rid)
        } else if (!isMissingProjectsSchema(linkError)) {
          console.error('link_ai_project_sale error:', linkError.message)
        }
      }

      sessionStorage.removeItem(key)
      sessionStorage.removeItem(BRIEF_KEY)
      sessionStorage.removeItem(DRAFT_KEY)
      navigate('/minha-conta')
    } catch {
      setErro('Não foi possível registrar seu orçamento. Guarde o texto e tente novamente.')
    } finally {
      setBusyQuote(false)
    }
  }

  const buildSteps = getBuildSteps(streamText)

  const saveLabel =
    saveState === 'saving'
      ? 'Salvando…'
      : saveState === 'saved'
        ? 'Salvo na nuvem'
        : saveState === 'dirty'
          ? 'Alterações pendentes'
          : saveState === 'local-only'
            ? 'Modo local (migração pendente)'
            : saveState === 'error'
              ? 'Falha ao salvar'
              : ''

  return (
    <main className={`ondemand ${studioActive ? 'is-studio' : ''} ${fullscreen ? 'is-fullscreen' : ''}`}>
      <header className="ondemand-header">
        <button
          type="button"
          className="ondemand-logo"
          onClick={() => navigate('/')}
        >
          PARADISE<span>.</span>
        </button>

        <span className="ondemand-badge">
          {studioActive ? 'AI STUDIO · ON-DEMAND' : 'CONSTRUTOR DE SITES COM IA'}
        </span>

        <div className="ondemand-header-actions">
          {user && (
            <button
              type="button"
              className="ondemand-back"
              onClick={() => navigate('/minha-conta')}
            >
              Minha conta
            </button>
          )}
          <button
            type="button"
            className="ondemand-back"
            onClick={() => navigate('/')}
          >
            Voltar ao início
          </button>
        </div>
      </header>

      {!studioActive ? (
        <section className="ondemand-hero">
          <div className="ondemand-label">
            <span className="ondemand-dot" />
            PARADISE AI STUDIO
          </div>

          <h1>
            Crie seu site em segundos
            <span> com inteligência artificial.</span>
          </h1>

          <p className="ondemand-subtitle">
            Descreva o site que você imagina. A IA gera a prévia completa em tempo real
            para você testar no desktop e no celular, ajustar por texto, baixar o HTML
            ou enviar direto para orçamento profissional.
          </p>

          {aiStatus.checked && !aiStatus.ready && (
            <div className="ai-banner is-warn" role="status">
              <strong>IA aguardando ativação neste ambiente.</strong> Faça um deploy em
              produção na Netlify (AI Gateway) ou configure <code>GEMINI_API_KEY</code>{' '}
              / <code>ANTHROPIC_API_KEY</code>. Enquanto isso, você pode enviar o
              briefing para orçamento manual.
            </div>
          )}

          {authLoaded && !user && (
            <div className="ai-banner" role="status">
              <span>
                Para gerar sites com IA e salvar seus projetos, entre em uma conta com
                e-mail confirmado.
              </span>
              <div className="ai-banner-links">
                <button
                  type="button"
                  className="ai-inline-cta"
                  onClick={stashDraftAndLogin}
                >
                  Entrar ↗
                </button>
                <a href="/criar-conta" className="ai-inline-link">
                  Criar conta
                </a>
              </div>
            </div>
          )}

          <form
            className="ondemand-prompt"
            onSubmit={(e) => {
              e.preventDefault()
              runGeneration('create', descricao)
            }}
          >
            <div className="ondemand-form-top">
              <div className="ondemand-field">
                <label htmlFor="nome-marca">Nome da marca / projeto (opcional)</label>
                <input
                  id="nome-marca"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Ex.: Barbearia Navalha, Clínica Aura…"
                  maxLength={120}
                />
              </div>

              {aiStatus.providers.length > 1 && (
                <div className="ondemand-field">
                  <label htmlFor="motor-ia">Motor de IA</label>
                  <select
                    id="motor-ia"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                  >
                    {aiStatus.providers.map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_LABELS[p] || p}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <label htmlFor="descricao-site">O que vamos criar hoje?</label>

            <textarea
              id="descricao-site"
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              placeholder="Ex.: Quero um site moderno para minha barbearia, com preços, galeria visual, depoimentos, horários, localização e agendamento pelo WhatsApp..."
              rows={5}
              maxLength={3000}
            />

            <div className="ondemand-style-picker">
              <span className="ondemand-style-label">Direção visual</span>
              <div className="ondemand-style-grid" role="radiogroup" aria-label="Estilo visual do site">
                {STYLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={style === preset.id}
                    className={`ondemand-style-card ${style === preset.id ? 'is-active' : ''}`}
                    onClick={() => setStyle(preset.id)}
                  >
                    <span className="ondemand-swatches" aria-hidden="true">
                      {preset.swatches.map((hex) => (
                        <i key={hex} style={{ background: hex }} />
                      ))}
                    </span>
                    <strong>{preset.label}</strong>
                  </button>
                ))}
              </div>
            </div>

            <div className="ondemand-prompt-footer">
              <span>{descricao.length}/3000 caracteres</span>

              <div className="ondemand-submit-group">
                <button
                  type="button"
                  className="ondemand-btn-secondary"
                  disabled={busyQuote || !descricao.trim()}
                  onClick={handleSolicitarOrcamento}
                >
                  {busyQuote ? 'Enviando…' : 'Enviar apenas briefing ↗'}
                </button>
                <button
                  type="submit"
                  className="ondemand-btn-primary"
                  disabled={streaming || !descricao.trim()}
                >
                  Gerar site com IA ✦
                </button>
              </div>
            </div>
          </form>

          {erro && (
            <p role="alert" className="ondemand-feedback is-error">
              {erro}
            </p>
          )}
          {mensagem && (
            <p role="status" className="ondemand-feedback">
              {mensagem}
            </p>
          )}

          {savedProjects.length > 0 && (
            <div className="ondemand-saved-strip">
              <span>Continuar projeto salvo:</span>
              <div className="ondemand-saved-chips">
                {savedProjects.slice(0, 6).map((proj) => (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => openSavedProject(proj.id)}
                  >
                    {proj.title} ↗
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="ondemand-suggestions">
            <span>Precisa de inspiração?</span>
            {INSPIRATION_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => {
                  setBusinessName(tpl.brand)
                  setStyle(tpl.style)
                  setDescricao(tpl.prompt)
                  setErro('')
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <div className="ondemand-features">
            <div>
              <span>✦</span>
              <p>Geração ao vivo</p>
            </div>
            <div>
              <span>◈</span>
              <p>Prévia desktop e mobile</p>
            </div>
            <div>
              <span>↗</span>
              <p>Exportação HTML e orçamento</p>
            </div>
          </div>
        </section>
      ) : (
        <section className="ai-studio">
          <aside className="ai-sidebar" aria-label="Copiloto de criação IA">
            <div className="ai-sidebar-top">
              <div className="ai-sidebar-row">
                <button
                  type="button"
                  className="ai-tool-btn"
                  onClick={handleResetStudio}
                >
                  + Novo site
                </button>

                {savedProjects.length > 0 && (
                  <select
                    aria-label="Trocar de projeto salvo"
                    className="ai-project-select"
                    value={projectId}
                    onChange={(e) => {
                      if (e.target.value) openSavedProject(e.target.value)
                    }}
                  >
                    <option value="">Projetos salvos…</option>
                    {savedProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <label className="ai-title-field">
                <span>Título do projeto</span>
                <input
                  type="text"
                  value={title}
                  maxLength={140}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    if (html) setSaveState('dirty')
                  }}
                />
              </label>

              <div className="ai-status-pills">
                {saveLabel && (
                  <span className={`ai-pill is-${saveState}`}>{saveLabel}</span>
                )}
                {saleId && (
                  <span className="ai-pill is-quoted">Orçamento enviado</span>
                )}
                {quota && (
                  <span className="ai-pill">
                    {quota.remaining}/{quota.limit} gerações nesta hora
                  </span>
                )}
              </div>
            </div>

            {missingTable && (
              <div className="ai-banner is-warn is-compact">
                Execute a migração <code>202612260001_ai_projects.sql</code> no Supabase
                para salvar projetos na nuvem.
              </div>
            )}

            {erro && (
              <p role="alert" className="ondemand-feedback is-error is-compact">
                {erro}
              </p>
            )}
            {mensagem && (
              <p role="status" className="ondemand-feedback is-compact">
                {mensagem}
              </p>
            )}

            <div className="ai-sidebar-scroll">
              <div className="ai-brief-box">
                <span>Ideia inicial</span>
                <p>{descricao}</p>
              </div>

              {history.length > 0 && (
                <div className="ai-history-box">
                  <span>Ajustes aplicados ({history.length})</span>
                  <ol>
                    {history.map((item, idx) => (
                      <li key={`${item.createdAt || idx}-${idx}`}>
                        {item.instruction || item}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {versions.length > 1 && (
                <div className="ai-versions-box">
                  <span>Histórico desta sessão</span>
                  <div className="ai-version-list">
                    {versions.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        disabled={streaming}
                        onClick={() => handleRestoreVersion(v)}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <form
              className="ai-refine-form"
              onSubmit={(e) => {
                e.preventDefault()
                runGeneration('refine', refinement)
              }}
            >
              <label htmlFor="refinar-site">Pedir ajuste à IA</label>
              <textarea
                id="refinar-site"
                rows={3}
                maxLength={2000}
                disabled={streaming}
                value={refinement}
                onChange={(e) => setRefinement(e.target.value)}
                placeholder="Ex.: Deixe o hero mais minimalista, adicione seção de preços e troque os botões para roxo..."
              />

              <div className="ai-quick-chips">
                {QUICK_REFINEMENTS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={streaming}
                    onClick={() => setRefinement(chip)}
                  >
                    {chip.length > 34 ? `${chip.slice(0, 32)}…` : chip}
                  </button>
                ))}
              </div>

              {aiStatus.providers.length > 1 && (
                <select
                  aria-label="Motor de IA para refinamento"
                  className="ai-provider-mini"
                  disabled={streaming}
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                >
                  {aiStatus.providers.map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABELS[p] || p}
                    </option>
                  ))}
                </select>
              )}

              <div className="ai-refine-actions">
                {streaming ? (
                  <button
                    type="button"
                    className="ondemand-btn-secondary"
                    onClick={() => abortRef.current?.abort()}
                  >
                    Cancelar geração
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="ondemand-btn-primary"
                    disabled={!html || refinement.trim().length < 3}
                  >
                    Aplicar ajuste ✦
                  </button>
                )}
              </div>
            </form>

            <div className="ai-sidebar-actions">
              <button
                type="button"
                className="ai-tool-btn"
                disabled={streaming || !html || !user}
                onClick={() => persistProject()}
              >
                {saveState === 'saving' ? 'Salvando…' : 'Salvar'}
              </button>
              <button
                type="button"
                className="ai-tool-btn"
                disabled={streaming || !html}
                onClick={() => downloadHtmlFile(html, title)}
              >
                Baixar HTML
              </button>
              <button
                type="button"
                className="ai-tool-btn is-accent"
                disabled={streaming || busyQuote || !html}
                onClick={handleSolicitarOrcamento}
              >
                {busyQuote ? 'Enviando…' : 'Solicitar orçamento ↗'}
              </button>
            </div>
          </aside>

          <div className="ai-stage">
            <div className="ai-stage-toolbar">
              <div className="ai-browser-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>

              <div className="ai-stage-info">
                <strong>{streaming ? 'Construindo seu site…' : title}</strong>
                <span>
                  {streaming
                    ? `${streamMeta?.model || modelUsed || 'IA'} · ${streamText.length.toLocaleString('pt-BR')} chars`
                    : `${modelUsed || 'HTML5'} · ${Math.round(html.length / 1024)} KB`}
                </span>
              </div>

              <div className="ai-stage-controls">
                {!streaming && viewMode === 'preview' && (
                  <div className="ai-seg" role="group" aria-label="Tamanho da tela">
                    {['desktop', 'tablet', 'mobile'].map((vp) => (
                      <button
                        key={vp}
                        type="button"
                        aria-pressed={viewport === vp}
                        onClick={() => setViewport(vp)}
                      >
                        {vp === 'desktop'
                          ? 'Desktop'
                          : vp === 'tablet'
                            ? 'Tablet'
                            : 'Mobile'}
                      </button>
                    ))}
                  </div>
                )}

                {!streaming && (
                  <button
                    type="button"
                    className="ai-tool-btn"
                    aria-pressed={viewMode === 'code'}
                    onClick={() =>
                      setViewMode((m) => (m === 'preview' ? 'code' : 'preview'))
                    }
                  >
                    {viewMode === 'code' ? 'Prévia' : 'Código'}
                  </button>
                )}

                <button
                  type="button"
                  className="ai-tool-btn"
                  aria-pressed={fullscreen}
                  onClick={() => setFullscreen((f) => !f)}
                >
                  {fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
                </button>
              </div>
            </div>

            <div className="ai-stage-body">
              {streaming ? (
                <div className="ai-stream-panel">
                  <div className="ai-stream-header">
                    <span className="ai-pulse-dot" />
                    <div>
                      <strong>A IA está escrevendo seu site em tempo real</strong>
                      <small>
                        {streamMeta?.fallback && streamMeta?.provider
                          ? `Alternando automaticamente para ${PROVIDER_LABELS[streamMeta.provider] || streamMeta.provider}…`
                          : streamMeta?.provider
                            ? `Motor: ${PROVIDER_LABELS[streamMeta.provider] || streamMeta.provider}`
                            : 'Preparando geração…'}
                      </small>
                    </div>
                  </div>

                  <ul className="ai-step-list">
                    {buildSteps.map((step) => (
                      <li key={step.label} className={step.done ? 'is-done' : ''}>
                        <span>{step.done ? '✓' : '·'}</span> {step.label}
                      </li>
                    ))}
                  </ul>

                  <pre ref={streamCodeRef} className="ai-stream-code">
                    <code>
                      {streamText ||
                        (elapsedSec > 0
                          ? `Conectado à IA · aguardando início do código (${elapsedSec}s)…`
                          : 'Conectado à IA · preparando estrutura HTML5…')}
                    </code>
                  </pre>
                </div>
              ) : viewMode === 'code' ? (
                <div className="ai-code-wrap">
                  <button
                    type="button"
                    className="ai-copy-btn"
                    onClick={handleCopyCode}
                  >
                    {copied ? 'Copiado!' : 'Copiar HTML'}
                  </button>
                  <pre>
                    <code>{html}</code>
                  </pre>
                </div>
              ) : (
                <div
                  className={`ai-iframe-shell ${
                    viewport === 'tablet'
                      ? 'is-tablet'
                      : viewport === 'mobile'
                        ? 'is-mobile'
                        : ''
                  }`}
                >
                  <iframe
                    title={`Prévia ao vivo: ${title}`}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    srcDoc={withPreviewCsp(html)}
                  />
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {!studioActive && (
        <footer className="ondemand-footer">
          <span>PARADISE © 2026</span>
          <span>Transformando ideias em sites reais com IA.</span>
        </footer>
      )}
    </main>
  )
}

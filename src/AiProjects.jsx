import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import {
  STYLE_PRESETS,
  downloadHtmlFile,
  withPreviewCsp,
} from './ai-builder-core'
import './OnDemand.css'

function isMissingProjectsTable(error) {
  const msg = String(error?.message || '')
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    /ai_projects/i.test(msg)
  )
}

function getStyleLabel(styleId) {
  return STYLE_PRESETS.find((s) => s.id === styleId)?.label || styleId || 'Automático'
}

export function AiPreviewModal({
  project,
  onClose,
  onEdit,
  showCustomer = false,
}) {
  const [viewport, setViewport] = useState('desktop')
  const [viewMode, setViewMode] = useState('preview')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!project) return null

  const history = Array.isArray(project.history) ? project.history : []

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(project.html || '')
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div
      className="ai-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Prévia do site ${project.title || 'On-Demand'}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div className="ai-modal">
        <div className="ai-modal-bar">
          <div className="ai-modal-title">
            <strong>{project.title || 'Site On-Demand'}</strong>
            <span>
              {getStyleLabel(project.style)}
              {project.model ? ` · ${project.model}` : ''}
              {showCustomer && project.customer ? ` · ${project.customer}` : ''}
            </span>
          </div>

          <div className="ai-modal-controls">
            {viewMode === 'preview' && (
              <div className="ai-seg" role="group" aria-label="Tamanho da prévia">
                <button
                  type="button"
                  aria-pressed={viewport === 'desktop'}
                  onClick={() => setViewport('desktop')}
                >
                  Desktop
                </button>
                <button
                  type="button"
                  aria-pressed={viewport === 'mobile'}
                  onClick={() => setViewport('mobile')}
                >
                  Mobile
                </button>
              </div>
            )}

            <button
              type="button"
              className="ai-tool-btn"
              aria-pressed={viewMode === 'code'}
              onClick={() => setViewMode((m) => (m === 'preview' ? 'code' : 'preview'))}
            >
              {viewMode === 'code' ? 'Prévia' : 'Código'}
            </button>

            <button
              type="button"
              className="ai-tool-btn"
              onClick={() => downloadHtmlFile(project.html, project.title)}
            >
              Baixar HTML
            </button>

            {onEdit && (
              <button
                type="button"
                className="ai-tool-btn is-accent"
                onClick={() => onEdit(project)}
              >
                Continuar na IA ↗
              </button>
            )}

            <button
              type="button"
              className="ai-tool-btn"
              onClick={onClose}
              aria-label="Fechar prévia"
            >
              Fechar
            </button>
          </div>
        </div>

        <div className="ai-modal-meta">
          <p>
            <b>Briefing:</b> {project.prompt}
          </p>
          {history.length > 0 && (
            <div className="ai-modal-history">
              <b>Ajustes realizados ({history.length}):</b>{' '}
              {history
                .map((h) => (typeof h === 'string' ? h : h?.instruction || ''))
                .filter(Boolean)
                .join(' • ')}
            </div>
          )}
        </div>

        <div className="ai-modal-stage">
          {viewMode === 'code' ? (
            <div className="ai-code-wrap">
              <button type="button" className="ai-copy-btn" onClick={copyCode}>
                {copied ? 'Copiado!' : 'Copiar HTML'}
              </button>
              <pre>
                <code>{project.html}</code>
              </pre>
            </div>
          ) : (
            <div
              className={`ai-iframe-shell ${viewport === 'mobile' ? 'is-mobile' : ''}`}
            >
              <iframe
                title={project.title || 'Prévia do site'}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                srcDoc={withPreviewCsp(project.html)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AiProjectsList({ admin = false, userId }) {
  const [projects, setProjects] = useState(null)
  const [message, setMessage] = useState('')
  const [missingTable, setMissingTable] = useState(false)
  const [preview, setPreview] = useState(null)
  const [busyId, setBusyId] = useState('')
  const [version, refresh] = useState(0)

  useEffect(() => {
    let alive = true
    async function load() {
      let query = supabase
        .from('ai_projects')
        .select(
          'id,owner_id,customer,title,prompt,style,model,html,history,sale_id,created_at,updated_at'
        )
        .order('updated_at', { ascending: false })
      if (!admin && userId) query = query.eq('owner_id', userId)
      const { data, error } = await query
      if (!alive) return
      if (error) {
        if (isMissingProjectsTable(error)) {
          setMissingTable(true)
          setProjects([])
        } else {
          setMessage('Não foi possível carregar os projetos IA. Tente atualizar.')
        }
      } else {
        setMissingTable(false)
        setProjects(data || [])
      }
    }
    load()
    return () => {
      alive = false
    }
  }, [admin, userId, version])

  async function removeProject(project) {
    if (
      !window.confirm(
        `Excluir o projeto "${project.title}"? Essa ação não pode ser desfeita.`
      )
    ) {
      return
    }
    setBusyId(project.id)
    setMessage('')
    try {
      const { error } = await supabase
        .from('ai_projects')
        .delete()
        .eq('id', project.id)
      if (error) throw error
      setProjects((list) => (list || []).filter((item) => item.id !== project.id))
    } catch {
      setMessage('Não foi possível excluir o projeto agora. Tente novamente.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <section className="ai-projects-section">
      <div className="sales-head">
        <div className="sales-head-title">
          <h2>{admin ? 'Projetos gerados com IA' : 'Meus sites criados com IA'}</h2>
          {projects && <span className="sales-count">{projects.length}</span>}
        </div>
        <div className="ai-head-actions">
          {!admin && (
            <a href="/ondemand" className="sales-btn-primary">
              + Novo site com IA ↗
            </a>
          )}
          <button
            type="button"
            className="sales-btn-ghost"
            onClick={() => {
              setMessage('')
              refresh((v) => v + 1)
            }}
          >
            Atualizar
          </button>
        </div>
      </div>

      {missingTable && (
        <p className="sales-alert" role="status">
          A tabela de projetos IA ainda não foi ativada no Supabase. Execute a migração{' '}
          <code>supabase/migrations/202612260001_ai_projects.sql</code> para salvar e
          listar projetos na nuvem.
        </p>
      )}

      {message && (
        <p className="sales-alert" role="status">
          {message}
        </p>
      )}

      {!projects && !message && (
        <p className="sales-loading">Carregando projetos IA…</p>
      )}

      {projects && projects.length === 0 && !missingTable && (
        <div className="sales-empty">
          <p>
            {admin
              ? 'Nenhum cliente salvou projetos gerados com IA ainda.'
              : 'Você ainda não gerou nenhum site com a IA On-Demand.'}
          </p>
          {!admin && (
            <a href="/ondemand" className="sales-btn-ghost">
              Abrir construtor IA ↗
            </a>
          )}
        </div>
      )}

      <div className="sales-list">
        {projects?.map((project) => {
          const iterations = Array.isArray(project.history)
            ? project.history.length
            : 0
          return (
            <article key={project.id} className="sales-card">
              <div className="sales-card-top">
                <span className="sales-meta">
                  {new Date(project.updated_at || project.created_at).toLocaleDateString(
                    'pt-BR'
                  )}{' '}
                  · {getStyleLabel(project.style)}
                  {project.model ? ` · ${project.model}` : ''}
                </span>
                {project.sale_id ? (
                  <span className="sales-badge is-quoted">
                    Vinculado ao orçamento
                  </span>
                ) : (
                  <span className="sales-badge is-requested">
                    {iterations > 0 ? `${iterations} ajuste(s)` : 'Rascunho IA'}
                  </span>
                )}
              </div>

              <div className="sales-card-body">
                <h3>{project.title}</h3>
                {admin && project.customer && (
                  <p className="sales-customer">{project.customer}</p>
                )}
                <p className="sales-brief">
                  {project.prompt.length > 260
                    ? `${project.prompt.slice(0, 257)}...`
                    : project.prompt}
                </p>
              </div>

              <div className="sales-card-foot">
                <span className="sales-meta">
                  {Math.round((project.html?.length || 0) / 1024)} KB HTML · #
                  {project.id.slice(0, 8)}
                </span>

                <div className="sales-actions">
                  <button
                    type="button"
                    className="sales-btn-primary"
                    onClick={() => setPreview(project)}
                  >
                    Prévia ao vivo
                  </button>
                  <button
                    type="button"
                    className="sales-btn-ghost"
                    onClick={() => downloadHtmlFile(project.html, project.title)}
                  >
                    Baixar HTML
                  </button>
                  {!admin && (
                    <>
                      <a
                        className="sales-btn-ghost"
                        href={`/ondemand?projeto=${encodeURIComponent(project.id)}`}
                      >
                        Editar na IA ↗
                      </a>
                      <button
                        type="button"
                        className="sales-btn-ghost ai-btn-danger"
                        disabled={busyId === project.id}
                        onClick={() => removeProject(project)}
                      >
                        {busyId === project.id ? 'Excluindo…' : 'Excluir'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>

      {preview && (
        <AiPreviewModal
          project={preview}
          showCustomer={admin}
          onClose={() => setPreview(null)}
          onEdit={
            !admin
              ? (p) => {
                  window.location.assign(`/ondemand?projeto=${encodeURIComponent(p.id)}`)
                }
              : undefined
          }
        />
      )}
    </section>
  )
}

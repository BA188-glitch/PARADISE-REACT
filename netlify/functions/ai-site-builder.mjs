import Anthropic from '@anthropic-ai/sdk'
import { GoogleGenAI, ThinkingLevel } from '@google/genai'
import { createClient } from '@supabase/supabase-js'
import {
  STYLE_PRESETS,
  extractHtmlDocument,
  extractHtmlTitle,
} from '../../src/ai-builder-core.js'

const SUPABASE_URL = 'https://bshtmytzxrffhhjbbvif.supabase.co'
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_YAeAd_TO5ta7-fRwNr2yLQ_OOGMJ8go'
const CATALOG_URL = 'https://api.netlify.com/api/v1/ai-gateway/providers/detailed'
const PROD_ORIGIN = 'https://paradisecom.netlify.app'
const PREVIEW_ORIGIN_RE = /^https:\/\/[a-z0-9-]+--paradisecom\.netlify\.app$/i
const RATE_LIMIT_PER_HOUR = 12
const HOUR_MS = 60 * 60 * 1000
const CATALOG_TTL_MS = 10 * 60 * 1000

const GEMINI_PREFERENCE = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash',
]

const ANTHROPIC_PREFERENCE = [
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-sonnet-4-6',
  'claude-haiku-5-5',
]

const EXCLUDED_GEMINI_MODEL_RE = /(image|nano-banana|tts|embedding|veo|imagen|audio)/i

let catalogCache = { data: null, expiresAt: 0 }
const memoryUsage = new Map()

function jsonReply(status, body) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function formatSse(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

export function getEnv(name, env) {
  if (env && Object.prototype.hasOwnProperty.call(env, name)) {
    const val = env[name]
    return typeof val === 'string' ? val.trim() : ''
  }
  const fromNetlify = globalThis.Netlify?.env?.get?.(name)
  if (typeof fromNetlify === 'string' && fromNetlify.trim()) {
    return fromNetlify.trim()
  }
  const fromProcess = globalThis.process?.env?.[name]
  return typeof fromProcess === 'string' ? fromProcess.trim() : ''
}

function extractOrigin(rawUrl) {
  if (!rawUrl) return ''
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'https:' ? parsed.origin : ''
  } catch {
    return ''
  }
}

export function isAllowedOrigin(origin, env) {
  if (!origin || typeof origin !== 'string') return false
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  if (parsed.origin !== origin) return false
  if (origin === PROD_ORIGIN) return true
  if (PREVIEW_ORIGIN_RE.test(origin)) return true

  const configuredUrl = extractOrigin(getEnv('URL', env))
  if (configuredUrl && origin === configuredUrl) return true
  const primeUrl = extractOrigin(getEnv('DEPLOY_PRIME_URL', env))
  if (primeUrl && origin === primeUrl) return true

  const context = getEnv('CONTEXT', env).toLowerCase()
  if (context !== 'production') {
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true
    }
  }
  return false
}

export function resolveProviderAvailability(env) {
  const hasGeminiKey = Boolean(
    getEnv('GEMINI_API_KEY', env) || getEnv('GOOGLE_API_KEY', env)
  )
  const hasGeminiGateway = Boolean(getEnv('GOOGLE_GEMINI_BASE_URL', env))
  const hasAnthropicKey = Boolean(getEnv('ANTHROPIC_API_KEY', env))
  const hasAnthropicGateway = Boolean(getEnv('ANTHROPIC_BASE_URL', env))

  const providers = []
  if (hasAnthropicKey || hasAnthropicGateway) providers.push('anthropic')
  if (hasGeminiKey || hasGeminiGateway) providers.push('gemini')

  const defaultProvider = providers.includes('anthropic')
    ? 'anthropic'
    : providers[0] || null

  return {
    ready: providers.length > 0,
    gateway: hasGeminiGateway || hasAnthropicGateway,
    providers,
    defaultProvider,
  }
}

export function pickBestModel(provider, catalog, env) {
  const override = getEnv('AI_BUILDER_MODEL', env)
  if (override) return override

  const modelsObj = catalog?.providers?.[provider]?.models
  const available =
    modelsObj && typeof modelsObj === 'object' ? Object.keys(modelsObj) : []

  if (provider === 'gemini') {
    const textModels = available.filter(
      (id) => id.startsWith('gemini-') && !EXCLUDED_GEMINI_MODEL_RE.test(id)
    )
    for (const candidate of GEMINI_PREFERENCE) {
      if (textModels.includes(candidate)) return candidate
    }
    if (textModels.length > 0) return textModels[0]
    return getEnv('GOOGLE_GEMINI_BASE_URL', env)
      ? 'gemini-3.8-flash'
      : 'gemini-2.5-flash'
  }

  if (provider === 'anthropic') {
    const claudeModels = available.filter((id) => id.startsWith('claude-'))
    for (const candidate of ANTHROPIC_PREFERENCE) {
      if (claudeModels.includes(candidate)) return candidate
    }
    const sonnet = claudeModels.find((id) => id.startsWith('claude-sonnet-'))
    if (sonnet) return sonnet
    if (claudeModels.length > 0) return claudeModels[0]
    return getEnv('ANTHROPIC_BASE_URL', env)
      ? 'claude-sonnet-5-6'
      : 'claude-sonnet-4-6'
  }

  return ''
}

export function buildSystemPrompt({ style = 'auto', mode = 'create' } = {}) {
  const preset =
    STYLE_PRESETS.find((item) => item.id === style) || STYLE_PRESETS[0]

  const modeRules =
    mode === 'refine'
      ? [
          'MODO: REFINAMENTO DE SITE EXISTENTE.',
          'Preserve a identidade visual, a estrutura de seções e os textos existentes que NÃO foram criticados.',
          'Aplique com precisão cirúrgica as alterações pedidas pelo usuário, mantendo qualidade visual impecável.',
          'Retorne SEMPRE o documento HTML completo atualizado (não apenas trechos ou diffs).',
        ].join('\n')
      : [
          'MODO: CRIAÇÃO COMPLETA DO ZERO.',
          'Construa uma landing page ou site institucional completo, sofisticado, memorável e pronto para apresentação ao cliente.',
          'Inclua: header fixo/elegante com menu mobile, hero de alto impacto, seções bem estruturadas (sobre/proposta, serviços/produtos/cardápio/portfólio conforme o nicho, diferenciais, depoimentos ou FAQ interativo, contato/localização/CTA) e footer profissional.',
        ].join('\n')

  return [
    'Você é um diretor de arte digital sênior e engenheiro front-end da PARADISE Digital Experience.',
    'Sua tarefa é gerar um único arquivo HTML5 completo, autocontido, responsivo e em português do Brasil (pt-BR).',
    '',
    modeRules,
    '',
    `DIREÇÃO VISUAL ESCOLHIDA: ${preset.label} — ${preset.hint}`,
    preset.id === 'auto'
      ? 'Escolha paleta harmônica, contraste WCAG AA e tipografia do Google Fonts coerentes com o nicho descrito.'
      : `Inspire a paleta nas cores-base ${preset.swatches.join(', ')} mantendo alto contraste e excelente legibilidade.`,
    '',
    'REGRAS TÉCNICAS E DE SEGURANÇA (OBRIGATÓRIAS):',
    '1. Responda EXCLUSIVAMENTE com HTML puro iniciando em <!DOCTYPE html> e terminando em </html>. Sem markdown, sem explicações fora do HTML, sem cercas ```.',
    '2. Coloque um <title> descritivo e realista com o nome da marca.',
    '3. Todo CSS dentro de <style> no <head>, usando variáveis CSS (:root), CSS Grid, Flexbox, clamp() para tipografia fluida e media queries para tablet e mobile (375px+).',
    '4. Fontes externas permitidas APENAS do Google Fonts (fonts.googleapis.com / fonts.gstatic.com).',
    '5. NÃO use imagens quebradas ou caminhos locais (/img/...). Crie composições visuais ricas usando gradientes, padrões CSS geométricos, glassmorphism sutil e ilustrações/ícones em SVG inline.',
    '6. NÃO inclua <script src="..."> externo, nem fetch(), XMLHttpRequest, WebSocket, localStorage, sessionStorage, cookies, window.parent, window.top ou document.domain.',
    '7. Todo JavaScript em um único <script> inline no final do <body>: menu mobile acessível, abas/filtros ou FAQ acordeão, validação e confirmação visual local em formulários (event.preventDefault()), smooth scroll e animações leves de entrada.',
    '8. NUNCA deixe elementos invisíveis (opacity: 0) permanentemente: se usar IntersectionObserver para reveal ao rolar, revele imediatamente o conteúdo visível ou adicione fallback seguro.',
    '9. Escreva textos persuasivos, naturais e específicos para o negócio pedido (zero lorem ipsum).',
    '10. O código deve ser limpo, bem organizado, enxuto (~220 a 380 linhas) e objetivo: prefira ícones e ilustrações SVG simples e leves (evite blocos SVG gigantes) para concluir o streaming rapidamente com excelente acabamento em desktop e celular.',
  ].join('\n')
}

export function buildUserMessage({
  prompt,
  mode = 'create',
  currentHtml = '',
  businessName = '',
  style = 'auto',
}) {
  const parts = []
  if (businessName && businessName.trim()) {
    parts.push(`Nome da marca / projeto: ${businessName.trim()}`)
  }
  const preset = STYLE_PRESETS.find((item) => item.id === style)
  if (preset) {
    parts.push(`Estilo visual desejado: ${preset.label}`)
  }

  if (mode === 'refine' && currentHtml) {
    parts.push(
      '',
      `Alteração solicitada pelo cliente:\n${prompt.trim()}`,
      '',
      'HTML atual do site (preserve o que não foi alterado e devolva o HTML completo atualizado):',
      currentHtml
    )
  } else {
    parts.push('', `Descrição do site desejado:\n${prompt.trim()}`)
  }

  return parts.join('\n')
}

async function defaultFetchCatalog() {
  const now = Date.now()
  if (catalogCache.data && catalogCache.expiresAt > now) {
    return catalogCache.data
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2500)
  try {
    const res = await fetch(CATALOG_URL, { signal: controller.signal })
    if (!res.ok) return null
    const data = await res.json()
    catalogCache = { data, expiresAt: now + CATALOG_TTL_MS }
    return data
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function defaultVerifyUser(token) {
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await db.auth.getUser(token)
  if (error || !data?.user || !data.user.email_confirmed_at) return null
  return data.user
}

function consumeMemoryQuota(userId) {
  const now = Date.now()
  const entries = (memoryUsage.get(userId) || []).filter(
    (ts) => now - ts < HOUR_MS
  )
  if (entries.length >= RATE_LIMIT_PER_HOUR) {
    memoryUsage.set(userId, entries)
    return { allowed: false, used: entries.length, limit: RATE_LIMIT_PER_HOUR, remaining: 0 }
  }
  entries.push(now)
  memoryUsage.set(userId, entries)
  return {
    allowed: true,
    used: entries.length,
    limit: RATE_LIMIT_PER_HOUR,
    remaining: Math.max(0, RATE_LIMIT_PER_HOUR - entries.length),
  }
}

async function defaultConsumeQuota({ token, userId, provider, model }) {
  const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data, error } = await db.rpc('record_ai_generation', {
    p_provider: provider,
    p_model: model,
  })
  if (error) {
    const msg = String(error.message || '')
    if (/rate_limit/i.test(msg)) {
      return {
        allowed: false,
        used: RATE_LIMIT_PER_HOUR,
        limit: RATE_LIMIT_PER_HOUR,
        remaining: 0,
      }
    }
    // Se a migração SQL ainda não tiver sido aplicada, aplica throttle local em memória.
    if (
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      /record_ai_generation/i.test(msg)
    ) {
      return consumeMemoryQuota(userId)
    }
    throw error
  }
  return {
    allowed: true,
    used: data?.used ?? 1,
    limit: data?.limit ?? RATE_LIMIT_PER_HOUR,
    remaining: data?.remaining ?? Math.max(0, RATE_LIMIT_PER_HOUR - 1),
  }
}

export function buildGeminiConfig({
  model = '',
  systemInstruction = '',
  mode = 'create',
  abortSignal,
} = {}) {
  const config = {
    systemInstruction,
    temperature: mode === 'refine' ? 0.45 : 0.7,
    maxOutputTokens: 10000,
  }
  if (/^gemini-(?:[34]\b|[34]\.|flash-latest|flash-lite-latest)/i.test(model)) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW }
  } else if (/^gemini-2\.5/i.test(model)) {
    config.thinkingConfig = { thinkingBudget: 0 }
  }
  if (abortSignal) {
    config.abortSignal = abortSignal
  }
  return config
}

async function defaultStreamModel({
  provider,
  model,
  mode = 'create',
  systemInstruction,
  userMessage,
  signal,
  onChunk,
}) {
  if (provider === 'gemini') {
    const ai = new GoogleGenAI({})
    const config = buildGeminiConfig({
      model,
      systemInstruction,
      mode,
      abortSignal: signal,
    })
    let responseStream
    try {
      responseStream = await ai.models.generateContentStream({
        model,
        contents: userMessage,
        config,
      })
    } catch (err) {
      const msg = String(err?.message || '')
      const isThinkingError =
        config.thinkingConfig &&
        (err?.status === 400 || /400/.test(msg)) &&
        /thinking/i.test(msg)
      if (!isThinkingError) throw err
      const fallbackConfig = { ...config }
      delete fallbackConfig.thinkingConfig
      responseStream = await ai.models.generateContentStream({
        model,
        contents: userMessage,
        config: fallbackConfig,
      })
    }
    let full = ''
    for await (const chunk of responseStream) {
      if (signal?.aborted) break
      const text = typeof chunk?.text === 'string' ? chunk.text : ''
      if (text) {
        full += text
        onChunk(text)
      }
    }
    return full
  }

  if (provider === 'anthropic') {
    const anthropic = new Anthropic()
    const primaryBody = buildAnthropicBody({
      model,
      systemInstruction,
      userMessage,
    })
    const requestOptions = signal ? { signal } : undefined

    const runAnthropicAttempt = async (body) => {
      const stream = anthropic.messages.stream(body, requestOptions)
      let full = ''
      const abortHandler = () => {
        try {
          stream.abort()
        } catch {
          // Ignore abort errors after stream closes.
        }
      }
      signal?.addEventListener?.('abort', abortHandler, { once: true })
      try {
        for await (const event of stream) {
          if (signal?.aborted) break
          if (
            event?.type === 'content_block_delta' &&
            event?.delta?.type === 'text_delta' &&
            typeof event.delta.text === 'string'
          ) {
            full += event.delta.text
            onChunk(event.delta.text)
          }
        }
      } finally {
        signal?.removeEventListener?.('abort', abortHandler)
      }
      return full
    }

    try {
      return await runAnthropicAttempt(primaryBody)
    } catch (err) {
      const msg = String(err?.message || '')
      const isEffortError =
        (err?.status === 400 || /400/.test(msg)) &&
        /(output_config|effort)/i.test(msg)
      if (!isEffortError) throw err
      const fallbackBody = { ...primaryBody }
      delete fallbackBody.output_config
      return await runAnthropicAttempt(fallbackBody)
    }
  }

  throw new Error('Provedor de IA não suportado.')
}

export function buildAnthropicBody({
  model = '',
  systemInstruction = '',
  userMessage = '',
} = {}) {
  return {
    model,
    max_tokens: 10000,
    system: systemInstruction,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: userMessage }],
  }
}

export function createHandler(deps = {}) {
  const verifyUser = deps.verifyUser || defaultVerifyUser
  const consumeQuota = deps.consumeQuota || defaultConsumeQuota
  const streamModel = deps.streamModel || defaultStreamModel
  const fetchCatalog = deps.fetchCatalog || defaultFetchCatalog
  const pingIntervalMs = deps.pingIntervalMs ?? 4000
  const primaryFirstTokenTimeoutMs = deps.firstTokenTimeoutMs ?? 20000
  const finalFirstTokenTimeoutMs =
    deps.finalFirstTokenTimeoutMs ?? deps.firstTokenTimeoutMs ?? 48000

  return async function handler(req) {
    const env = deps.env
    const availability = resolveProviderAvailability(env)

    if (req.method === 'GET') {
      return jsonReply(200, availability)
    }
    if (req.method !== 'POST') {
      return jsonReply(405, { error: 'Método não permitido.' })
    }

    if (!isAllowedOrigin(req.headers.get('origin'), env)) {
      return jsonReply(403, { error: 'Origem não autorizada.' })
    }

    if (!availability.ready) {
      return jsonReply(503, {
        error:
          'A IA ainda não está ativa neste ambiente. Faça um deploy em produção na Netlify (AI Gateway) ou configure GEMINI_API_KEY / ANTHROPIC_API_KEY.',
      })
    }

    const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (!token) {
      return jsonReply(401, {
        error: 'Entre na sua conta para gerar sites com IA.',
      })
    }

    let user
    try {
      user = await verifyUser(token)
    } catch {
      return jsonReply(503, {
        error: 'Não foi possível validar sua sessão agora. Tente novamente.',
      })
    }
    if (!user?.id || !user.email_confirmed_at) {
      return jsonReply(401, {
        error: 'Confirme seu e-mail e entre novamente para usar a IA.',
      })
    }

    let body
    try {
      body = await req.json()
    } catch {
      return jsonReply(400, { error: 'Corpo da requisição inválido.' })
    }

    const mode = body?.mode === 'refine' ? 'refine' : 'create'
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
    const businessName =
      typeof body?.businessName === 'string'
        ? body.businessName.trim().slice(0, 120)
        : ''
    const style = STYLE_PRESETS.some((s) => s.id === body?.style)
      ? body.style
      : 'auto'
    const currentHtml =
      typeof body?.currentHtml === 'string' ? body.currentHtml : ''

    if (mode === 'create' && (prompt.length < 10 || prompt.length > 3000)) {
      return jsonReply(400, {
        error: 'Descreva sua ideia com entre 10 e 3000 caracteres.',
      })
    }
    if (mode === 'refine') {
      if (prompt.length < 3 || prompt.length > 2000) {
        return jsonReply(400, {
          error: 'Descreva o ajuste desejado com entre 3 e 2000 caracteres.',
        })
      }
      if (currentHtml.length < 50 || currentHtml.length > 300000) {
        return jsonReply(400, {
          error: 'HTML atual inválido ou grande demais para refinamento.',
        })
      }
    }

    const requestedProvider =
      typeof body?.provider === 'string' ? body.provider.trim() : ''
    const provider = availability.providers.includes(requestedProvider)
      ? requestedProvider
      : availability.defaultProvider

    const catalog = availability.gateway ? await fetchCatalog() : null
    const model = pickBestModel(provider, catalog, env)
    const hasModelOverride = Boolean(getEnv('AI_BUILDER_MODEL', env))
    const backupProvider = !hasModelOverride
      ? availability.providers.find((p) => p !== provider) || null
      : null
    const attempts = [{ provider, model }]
    if (backupProvider) {
      const backupModel = pickBestModel(backupProvider, catalog, env)
      if (backupModel) {
        attempts.push({ provider: backupProvider, model: backupModel })
      }
    }

    let quota
    try {
      quota = await consumeQuota({
        token,
        userId: user.id,
        provider,
        model,
      })
    } catch {
      return jsonReply(503, {
        error: 'Não foi possível verificar seu limite de uso agora. Tente novamente.',
      })
    }

    if (!quota?.allowed) {
      return jsonReply(429, {
        error: `Você atingiu o limite de ${quota?.limit || RATE_LIMIT_PER_HOUR} gerações por hora. Aguarde um pouco antes de gerar novamente.`,
        quota,
      })
    }

    const systemInstruction = buildSystemPrompt({ style, mode })
    const userMessage = buildUserMessage({
      prompt,
      mode,
      currentHtml,
      businessName,
      style,
    })

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event, data) => {
          try {
            controller.enqueue(encoder.encode(formatSse(event, data)))
          } catch {
            // Stream already closed by client.
          }
        }

        const startedAt = Date.now()
        const pingTimer = setInterval(() => {
          send('ping', { elapsedMs: Date.now() - startedAt })
        }, pingIntervalMs)

        try {
          for (let i = 0; i < attempts.length; i++) {
            const attempt = attempts[i]
            const hasBackup = i + 1 < attempts.length
            const attemptStartedAt = Date.now()
            let firstTokenMs = null
            let timedOut = false
            let emittedChunks = 0
            let rawOutput = ''

            const attemptAbort = new AbortController()
            const onClientAbort = () => attemptAbort.abort()
            if (req.signal?.aborted) {
              return
            }
            req.signal?.addEventListener?.('abort', onClientAbort, { once: true })

            const attemptTimeoutMs = hasBackup
              ? primaryFirstTokenTimeoutMs
              : finalFirstTokenTimeoutMs
            const firstTokenTimer = setTimeout(() => {
              if (firstTokenMs === null) {
                timedOut = true
                attemptAbort.abort()
              }
            }, attemptTimeoutMs)

            send('meta', {
              provider: attempt.provider,
              model: attempt.model,
              mode,
              ...(i > 0 ? { fallback: true } : {}),
              quota: {
                used: quota.used,
                limit: quota.limit,
                remaining: quota.remaining,
              },
            })

            try {
              const returned = await streamModel({
                provider: attempt.provider,
                model: attempt.model,
                mode,
                systemInstruction,
                userMessage,
                signal: attemptAbort.signal,
                onChunk(delta) {
                  if (!delta) return
                  if (firstTokenMs === null) {
                    firstTokenMs = Date.now() - attemptStartedAt
                    clearTimeout(firstTokenTimer)
                  }
                  emittedChunks += 1
                  rawOutput += delta
                  send('chunk', { text: delta })
                },
              })
              if (
                typeof returned === 'string' &&
                returned.length > rawOutput.length
              ) {
                rawOutput = returned
              }

              if (req.signal?.aborted) {
                return
              }

              if (timedOut) {
                if (hasBackup && emittedChunks === 0) {
                  console.warn(
                    'ai-site-builder fallback:',
                    attempt.provider,
                    '->',
                    attempts[i + 1].provider
                  )
                  continue
                }
                send('error', {
                  message:
                    'O motor de IA demorou demais para iniciar a resposta. Tente novamente ou troque o motor de IA (Gemini / Claude).',
                })
                return
              }

              const html = extractHtmlDocument(rawOutput)
              if (!html) {
                send('error', {
                  message:
                    'A IA não retornou um documento HTML completo. Tente descrever o site com um pouco mais de detalhes.',
                })
                return
              }

              const title = extractHtmlTitle(
                html,
                businessName || 'Site On-Demand'
              )
              console.info('ai-site-builder done:', attempt.provider, attempt.model, {
                firstTokenMs,
                totalMs: Date.now() - attemptStartedAt,
                chars: html.length,
                fallback: i > 0,
              })
              send('done', {
                html,
                title,
                provider: attempt.provider,
                model: attempt.model,
                chars: html.length,
                quota: {
                  used: quota.used,
                  limit: quota.limit,
                  remaining: quota.remaining,
                },
              })
              return
            } catch (err) {
              if (req.signal?.aborted) {
                return
              }
              if (hasBackup && emittedChunks === 0) {
                console.warn(
                  'ai-site-builder fallback:',
                  attempt.provider,
                  '->',
                  attempts[i + 1].provider,
                  err?.status || err?.name || 'Error'
                )
                continue
              }
              if (timedOut) {
                send('error', {
                  message:
                    'O motor de IA demorou demais para iniciar a resposta. Tente novamente ou troque o motor de IA (Gemini / Claude).',
                })
                return
              }
              console.error(
                'ai-site-builder error:',
                attempt.provider,
                attempt.model,
                err?.status || err?.name || 'Error',
                err?.message || ''
              )
              send('error', {
                message:
                  'Ocorreu uma falha ao gerar seu site com a IA. Tente novamente em instantes ou troque o motor de IA.',
              })
              return
            } finally {
              clearTimeout(firstTokenTimer)
              req.signal?.removeEventListener?.('abort', onClientAbort)
            }
          }
        } finally {
          clearInterval(pingTimer)
          try {
            controller.close()
          } catch {
            // Already closed.
          }
        }
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    })
  }
}

export default createHandler()

export const config = {
  path: '/api/ai-site-builder',
  method: ['GET', 'POST'],
  rateLimit: {
    action: 'rate_limit',
    aggregateBy: ['ip', 'domain'],
    windowSize: 600,
    windowLimit: 30,
  },
}

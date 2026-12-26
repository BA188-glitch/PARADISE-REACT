import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import {
  PREVIEW_CSP,
  buildQuoteBrief,
  extractHtmlDocument,
  extractHtmlTitle,
  slugifyFilename,
  withPreviewCsp,
} from '../src/ai-builder-core.js'
import { ThinkingLevel } from '@google/genai'
import {
  buildAnthropicBody,
  buildGeminiConfig,
  createHandler,
  isAllowedOrigin,
  pickBestModel,
  resolveProviderAvailability,
} from '../netlify/functions/ai-site-builder.mjs'

const sql = (path) =>
  readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8')

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Barbearia Navalha &amp; Arte</title>
  <style>body{background:#09090d;color:#fff}</style>
</head>
<body>
  <main><h1>Barbearia Navalha</h1><p>Cortes clássicos e modernos.</p></main>
</body>
</html>`

test('ai-builder-core extrai HTML, título, injeta CSP e limita briefing a 3000 chars', () => {
  const fenced = `Aqui está seu site:\n\`\`\`html\n${SAMPLE_HTML}\n\`\`\`\nEspero que goste!`
  const extracted = extractHtmlDocument(fenced)
  assert.ok(extracted.startsWith('<!DOCTYPE html>'))
  assert.ok(extracted.endsWith('</html>'))
  assert.ok(!extracted.includes('```'))
  assert.ok(!extracted.includes('Espero que goste'))

  assert.equal(extractHtmlDocument('texto sem html'), '')
  assert.equal(extractHtmlTitle(extracted), 'Barbearia Navalha & Arte')
  assert.equal(extractHtmlTitle('<html><body></body></html>', 'Fallback'), 'Fallback')

  const secured = withPreviewCsp(extracted)
  assert.ok(secured.includes('http-equiv="Content-Security-Policy"'))
  assert.ok(secured.includes(PREVIEW_CSP))
  assert.ok(secured.includes('<title>Barbearia Navalha &amp; Arte</title>'))

  const hugeBrief = buildQuoteBrief({
    title: 'Site Enorme',
    prompt: 'a'.repeat(2900),
    style: 'editorial-dark',
    history: [{ instruction: 'b'.repeat(400) }, { instruction: 'c'.repeat(400) }],
    projectId: '11111111-1111-1111-1111-111111111111',
  })
  assert.ok(hugeBrief.length <= 3000)
  assert.ok(hugeBrief.includes('Editorial Dark'))

  assert.equal(slugifyFilename('Clínica Aura & Saúde!'), 'clinica-aura-saude.html')
})

test('ai-site-builder valida origens, disponibilidade de provedores e escolha de modelos', () => {
  assert.equal(isAllowedOrigin('https://paradisecom.netlify.app', { CONTEXT: 'production' }), true)
  assert.equal(isAllowedOrigin('https://deploy-preview-42--paradisecom.netlify.app', { CONTEXT: 'production' }), true)
  assert.equal(isAllowedOrigin('https://paradisecom.netlify.app.evil.com', { CONTEXT: 'production' }), false)
  assert.equal(isAllowedOrigin('http://localhost:5173', { CONTEXT: 'production' }), false)
  assert.equal(isAllowedOrigin('http://localhost:5173', { CONTEXT: 'dev' }), true)

  const none = resolveProviderAvailability({})
  assert.equal(none.ready, false)
  assert.deepEqual(none.providers, [])

  const bothGateway = resolveProviderAvailability({
    GOOGLE_GEMINI_BASE_URL: 'https://gateway.example/gemini',
    ANTHROPIC_BASE_URL: 'https://gateway.example/anthropic',
  })
  assert.equal(bothGateway.ready, true)
  assert.equal(bothGateway.gateway, true)
  assert.deepEqual(bothGateway.providers, ['anthropic', 'gemini'])
  assert.equal(bothGateway.defaultProvider, 'anthropic')

  const catalog = {
    providers: {
      gemini: {
        models: {
          'gemini-2.5-flash-image': {},
          'gemini-nano-banana-3': {},
          'gemini-3.8-flash': {},
          'gemini-3.5-flash-lite': {},
        },
      },
      anthropic: {
        models: {
          'claude-haiku-5-5': {},
          'claude-sonnet-5-6': {},
        },
      },
    },
  }
  assert.equal(pickBestModel('gemini', catalog, {}), 'gemini-3.5-flash-lite')
  assert.equal(pickBestModel('gemini', { providers: { gemini: { models: { 'gemini-3.8-flash': {} } } } }, {}), 'gemini-3.8-flash')
  assert.equal(pickBestModel('anthropic', catalog, {}), 'claude-sonnet-5-6')
  assert.equal(pickBestModel('gemini', catalog, { AI_BUILDER_MODEL: 'custom-model' }), 'custom-model')
  assert.equal(pickBestModel('gemini', { providers: { gemini: { models: { 'gemini-3-pro-image': {}, 'gemini-4-hydrogen': {} } } } }, {}), 'gemini-4-hydrogen')

  const abortController = new AbortController()
  const g3 = buildGeminiConfig({
    model: 'gemini-3.8-flash',
    systemInstruction: 'sys',
    mode: 'create',
    abortSignal: abortController.signal,
  })
  assert.equal(g3.temperature, 0.7)
  assert.equal(g3.maxOutputTokens, 10000)
  assert.deepEqual(g3.thinkingConfig, { thinkingLevel: ThinkingLevel.LOW })
  assert.equal(g3.abortSignal, abortController.signal)

  const g25 = buildGeminiConfig({ model: 'gemini-2.5-flash', systemInstruction: 'sys', mode: 'refine' })
  assert.equal(g25.temperature, 0.45)
  assert.deepEqual(g25.thinkingConfig, { thinkingBudget: 0 })

  const other = buildGeminiConfig({ model: 'gemini-custom-legacy', systemInstruction: 'sys', mode: 'create' })
  assert.equal(other.thinkingConfig, undefined)

  const anthropicBody = buildAnthropicBody({
    model: 'claude-sonnet-5-6',
    systemInstruction: 'sys',
    userMessage: 'hello',
  })
  assert.deepEqual(anthropicBody, {
    model: 'claude-sonnet-5-6',
    max_tokens: 10000,
    system: 'sys',
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'hello' }],
  })
  assert.equal('temperature' in anthropicBody, false)
  assert.equal('thinking' in anthropicBody, false)
})

test('ai-site-builder faz failover automático quando provedor primário excede timeout', async () => {
  const env = {
    CONTEXT: 'production',
    GOOGLE_GEMINI_BASE_URL: 'https://gateway.example/gemini',
    ANTHROPIC_BASE_URL: 'https://gateway.example/anthropic',
  }
  let primaryAborted = false
  const failoverHandler = createHandler({
    env,
    pingIntervalMs: 25,
    firstTokenTimeoutMs: 70,
    fetchCatalog: async () => ({
      providers: {
        anthropic: { models: { 'claude-sonnet-5-6': {} } },
        gemini: { models: { 'gemini-3.5-flash-lite': {} } },
      },
    }),
    verifyUser: async () => ({
      id: 'user-1',
      email: 'cliente@exemplo.com',
      email_confirmed_at: '2026-12-01T00:00:00Z',
    }),
    consumeQuota: async () => ({ allowed: true, used: 1, limit: 12, remaining: 11 }),
    streamModel: async ({ provider, signal, onChunk }) => {
      if (provider === 'anthropic') {
        return new Promise((resolve) => {
          const timer = setTimeout(() => resolve(''), 500)
          signal.addEventListener(
            'abort',
            () => {
              primaryAborted = true
              clearTimeout(timer)
              resolve('')
            },
            { once: true }
          )
        })
      }
      onChunk(SAMPLE_HTML)
      return SAMPLE_HTML
    },
  })

  const res = await failoverHandler(
    new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
      method: 'POST',
      headers: {
        Origin: 'https://paradisecom.netlify.app',
        Authorization: 'Bearer valid',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'create',
        prompt: 'Quero uma vitrine digital moderna para streetwear autoral.',
      }),
    })
  )
  assert.equal(res.status, 200)
  const body = await res.text()
  const events = []
  for (const block of body.split('\n\n')) {
    if (!block.trim()) continue
    const ev = block.match(/^event:\s*(.+)$/m)?.[1]?.trim()
    const dataRaw = block.match(/^data:\s*(.+)$/m)?.[1]?.trim()
    if (ev && dataRaw) events.push({ ev, data: JSON.parse(dataRaw) })
  }
  assert.equal(primaryAborted, true)
  const metaEvents = events.filter((e) => e.ev === 'meta')
  assert.equal(metaEvents.length, 2)
  assert.equal(metaEvents[0].data.provider, 'anthropic')
  assert.equal(metaEvents[1].data.provider, 'gemini')
  assert.equal(metaEvents[1].data.fallback, true)
  const doneEvent = events.find((e) => e.ev === 'done')
  assert.ok(doneEvent)
  assert.equal(doneEvent.data.provider, 'gemini')
  assert.ok(doneEvent.data.html.startsWith('<!DOCTYPE html>'))
})

test('ai-site-builder emite ping keepalive e aciona timeout de primeiro token', async () => {
  const env = {
    CONTEXT: 'production',
    GOOGLE_GEMINI_BASE_URL: 'https://gateway.example/gemini',
  }
  const slowHandler = createHandler({
    env,
    pingIntervalMs: 20,
    firstTokenTimeoutMs: 75,
    fetchCatalog: async () => ({
      providers: { gemini: { models: { 'gemini-3.8-flash': {} } } },
    }),
    verifyUser: async () => ({
      id: 'user-1',
      email: 'cliente@exemplo.com',
      email_confirmed_at: '2026-12-01T00:00:00Z',
    }),
    consumeQuota: async () => ({ allowed: true, used: 1, limit: 12, remaining: 11 }),
    streamModel: async ({ signal }) =>
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(''), 500)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            resolve('')
          },
          { once: true }
        )
      }),
  })

  const res = await slowHandler(
    new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
      method: 'POST',
      headers: {
        Origin: 'https://paradisecom.netlify.app',
        Authorization: 'Bearer valid',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'create',
        prompt: 'Quero um site moderno para restaurante autoral contemporâneo.',
      }),
    })
  )
  assert.equal(res.status, 200)
  const body = await res.text()
  const events = []
  for (const block of body.split('\n\n')) {
    if (!block.trim()) continue
    const ev = block.match(/^event:\s*(.+)$/m)?.[1]?.trim()
    const dataRaw = block.match(/^data:\s*(.+)$/m)?.[1]?.trim()
    if (ev && dataRaw) events.push({ ev, data: JSON.parse(dataRaw) })
  }
  assert.ok(events.some((e) => e.ev === 'ping'))
  const errEvent = events.find((e) => e.ev === 'error')
  assert.ok(errEvent)
  assert.match(errEvent.data.message, /demorou demais/i)
})

test('ai-site-builder handler exige origem/auth/cota e entrega streaming SSE completo', async () => {
  const env = {
    CONTEXT: 'production',
    GOOGLE_GEMINI_BASE_URL: 'https://gateway.example/gemini',
  }
  const makeHandler = (overrides = {}) =>
    createHandler({
      env,
      fetchCatalog: async () => ({
        providers: { gemini: { models: { 'gemini-3.8-flash': {} } } },
      }),
      verifyUser: async (token) => {
        if (token === 'valid') return { id: 'user-1', email: 'cliente@exemplo.com', email_confirmed_at: '2026-12-01T00:00:00Z' }
        if (token === 'unconfirmed') return { id: 'user-2', email: 'nao@exemplo.com', email_confirmed_at: null }
        return null
      },
      consumeQuota: async () => ({ allowed: true, used: 1, limit: 12, remaining: 11 }),
      streamModel: async ({ onChunk }) => {
        onChunk('```html\n')
        onChunk(SAMPLE_HTML.slice(0, 80))
        onChunk(SAMPLE_HTML.slice(80))
        onChunk('\n```')
        return `\`\`\`html\n${SAMPLE_HTML}\n\`\`\``
      },
      ...overrides,
    })

  const handler = makeHandler()

  // GET status
  const statusRes = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', { method: 'GET' }))
  assert.equal(statusRes.status, 200)
  const statusJson = await statusRes.json()
  assert.equal(statusJson.ready, true)
  assert.equal(statusJson.defaultProvider, 'gemini')

  // 403 origin
  const badOrigin = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Quero um site moderno para barbearia' }),
  }))
  assert.equal(badOrigin.status, 403)

  // 401 sem token
  const noAuth = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: { Origin: 'https://paradisecom.netlify.app', 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Quero um site moderno para barbearia' }),
  }))
  assert.equal(noAuth.status, 401)

  // 401 e-mail não confirmado
  const unconfirmed = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: {
      Origin: 'https://paradisecom.netlify.app',
      Authorization: 'Bearer unconfirmed',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prompt: 'Quero um site moderno para barbearia' }),
  }))
  assert.equal(unconfirmed.status, 401)

  // 400 prompt curto
  const shortPrompt = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: {
      Origin: 'https://paradisecom.netlify.app',
      Authorization: 'Bearer valid',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prompt: 'curto' }),
  }))
  assert.equal(shortPrompt.status, 400)

  // 429 rate limit
  const limitedHandler = makeHandler({
    consumeQuota: async () => ({ allowed: false, used: 12, limit: 12, remaining: 0 }),
  })
  const limited = await limitedHandler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: {
      Origin: 'https://paradisecom.netlify.app',
      Authorization: 'Bearer valid',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prompt: 'Quero um site moderno para barbearia' }),
  }))
  assert.equal(limited.status, 429)

  // 200 SSE stream completo
  const ok = await handler(new Request('https://paradisecom.netlify.app/api/ai-site-builder', {
    method: 'POST',
    headers: {
      Origin: 'https://paradisecom.netlify.app',
      Authorization: 'Bearer valid',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      mode: 'create',
      style: 'luxury-gold',
      businessName: 'Barbearia Navalha',
      prompt: 'Quero um site moderno para minha barbearia com preços e contato.',
    }),
  }))
  assert.equal(ok.status, 200)
  assert.ok(ok.headers.get('content-type')?.includes('text/event-stream'))

  const sseBody = await ok.text()
  const events = []
  for (const block of sseBody.split('\n\n')) {
    if (!block.trim()) continue
    const ev = block.match(/^event:\s*(.+)$/m)?.[1]?.trim()
    const dataRaw = block.match(/^data:\s*(.+)$/m)?.[1]?.trim()
    if (ev && dataRaw) events.push({ ev, data: JSON.parse(dataRaw) })
  }
  assert.equal(events[0].ev, 'meta')
  assert.equal(events[0].data.model, 'gemini-3.8-flash')
  assert.ok(events.some((e) => e.ev === 'chunk'))
  const doneEvent = events.find((e) => e.ev === 'done')
  assert.ok(doneEvent)
  assert.equal(doneEvent.data.title, 'Barbearia Navalha & Arte')
  assert.ok(doneEvent.data.html.startsWith('<!DOCTYPE html>'))
  assert.ok(!doneEvent.data.html.includes('```'))
})

test('Migração ai_projects impõe RLS, autoria, vínculo de pedido e rate limit', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
    `)
    for (const file of [
      'migrations/202610310001_store_admin.sql',
      'store-seed.sql',
      'migrations/202612220001_sales.sql',
      'migrations/202612260001_ai_projects.sql',
    ]) {
      await db.exec(sql(file))
    }

    const userA = crypto.randomUUID()
    const userB = crypto.randomUUID()
    const unconfirmed = crypto.randomUUID()
    const admin = crypto.randomUUID()
    const projA = crypto.randomUUID()
    const saleA = crypto.randomUUID()
    const saleB = crypto.randomUUID()

    await db.query("insert into auth.users values($1,'a@example.invalid',now())", [userA])
    await db.query("insert into auth.users values($1,'b@example.invalid',now())", [userB])
    await db.query("insert into auth.users values($1,'u@example.invalid',null)", [unconfirmed])
    await db.query("insert into auth.users values($1,'admin@example.invalid',now())", [admin])
    await db.query("insert into store_admins values('paradise',$1)", [admin])

    const as = (uid) =>
      db.exec(`set role authenticated; set request.jwt.claim.sub='${uid}'`)

    // Usuário não confirmado não pode salvar nem consumir cota
    await as(unconfirmed)
    await assert.rejects(
      db.query(
        'select * from save_ai_project($1,$2,$3,$4,$5,$6,$7::jsonb)',
        [projA, 'Teste', 'Quero um site completo para barbearia', 'auto', 'gemini', SAMPLE_HTML, '[]']
      )
    )
    await assert.rejects(db.query("select record_ai_generation('gemini','gemini-3.8-flash')"))

    // Usuário A salva e atualiza projeto
    await as(userA)
    const saved = await db.query(
      'select * from save_ai_project($1,$2,$3,$4,$5,$6,$7::jsonb)',
      [projA, 'Barbearia Navalha', 'Quero um site completo para barbearia', 'luxury-gold', 'gemini-3.8-flash', SAMPLE_HTML, '[]']
    )
    assert.equal(saved.rows[0].customer, 'a@example.invalid')

    // INSERT direto na tabela é negado
    await assert.rejects(
      db.query(
        "insert into ai_projects(owner_id,customer,title,prompt,html) values($1,'x','y','descricao valida aqui',$2)",
        [userA, SAMPLE_HTML]
      ),
      /permission denied/
    )

    // Cria pedidos de A e B e testa vínculo
    await db.query("select open_sale($1,null,'Briefing do projeto A',null)", [saleA])
    await db.query('select link_ai_project_sale($1,$2)', [projA, saleA])

    // Usuário B não lê, não sobrescreve e não exclui projeto de A
    await as(userB)
    await db.query("select open_sale($1,null,'Briefing do projeto B',null)", [saleB])
    assert.equal((await db.query('select * from ai_projects')).rows.length, 0)
    await assert.rejects(
      db.query(
        'select * from save_ai_project($1,$2,$3,$4,$5,$6,$7::jsonb)',
        [projA, 'Hijack', 'Tentativa de sobrescrever projeto', 'auto', 'gemini', SAMPLE_HTML, '[]']
      ),
      /forbidden/
    )
    const delB = await db.query('delete from ai_projects where id=$1 returning id', [projA])
    assert.equal(delB.rows.length, 0)

    // Usuário A não pode vincular seu projeto ao pedido de B
    await as(userA)
    await assert.rejects(
      db.query('select link_ai_project_sale($1,$2)', [projA, saleB]),
      /forbidden/
    )

    // Admin vê o projeto de A
    await as(admin)
    const adminRows = await db.query('select id, customer from ai_projects')
    assert.equal(adminRows.rows.length, 1)
    assert.equal(adminRows.rows[0].customer, 'a@example.invalid')

    // Rate limit: 12 permitidas, 13ª bloqueada
    await as(userB)
    for (let i = 1; i <= 12; i++) {
      const res = await db.query("select record_ai_generation('gemini','gemini-3.8-flash') as q")
      assert.equal(res.rows[0].q.used, i)
      assert.equal(res.rows[0].q.remaining, 12 - i)
    }
    await assert.rejects(
      db.query("select record_ai_generation('gemini','gemini-3.8-flash')"),
      /rate_limit/
    )
  } finally {
    await db.close()
  }
})

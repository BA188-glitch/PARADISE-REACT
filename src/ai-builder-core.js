export const STYLE_PRESETS = [
  {
    id: 'auto',
    label: 'Automático',
    hint: 'A IA define paleta e tipografia ideais para o nicho.',
    swatches: ['#09090d', '#a987ff', '#f5f3fa'],
  },
  {
    id: 'editorial-dark',
    label: 'Editorial Dark',
    hint: 'Fundo escuro, contraste alto e visual cinematográfico.',
    swatches: ['#08070c', '#c28bff', '#e9e3f5'],
  },
  {
    id: 'minimal-light',
    label: 'Minimal Claro',
    hint: 'Limpo, luminoso, bastante respiro e foco no conteúdo.',
    swatches: ['#fafafa', '#18181b', '#6366f1'],
  },
  {
    id: 'luxury-gold',
    label: 'Luxury Gold',
    hint: 'Sofisticação atemporal com preto profundo e dourado.',
    swatches: ['#0b0a08', '#d4af37', '#f5efe6'],
  },
  {
    id: 'vibrant-modern',
    label: 'Vibrante Moderno',
    hint: 'Energia visual, gradientes marcantes e tipografia ousada.',
    swatches: ['#0f172a', '#22d3ee', '#f43f5e'],
  },
  {
    id: 'organic-warm',
    label: 'Orgânico & Quente',
    hint: 'Tons terrosos, areia, acolhimento e estética artesanal.',
    swatches: ['#f6f1ea', '#8b5e3c', '#2c3e2f'],
  },
]

export const INSPIRATION_TEMPLATES = [
  {
    label: 'Barbearia Premium',
    style: 'luxury-gold',
    brand: 'Barbearia Navalha',
    prompt:
      'Quero um site moderno e sofisticado para minha barbearia premium, com hero de impacto, tabela de serviços e preços (corte, barba, combo), galeria visual estilizada em SVG/gradientes, depoimentos de clientes, endereço com horário de atendimento e botão de agendamento pelo WhatsApp.',
  },
  {
    label: 'Clínica & Estética',
    style: 'minimal-light',
    brand: 'Clínica Aura',
    prompt:
      'Crie um site elegante e acolhedor para uma clínica de estética avançada. Precisa transmitir confiança, apresentar tratamentos faciais e corporais em cards organizados, diferenciais da equipe, perguntas frequentes (FAQ interativo), depoimentos reais e CTA para agendar avaliação pelo WhatsApp.',
  },
  {
    label: 'Restaurante Autoral',
    style: 'organic-warm',
    brand: 'Bistrô Terra',
    prompt:
      'Desenvolva um site gastronômico para um restaurante autoral contemporâneo, com apresentação da filosofia da cozinha, cardápio em abas interativas (Entradas, Principais, Sobremesas, Drinks), informações de reserva, horários, endereço e formulário de reserva com confirmação visual.',
  },
  {
    label: 'Loja / E-commerce',
    style: 'vibrant-modern',
    brand: 'NovaWear Studio',
    prompt:
      'Quero uma vitrine digital de alto impacto para uma marca de streetwear autoral. Inclua banner de coleção nova, grade de produtos com filtro por categoria em JavaScript, destaques de frete e troca fácil, seção de newsletter e barra de carrinho simulada com cálculo de total.',
  },
  {
    label: 'Portfólio Criativo',
    style: 'editorial-dark',
    brand: 'Lucas Mendes Studio',
    prompt:
      'Crie um portfólio minimalista e editorial para um designer e diretor de arte independente. Destaque uma headline marcante, seleção de projetos com cards clicáveis que abrem modal de detalhes, lista de serviços oferecidos, processo de trabalho em etapas e seção de contato.',
  },
  {
    label: 'Consultoria / Escritório',
    style: 'minimal-light',
    brand: 'Vértice Consultoria',
    prompt:
      'Monte um site institucional moderno para um escritório de consultoria empresarial e jurídica. Deve incluir proposta de valor clara, áreas de atuação, números e resultados em destaque, equipe fundadora, FAQ interativo e formulário de solicitação de diagnóstico gratuito.',
  },
]

export const QUICK_REFINEMENTS = [
  'Adicione uma seção de preços com 3 planos claros e destaque para o plano recomendado.',
  'Inclua uma seção de depoimentos de clientes com avaliações em estrelas e layout equilibrado.',
  'Adicione um botão flutuante de WhatsApp no canto inferior direito e reforce os CTAs de contato.',
  'Troque a paleta de cores para algo mais sofisticado mantendo alto contraste e boa legibilidade.',
  'Aumente o impacto visual do hero, refine o espaçamento mobile e adicione animações suaves ao rolar.',
]

export const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: https:; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none';"

export function extractHtmlDocument(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw.trim()
  if (!text) return ''

  const fenced = text.match(/```(?:html|htm)?\s*([\s\S]*?)```/i)
  if (fenced && fenced[1] && /<(?:!doctype|html)\b/i.test(fenced[1])) {
    text = fenced[1].trim()
  } else {
    text = text
      .replace(/^```(?:html|htm)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
  }

  const lower = text.toLowerCase()
  const doctypeIdx = lower.indexOf('<!doctype html')
  const htmlIdx = lower.indexOf('<html')
  const start = doctypeIdx >= 0 ? doctypeIdx : htmlIdx
  if (start < 0) return ''

  text = text.slice(start)
  const endIdx = text.toLowerCase().lastIndexOf('</html>')
  if (endIdx >= 0) {
    text = text.slice(0, endIdx + '</html>'.length)
  }

  const trimmed = text.trim()
  return trimmed.length >= 50 ? trimmed : ''
}

function decodeBasicEntities(value) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
}

export function extractHtmlTitle(html, fallback = 'Site On-Demand') {
  if (typeof html !== 'string' || !html) return fallback
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (!match || !match[1]) return fallback
  const cleaned = decodeBasicEntities(match[1]).replace(/\s+/g, ' ').trim()
  if (!cleaned) return fallback
  return cleaned.slice(0, 140)
}

export function withPreviewCsp(html) {
  if (typeof html !== 'string' || !html.trim()) return ''
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`
  const sanitized = html.replace(
    /<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi,
    ''
  )

  if (/<head(?:\s[^>]*)?>/i.test(sanitized)) {
    return sanitized.replace(/<head(?:\s[^>]*)?>/i, (m) => `${m}\n${metaTag}`)
  }
  if (/<html(?:\s[^>]*)?>/i.test(sanitized)) {
    return sanitized.replace(
      /<html(?:\s[^>]*)?>/i,
      (m) => `${m}\n<head>${metaTag}</head>`
    )
  }
  if (/<body(?:\s[^>]*)?>/i.test(sanitized)) {
    return sanitized.replace(
      /<body(?:\s[^>]*)?>/i,
      (m) => `<head>${metaTag}</head>\n${m}`
    )
  }
  return `<!DOCTYPE html><html><head>${metaTag}</head><body>${sanitized}</body></html>`
}

export function buildQuoteBrief({
  title = '',
  prompt = '',
  style = 'auto',
  history = [],
  projectId = '',
} = {}) {
  const styleLabel =
    STYLE_PRESETS.find((s) => s.id === style)?.label || style || 'Automático'
  const cleanTitle = String(title || 'Site On-Demand').trim()
  const cleanPrompt = String(prompt || '').trim()

  const lines = [
    `Projeto gerado na IA PARADISE: ${cleanTitle}`,
    `Direção visual: ${styleLabel}`,
  ]
  if (projectId) {
    lines.push(`Referência do projeto IA: ${projectId}`)
  }
  lines.push('', 'Ideia original:', cleanPrompt)

  const refinements = Array.isArray(history)
    ? history
        .map((item) =>
          typeof item === 'string'
            ? item.trim()
            : typeof item?.instruction === 'string'
              ? item.instruction.trim()
              : ''
        )
        .filter(Boolean)
    : []

  if (refinements.length > 0) {
    lines.push('', 'Ajustes solicitados:')
    refinements.slice(-12).forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`)
    })
  }

  const joined = lines.join('\n').trim()
  if (joined.length <= 3000) return joined
  return `${joined.slice(0, 2997).trimEnd()}...`
}

export function slugifyFilename(title, fallback = 'site-paradise') {
  const base = String(title || fallback)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${base || fallback}.html`
}

export function downloadHtmlFile(html, title) {
  if (typeof document === 'undefined' || !html) return
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = slugifyFilename(title)
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'

const origin = 'https://paradisecom.netlify.app'
const project = 'https://bshtmytzxrffhhjbbvif.supabase.co'
const reply = (status, body = {}) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}})

export function matches(order, session) {
  return order && session.mode === 'payment' && session.currency === 'brl'
    && session.amount_total === order.amount && session.client_reference_id === order.id
    && session.id === order.session_id && session.metadata?.sale === order.id
}

export async function webhook(event, db) {
  const s = event.data.object
  if (!['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired'].includes(event.type) || !s.metadata?.sale) return reply(200)
  const {data:order,error} = await db.from('sales').select('*').eq('id',s.metadata.sale).single()
  if (error || !order?.session_id) return reply(503)
  if (!matches(order,s)) return reply(400)
  if (order.state !== 'pending') return reply(200)
  const expired = event.type === 'checkout.session.expired'
  if (!expired && (s.payment_status !== 'paid' || !s.payment_intent)) return reply(200)
  const patch = expired ? {state:'expired'} : {state:'paid',paid_at:new Date().toISOString(),payment_id:s.payment_intent}
  const saved = await db.from('sales').update(patch).eq('id',order.id).eq('state','pending').eq('session_id',s.id)
  return reply(saved.error ? 503 : 200)
}

export function resolveMode(env = process.env) {
  const key = env.STRIPE_SECRET_KEY?.trim()
  const secret = env.STRIPE_WEBHOOK_SECRET?.trim()
  const role = env.PARADISE_SERVICE_ROLE?.trim()
  const testMode = env.STRIPE_TEST_MODE?.trim().toLowerCase()
  if (!key || !secret || !role) return null
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
  if (testMode === 'true' && (key.startsWith('sk_test_') || key.startsWith('rk_test_'))) return 'test'
  return null
}

export default async function handler(req) {
  const key = process.env.STRIPE_SECRET_KEY?.trim()
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  const role = process.env.PARADISE_SERVICE_ROLE?.trim()
  const mode = resolveMode(process.env)
  if (req.method === 'GET') return reply(200,mode ? {ready:true,mode} : {ready:false})
  if (req.method !== 'POST') return reply(405)
  if (!mode) return reply(503)
  const stripe = new Stripe(key,{maxNetworkRetries:1})
  const db = createClient(project,role,{auth:{persistSession:false,autoRefreshToken:false}})
  try {
    const signature = req.headers.get('stripe-signature')
    if (signature) {
      let event
      try { event = stripe.webhooks.constructEvent(await req.text(),signature,secret) }
      catch { return reply(400) }
      if (event.livemode !== (mode === 'live')) return reply(400)
      return await webhook(event,db)
    }
    if (req.headers.get('origin') !== origin) return reply(403)
    const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (!token) return reply(401)
    const {data:{user},error} = await db.auth.getUser(token)
    if (error || !user?.email_confirmed_at) return reply(401)
    const {id} = await req.json()
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return reply(400)
    const {data:o} = await db.from('sales').select('*').eq('owner_id',user.id).eq('id',id).single()
    if (!o || o.state !== 'pending') return reply(409)
    if (o.session_id) {
      const existing = await stripe.checkout.sessions.retrieve(o.session_id)
      return existing.status === 'open' && existing.url ? reply(200,{url:existing.url}) : reply(409)
    }
    const base = {
      mode:'payment',locale:'pt-BR',
      client_reference_id:id,metadata:{sale:id},customer_email:o.customer,
      line_items:[{quantity:1,price_data:{currency:'brl',unit_amount:o.amount,product_data:{name:o.title}}}],
      success_url:origin+'/minha-conta?retorno='+id,cancel_url:origin+'/minha-conta'
    }
    let session
    try {
      session = await stripe.checkout.sessions.create({
        ...base,allowed_payment_method_types:['pix','card'],
        payment_method_options:{card:{request_three_d_secure:'automatic'},pix:{expires_after_seconds:1800}}
      },{idempotencyKey:'paradise-v2-'+id})
    } catch (err) {
      if (err?.type !== 'StripeInvalidRequestError' || !/pix/i.test(err?.message || '')) throw err
      session = await stripe.checkout.sessions.create({
        ...base,allowed_payment_method_types:['card'],
        payment_method_options:{card:{request_three_d_secure:'automatic'}}
      },{idempotencyKey:'paradise-card-v2-'+id})
    }
    const saved = await db.from('sales').update({session_id:session.id}).eq('id',id).eq('state','pending').is('session_id',null).select('id').single()
    if (saved.error || !session.url) {
      if (saved.error) console.error('pay db update error:', saved.error.code, saved.error.message)
      return reply(503)
    }
    return reply(200,{url:session.url})
  } catch (err) {
    console.error('pay handler error:', err?.type || err?.name, err?.code || '', err?.message || '')
    return reply(503)
  }
}

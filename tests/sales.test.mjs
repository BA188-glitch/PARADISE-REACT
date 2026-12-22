import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {matches,resolveMode,webhook} from '../netlify/functions/pay.mjs'
const sql = path=>readFileSync(new URL('../supabase/'+path,import.meta.url),'utf8')
test('Preços, autorização, orçamento e aprovação',async()=>{
 const db=new PGlite()
 try {
 await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql as $$ select current_setting('request.jwt.claim.sub')::uuid $$;
 grant usage on schema auth to authenticated;`)
 for(const f of ['migrations/202610310001_store_admin.sql','store-seed.sql','migrations/202612220001_sales.sql'])await db.exec(sql(f))
 const a=crypto.randomUUID(),b=crypto.randomUUID(),admin=crypto.randomUUID(),p=crypto.randomUUID(),q=crypto.randomUUID()
 for(const u of [a,b,admin])await db.query("insert into auth.users values($1,'demo@example.invalid',now())",[u])
 await db.query("insert into store_admins values('paradise',$1)",[admin])
 const as=async u=>db.exec("set role authenticated; set request.jwt.claim.sub='"+u+"'")
 await as(a)
 const buy=price=>db.query("select open_sale($1,'barber','',$2)",[p,price])
 await assert.rejects(buy(1),/price_changed/)
 await buy(50000);await buy(50000)
 await db.query("select open_sale($1,null,'Loja personalizada',null)",[q])
 await assert.rejects(db.exec("update sales set state='paid'"),/permission denied/)
 const quote=()=>db.query("select decide_sale($1,'quote',80000,'Loja em 20 dias')",[q])
 await assert.rejects(quote(),/forbidden/)
 await as(admin);await quote()
 const accept=()=>db.query("select decide_sale($1,'accept',80000,null)",[q])
 await as(b);assert.equal((await db.query('select * from sales')).rows.length,0)
 await assert.rejects(accept(),/invalid_state/)
 await as(a);await accept();await assert.rejects(accept(),/invalid_state/)
 assert.deepEqual((await db.query('select amount from sales order by amount')).rows.map(x=>x.amount),[50000,80000])
 }finally{await db.close()}
})
test('Webhook rejeita valores e sessões divergentes e ignora duplicatas',async()=>{
 const order={id:'a',amount:50000,session_id:'cs',state:'pending'}
 const session={mode:'payment',currency:'brl',amount_total:50000,client_reference_id:'a',metadata:{sale:'a'},id:'cs',payment_intent:'pi',payment_status:'paid'}
 for(const diff of [{amount_total:1},{id:'other'},{currency:'usd'}])assert.equal(matches(order,{...session,...diff}),false)
 let writes=0
 const db={from(){return this},select(){return this},eq(){return this},single(){return {data:order}},update(patch){writes++;Object.assign(order,patch);return this}}
 const emit=()=>webhook({type:'checkout.session.completed',data:{object:session}},db)
 await emit();await emit();assert.equal(writes,1);assert.equal(order.state,'paid')
})
test('Modo Stripe aceita live por padrão e teste apenas com STRIPE_TEST_MODE=true',()=>{
 const base={STRIPE_WEBHOOK_SECRET:'whsec_123',PARADISE_SERVICE_ROLE:'role_123'}
 assert.equal(resolveMode({...base,STRIPE_SECRET_KEY:'sk_live_abc'}),'live')
 assert.equal(resolveMode({...base,STRIPE_SECRET_KEY:'sk_test_abc'}),null)
 assert.equal(resolveMode({...base,STRIPE_SECRET_KEY:'sk_test_abc',STRIPE_TEST_MODE:'true'}),'test')
 assert.equal(resolveMode({STRIPE_SECRET_KEY:'sk_live_abc'}),null)
})


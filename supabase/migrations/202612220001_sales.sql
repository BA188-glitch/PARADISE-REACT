begin;
create table public.sales(
 id uuid primary key, owner_id uuid not null references auth.users(id), customer text not null,
 product text, title text not null, brief text not null check(length(brief)<=3000),
 amount integer check(amount between 100 and 99999999), proposal text,
 state text not null check(state in ('requested','quoted','pending','paid','declined','expired','review','refunded')),
 created_at timestamptz not null default now(), paid_at timestamptz,
 session_id text unique, payment_id text unique,
 check(state in ('requested','declined') or amount is not null)
);
create index sales_owner on public.sales(owner_id,created_at desc);
alter table public.sales enable row level security;
revoke all on public.sales from public,anon,authenticated;
grant select on public.sales to authenticated;
grant select,insert,update on public.sales to service_role;
create policy sales_read on public.sales for select to authenticated using(owner_id=(select auth.uid()) or (select public.is_store_admin('paradise')));
create function public.open_sale(rid uuid,sku text,details text,expected integer) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); contact text; item jsonb; price integer;
begin
select email into strict contact from auth.users where id=uid and email_confirmed_at is not null;
perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
if exists(select 1 from public.sales where id=rid and owner_id=uid and product is not distinct from sku and brief=details) then return rid; end if;
if (select count(*) from public.sales where owner_id=uid and created_at>now()-interval '1 hour')>=10 then raise exception 'rate_limit'; end if;
if sku is null then
 if length(trim(details))<10 then raise exception 'brief'; end if;
else
 select p into strict item from public.store_documents d cross join lateral jsonb_array_elements(d.content->'produtos') p where site_id='paradise' and d.content->'loja'->>'demonstracao'='false' and p->>'id'=sku and p->>'ativo'='true' and p->>'sobConsulta'='false' and coalesce(p->>'demonstrativo','false')='false' and (p->>'estoque')::int>0;
 price:=round((item->>'preco')::numeric*100)::int;
 if price is null or price is distinct from expected then raise exception 'price_changed'; end if;
end if;
insert into public.sales(id,owner_id,customer,product,title,brief,amount,state) values(rid,uid,contact,sku,coalesce(item->>'nome','On-Demand'),details,price,case when sku is null then 'requested' else 'pending' end);
return rid;
end $$;
create function public.decide_sale(rid uuid,action text,cents integer,terms text) returns void language plpgsql security definer set search_path='' as $$
begin
if action='quote' and public.is_store_admin('paradise') and length(trim(terms)) between 5 and 2000 and cents is not null then
 update public.sales set amount=cents,proposal=terms,state='quoted' where id=rid and state='requested';
elsif action in ('accept','decline') then
 update public.sales set state=case when action='accept' then 'pending' else 'declined' end where id=rid and owner_id=auth.uid() and state='quoted' and amount=cents;
else raise exception 'forbidden'; end if;
if not found then raise exception 'invalid_state'; end if;
end $$;
revoke all on function public.open_sale(uuid,text,text,integer),public.decide_sale(uuid,text,integer,text) from public,anon;
grant execute on function public.open_sale(uuid,text,text,integer),public.decide_sale(uuid,text,integer,text) to authenticated;
update public.store_documents d set content=jsonb_set(content,'{produtos}',(select jsonb_agg(case when p->>'id' in ('barber','beauty','food') then p||'{"preco":500,"sobConsulta":false}'::jsonb else p end order by n) from jsonb_array_elements(d.content->'produtos') with ordinality a(p,n))),revision=revision+1,updated_at=now() where site_id='paradise';
commit;

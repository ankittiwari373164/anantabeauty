-- Ananta Beauty: free delivery on every order, and a small online advance on cash-on-delivery orders.
-- Run this file once in Supabase > SQL Editor > New query > paste > Run. It is safe to run again.

-- 1. Free delivery: no flat charge. COD advance: Rs. 50 (change it later in Admin > Settings).
update public.settings
   set shipping = coalesce(shipping, '{}'::jsonb) || '{"flat": 0, "freeOver": 0, "codAdvance": 50}'::jsonb,
       updated_at = now()
 where id = 1;

-- 2. Each order remembers the advance it asked for, so the amount to collect on delivery never changes later.
alter table public.orders add column if not exists advance_amount numeric(10,2) not null default 0;

-- 3. A paid advance on a COD order is "advance_paid" (the rest is collected on delivery);
--    a fully prepaid order is "paid", as before.
create or replace function public.app_mark_paid(p_rzp_order text, p_payment text)
returns text language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select * into o from orders where razorpay_order_id = p_rzp_order for update;
  if o.id is null then return null; end if;
  if o.payment_status in ('paid', 'advance_paid', 'paid_needs_refund') then return o.id; end if;
  update orders set
    payment_status = case when o.status = 'cancelled' then 'paid_needs_refund'
                          when o.payment_method = 'cod' then 'advance_paid'
                          else 'paid' end,
    razorpay_payment_id = p_payment, paid_at = now()
  where id = o.id;
  return o.id;
end $$;

revoke all on function public.app_mark_paid(text, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.app_mark_paid(text, text) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function public.app_mark_paid(text, text) from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.app_mark_paid(text, text) to service_role; end if;
end $$;

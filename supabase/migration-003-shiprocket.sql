-- Ananta Beauty: Shiprocket shipping.
-- If your database was set up before this version, run THIS file once in Supabase > SQL Editor.
-- (schema.sql now includes it too, so a brand-new project only needs schema.sql.)

-- shipping details stored on each order
alter table public.orders add column if not exists sr_order_id    text;         -- Shiprocket order id
alter table public.orders add column if not exists sr_shipment_id text;         -- Shiprocket shipment id
alter table public.orders add column if not exists awb_code       text;         -- courier tracking number
alter table public.orders add column if not exists courier_name   text;
alter table public.orders add column if not exists label_url      text;
alter table public.orders add column if not exists ship_status    text;         -- latest Shiprocket status text
alter table public.orders add column if not exists ship_error     text;         -- last error, shown in admin
alter table public.orders add column if not exists ship_updated_at timestamptz;
create index if not exists orders_awb_idx on public.orders (awb_code);

-- package weight per product (kg); empty = use the default from Settings
alter table public.products add column if not exists weight_kg numeric(6,3);

-- Shiprocket settings (pickup location name, default box size, auto-send)
alter table public.settings add column if not exists shiprocket jsonb not null
  default '{"pickupLocation":"Primary","autoPush":true,"weight":0.5,"length":15,"breadth":10,"height":8}'::jsonb;

-- small key/value store (used to cache the Shiprocket login token for its 10-day life)
create table if not exists public.kv (
  key        text primary key,
  value      text not null,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.kv enable row level security;
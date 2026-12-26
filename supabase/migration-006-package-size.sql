-- migration-006: package size per product (cm), used only for Shiprocket
alter table public.products add column if not exists length_cm  numeric(6,1);
alter table public.products add column if not exists breadth_cm numeric(6,1);
alter table public.products add column if not exists height_cm  numeric(6,1);

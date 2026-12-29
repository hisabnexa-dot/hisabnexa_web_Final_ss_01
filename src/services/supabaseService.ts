import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  ActiveSession,
  CashDepositMethod,
  CashTransaction,
  CashTxType,
  Customer,
  DiscoveredTable,
  Expense,
  ExpenseCategory,
  InvoicePaymentStatus,
  Product,
  ProductCategoryId,
  ProductUnit,
  SaleInvoice,
  SaleItem,
  Salesman,
  SalesmanPermissions,
  ShopSettings,
  StockInvoice,
  StockPurchaseItem,
  SupabaseConfig,
  SupabaseTableMapping,
} from '../types';
import { roundMoney, roundStockQty, toLocalISODate } from '../data/translations';
import {
  extractColorFromVariant,
  extractColorStocksFromRow,
  extractRamRomFromRow,
  normalizeColorImeisMap,
  normalizeColorStocksMap,
  reconcileProductColorStocksWithSales,
  splitColorValues,
} from '../utils/productDisplay';

export const DEFAULT_TABLE_MAPPING: SupabaseTableMapping = {
  products: 'products',
  sales: 'sales',
  customers: 'customers',
  salesmen: 'salesmen',
  shopSettings: 'shop_settings',
  expenses: 'expenses',
  stockInvoices: 'stock_invoices',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function ensureUuid(val?: string | null): string {
  if (val && isUuid(val)) return val.trim();
  return generateUuid();
}

export const HISABNEXA_SUPABASE_SQL = `-- Run this in Supabase SQL Editor to create or upgrade tables for Web + Mobile sync
create extension if not exists pgcrypto;

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  sku text,
  code_type text default 'none',
  barcode text,
  category text not null default 'mobile',
  brand text not null default '',
  model text not null default '',
  name text not null,
  unit text not null default 'piece',
  ram text,
  rom text,
  colors jsonb default '[]'::jsonb,
  color_stocks jsonb default '{}'::jsonb,
  color_imeis jsonb default '{}'::jsonb,
  imei_or_serial text,
  purchase_price numeric not null default 0,
  selling_price numeric not null default 0,
  stock_qty numeric(12,3) not null default 0,
  low_stock_threshold numeric(12,3) not null default 5,
  entry_date text not null,
  image_url text,
  issue text,
  notes text,
  user_id uuid,
  business_id uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Safe column upgrades if products table already exists from Mobile App
alter table if exists products add column if not exists sku text;
alter table if exists products add column if not exists code_type text default 'none';
alter table if exists products add column if not exists barcode text;
alter table if exists products add column if not exists unit text default 'piece';
alter table if exists products add column if not exists ram text;
alter table if exists products add column if not exists rom text;
alter table if exists products add column if not exists colors jsonb default '[]'::jsonb;
alter table if exists products add column if not exists color_stocks jsonb default '{}'::jsonb;
alter table if exists products add column if not exists color_imeis jsonb default '{}'::jsonb;
alter table if exists products add column if not exists imei_or_serial text;
alter table if exists products add column if not exists low_stock_threshold numeric(12,3) not null default 5;
alter table if exists products add column if not exists entry_date text;
alter table if exists products add column if not exists image_url text;
alter table if exists products add column if not exists issue text;
alter table if exists products add column if not exists notes text;
alter table if exists products add column if not exists is_active boolean not null default true;
alter table if exists products add column if not exists is_deleted boolean not null default false;
alter table if exists products add column if not exists deleted_at timestamptz;
alter table if exists products add column if not exists updated_at timestamptz default now();

-- Allow deleting sold products cleanly while preserving historical sale_items records
do $$
begin
  if exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'sale_items' and constraint_name = 'sale_items_product_id_fkey'
  ) then
    alter table public.sale_items alter column product_id drop not null;
    alter table public.sale_items drop constraint sale_items_product_id_fkey;
    alter table public.sale_items add constraint sale_items_product_id_fkey
      foreign key (product_id) references public.products(id) on delete set null;
  end if;
exception when others then
  null;
end $$;

-- Backfill stock_qty from any pre-existing Mobile App quantity columns so stock never shows 0
do $$
declare
  v_col text;
  v_type text;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'products' and column_name = 'stock_qty'
      and data_type in ('integer', 'bigint', 'smallint')
  ) then
    alter table public.products alter column stock_qty type numeric(12,3) using stock_qty::numeric;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'products' and column_name = 'low_stock_threshold'
      and data_type in ('integer', 'bigint', 'smallint')
  ) then
    alter table public.products alter column low_stock_threshold type numeric(12,3) using low_stock_threshold::numeric;
  end if;

  foreach v_col in array array['quantity', 'stock_quantity', 'qty', 'stock', 'available_qty', 'available_stock', 'current_stock', 'total_stock']
  loop
    select data_type into v_type
    from information_schema.columns
    where table_schema = 'public' and table_name = 'products' and column_name = v_col;

    if v_type is not null and v_type <> 'boolean' then
      execute format(
        'update public.products set stock_qty = %I::numeric where coalesce(stock_qty, 0) = 0 and coalesce(%I::numeric, 0) > 0',
        v_col, v_col
      );
    end if;
  end loop;
end $$;

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null,
  sale_date text not null,
  created_at timestamptz default now(),
  customer_id uuid,
  customer_name text not null default 'Walk-in Customer',
  customer_phone text default '',
  customer_address text default '',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric not null default 0,
  discount numeric not null default 0,
  grand_total numeric not null default 0,
  paid_amount numeric not null default 0,
  due_amount numeric not null default 0,
  payment_method text not null default 'CASH',
  total_cost numeric not null default 0,
  profit numeric not null default 0,
  salesman_id uuid,
  salesman_name text,
  user_id uuid,
  business_id uuid,
  notes text
);

create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date text not null,
  name text not null,
  category text not null default 'other',
  description text default '',
  amount numeric not null default 0,
  payment_method text not null default 'CASH',
  user_id uuid,
  business_id uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table if exists expenses drop constraint if exists expenses_payment_method_check;
alter table if exists expenses add column if not exists title text;
alter table if exists expenses add column if not exists notes text;

create table if not exists stock_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null,
  purchase_date text not null,
  supplier_name text not null default 'Supplier',
  supplier_phone text default '',
  supplier_address text default '',
  items jsonb not null default '[]'::jsonb,
  subtotal numeric not null default 0,
  discount numeric not null default 0,
  total_amount numeric not null default 0,
  paid_amount numeric not null default 0,
  due_amount numeric not null default 0,
  payment_status text not null default 'paid',
  payment_method text not null default 'CASH',
  notes text default '',
  user_id uuid,
  business_id uuid,
  created_at timestamptz default now()
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  address text default '',
  total_purchases numeric not null default 0,
  total_due numeric not null default 0,
  user_id uuid,
  business_id uuid,
  created_at timestamptz default now()
);

create table if not exists salesmen (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  password text not null,
  active boolean not null default true,
  user_id uuid,
  business_id uuid,
  created_at timestamptz default now()
);

create table if not exists shop_settings (
  id text primary key default 'default',
  owner_name text default '',
  shop_name text not null default 'Shop',
  phone text default '',
  password text default '',
  address text default '',
  brand_app_name text default 'HisabNexa',
  logo_text text default 'B',
  logo_url text default '',
  currency_symbol text default '৳',
  low_stock_default integer default 5,
  user_id uuid,
  business_id uuid
);

alter table if exists shop_settings add column if not exists logo_url text default '';

create table if not exists web_qr_sessions (
  id text primary key,
  status text not null default 'pending',
  user_id text,
  phone text,
  owner_name text,
  shop_name text,
  access_token text,
  refresh_token text,
  created_at timestamptz default now(),
  expires_at timestamptz default (now() + interval '5 minutes')
);

-- Strict Row Level Security (RLS): revoke anon access on business tables
revoke all on table products, sales, expenses, stock_invoices, customers, salesmen, shop_settings from anon;
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table products, sales, expenses, stock_invoices, customers, salesmen, shop_settings to authenticated;

alter table products enable row level security;
alter table sales enable row level security;
alter table expenses enable row level security;
alter table stock_invoices enable row level security;
alter table customers enable row level security;
alter table salesmen enable row level security;
alter table shop_settings enable row level security;
alter table web_qr_sessions enable row level security;

-- Drop any legacy permissive policies
drop policy if exists "Allow all products" on products;
drop policy if exists "Allow all sales" on sales;
drop policy if exists "Allow all expenses" on expenses;
drop policy if exists "Allow all stock_invoices" on stock_invoices;
drop policy if exists "Allow all customers" on customers;
drop policy if exists "Allow all salesmen" on salesmen;
drop policy if exists "Allow all shop_settings" on shop_settings;
drop policy if exists "Allow all web_qr_sessions" on web_qr_sessions;

-- Strict per-user ownership policies (see /supabase/migrations/rls_user_isolation.sql for full migration)
create policy "products_select_own" on products for select to authenticated using (user_id::text = auth.uid()::text);
create policy "products_insert_own" on products for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "products_update_own" on products for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "products_delete_own" on products for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "sales_select_own" on sales for select to authenticated using (user_id::text = auth.uid()::text);
create policy "sales_insert_own" on sales for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "sales_update_own" on sales for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "sales_delete_own" on sales for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "expenses_select_own" on expenses for select to authenticated using (user_id::text = auth.uid()::text);
create policy "expenses_insert_own" on expenses for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "expenses_update_own" on expenses for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "expenses_delete_own" on expenses for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "stock_invoices_select_own" on stock_invoices for select to authenticated using (user_id::text = auth.uid()::text);
create policy "stock_invoices_insert_own" on stock_invoices for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "stock_invoices_update_own" on stock_invoices for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "stock_invoices_delete_own" on stock_invoices for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "customers_select_own" on customers for select to authenticated using (user_id::text = auth.uid()::text);
create policy "customers_insert_own" on customers for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "customers_update_own" on customers for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "customers_delete_own" on customers for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "salesmen_select_own" on salesmen for select to authenticated using (user_id::text = auth.uid()::text);
create policy "salesmen_insert_own" on salesmen for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "salesmen_update_own" on salesmen for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "salesmen_delete_own" on salesmen for delete to authenticated using (user_id::text = auth.uid()::text);

create policy "shop_settings_select_own" on shop_settings for select to authenticated using (user_id::text = auth.uid()::text);
create policy "shop_settings_insert_own" on shop_settings for insert to authenticated with check (user_id::text = auth.uid()::text);
create policy "shop_settings_update_own" on shop_settings for update to authenticated using (user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "shop_settings_delete_own" on shop_settings for delete to authenticated using (user_id::text = auth.uid()::text);

grant select, insert on table web_qr_sessions to anon;
grant select, insert, update, delete on table web_qr_sessions to authenticated;
create policy "qr_insert_pending" on web_qr_sessions for insert to anon, authenticated with check (status = 'pending' or (auth.uid() is not null and user_id::text = auth.uid()::text));
create policy "qr_select_session" on web_qr_sessions for select to anon, authenticated using (expires_at is null or expires_at > now());
create policy "qr_approve_authenticated" on web_qr_sessions for update to authenticated using (status = 'pending' or user_id::text = auth.uid()::text) with check (user_id::text = auth.uid()::text);
create policy "qr_delete_own" on web_qr_sessions for delete to authenticated using (user_id::text = auth.uid()::text);

-- Atomic sale deduction scoped to auth.uid() ownership
create or replace function public.complete_sale_atomic(
  p_sale_id uuid,
  p_stock_updates jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_item jsonb;
  v_pid text;
  v_qty numeric;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if p_stock_updates is null or jsonb_typeof(p_stock_updates) <> 'array' then
    return;
  end if;
  for v_item in select * from jsonb_array_elements(p_stock_updates)
  loop
    v_pid := nullif(v_item->>'product_id', '');
    v_qty := coalesce((v_item->>'qty')::numeric, 0);
    if v_pid is not null and v_qty > 0 then
      update public.products
      set stock_qty = greatest(0, coalesce(stock_qty, 0) - v_qty),
          updated_at = now()
      where id::text = v_pid
        and user_id::text = v_uid;
    end if;
  end loop;
end;
$$;

revoke all on function public.complete_sale_atomic(uuid, jsonb) from public, anon;
grant execute on function public.complete_sale_atomic(uuid, jsonb) to authenticated;


drop function if exists public.hisabnexa_phone_login_lookup(text);
create or replace function public.hisabnexa_phone_login_lookup(p_phone text)
returns table(user_id uuid, email text, phone text, owner_name text, shop_name text)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_norm text := translate(coalesce(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789');
  v_digits text := regexp_replace(v_norm, '[^0-9]', '', 'g');
  v_tail text := right(v_digits, 10);
  v_tbl text;
  v_found record;
begin
  if length(v_tail) < 8 then
    return;
  end if;

  begin
    return query
    select
      u.id as user_id,
      u.email::text as email,
      coalesce(
        nullif(u.phone, ''),
        nullif(u.raw_user_meta_data->>'phone', ''),
        nullif(u.raw_user_meta_data->>'mobile', ''),
        nullif(u.raw_user_meta_data->>'phone_number', ''),
        nullif(u.raw_app_meta_data->>'phone', ''),
        ''
      )::text as phone,
      coalesce(
        nullif(u.raw_user_meta_data->>'owner_name', ''),
        nullif(u.raw_user_meta_data->>'name', ''),
        nullif(u.raw_user_meta_data->>'full_name', ''),
        'Owner'
      )::text as owner_name,
      coalesce(
        nullif(u.raw_user_meta_data->>'shop_name', ''),
        nullif(u.raw_user_meta_data->>'store_name', ''),
        'Shop'
      )::text as shop_name
    from auth.users u
    where right(regexp_replace(translate(coalesce(u.phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'phone_number', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'owner_phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'shop_phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'contact', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_app_meta_data->>'phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_app_meta_data->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(split_part(coalesce(u.email, ''), '@', 1), '[^0-9]', '', 'g'), 10) = v_tail
    limit 1;

    if found then
      return;
    end if;
  exception when others then
    null;
  end;

  foreach v_tbl in array array['profiles', 'user_profiles', 'users', 'app_users', 'owners', 'shops', 'shop_profiles', 'shop_settings', 'businesses', 'business_profiles', 'stores', 'merchants', 'accounts']
  loop
    if to_regclass('public.' || v_tbl) is null then
      continue;
    end if;

    begin
      for v_found in execute format(
        'select u.id as user_id,
                u.email::text as email,
                coalesce(nullif(j->>''phone'', ''''), nullif(j->>''mobile'', ''''), nullif(j->>''phone_number'', ''''), nullif(j->>''owner_phone'', ''''), nullif(j->>''shop_phone'', ''''), nullif(j->>''business_phone'', ''''), nullif(j->>''contact'', ''''), nullif(j->>''contact_no'', ''''), nullif(j->>''whatsapp'', ''''), nullif(j->>''tel'', ''''), u.phone, '''')::text as phone,
                coalesce(nullif(j->>''owner_name'', ''''), nullif(j->>''name'', ''''), nullif(j->>''full_name'', ''''), nullif(u.raw_user_meta_data->>''owner_name'', ''''), ''Owner'')::text as owner_name,
                coalesce(nullif(j->>''shop_name'', ''''), nullif(j->>''store_name'', ''''), nullif(j->>''business_name'', ''''), nullif(u.raw_user_meta_data->>''shop_name'', ''''), ''Shop'')::text as shop_name
         from public.%I t
         cross join lateral to_jsonb(t) as j
         join auth.users u on u.id::text = coalesce(
           nullif(j->>''user_id'', ''''),
           nullif(j->>''owner_id'', ''''),
           nullif(j->>''auth_id'', ''''),
           nullif(j->>''auth_user_id'', ''''),
           nullif(j->>''uid'', ''''),
           nullif(j->>''created_by'', ''''),
           nullif(j->>''id'', '''')
         )
         where right(regexp_replace(translate(coalesce(j->>''phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''mobile'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''phone_number'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''owner_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''shop_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''business_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''contact'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''contact_no'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''whatsapp'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''tel'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
         limit 1',
        v_tbl
      ) using v_tail
      loop
        user_id := v_found.user_id;
        email := v_found.email;
        phone := v_found.phone;
        owner_name := v_found.owner_name;
        shop_name := v_found.shop_name;
        return next;
        return;
      end loop;
    exception when others then
      continue;
    end;

    if to_regclass('public.businesses') is not null and v_tbl <> 'businesses' then
      begin
        for v_found in execute format(
          'select u.id as user_id,
                  u.email::text as email,
                  coalesce(nullif(j->>''phone'', ''''), nullif(j->>''mobile'', ''''), nullif(j->>''phone_number'', ''''), nullif(j->>''owner_phone'', ''''), nullif(j->>''shop_phone'', ''''), nullif(j->>''business_phone'', ''''), nullif(j->>''contact'', ''''), nullif(j->>''contact_no'', ''''), nullif(j->>''whatsapp'', ''''), nullif(j->>''tel'', ''''), u.phone, '''')::text as phone,
                  coalesce(nullif(j->>''owner_name'', ''''), nullif(j->>''name'', ''''), nullif(j->>''full_name'', ''''), nullif(u.raw_user_meta_data->>''owner_name'', ''''), ''Owner'')::text as owner_name,
                  coalesce(nullif(j->>''shop_name'', ''''), nullif(j->>''store_name'', ''''), nullif(j->>''business_name'', ''''), nullif(bj->>''shop_name'', ''''), nullif(bj->>''business_name'', ''''), nullif(bj->>''name'', ''''), ''Shop'')::text as shop_name
           from public.%I t
           cross join lateral to_jsonb(t) as j
           join public.businesses b on to_jsonb(b)->>''id'' = nullif(j->>''business_id'', '''')
           cross join lateral to_jsonb(b) as bj
           join auth.users u on u.id::text = coalesce(nullif(bj->>''owner_id'', ''''), nullif(bj->>''user_id'', ''''), nullif(bj->>''created_by'', ''''))
           where right(regexp_replace(translate(coalesce(j->>''phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''mobile'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''phone_number'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''shop_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''owner_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''business_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''contact'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''contact_no'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''whatsapp'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''tel'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
           limit 1',
          v_tbl
        ) using v_tail
        loop
          user_id := v_found.user_id;
          email := v_found.email;
          phone := v_found.phone;
          owner_name := v_found.owner_name;
          shop_name := v_found.shop_name;
          return next;
          return;
        end loop;
      exception when others then
        continue;
      end;
    end if;
  end loop;
end;
$$;

grant execute on function public.hisabnexa_phone_login_lookup(text) to anon, authenticated;

drop function if exists public.hisabnexa_salesman_login(text, text);
create or replace function public.hisabnexa_salesman_login(p_phone text, p_password text)
returns table(
  id text,
  user_id text,
  business_id text,
  name text,
  phone text,
  active boolean,
  hide_phone boolean,
  permissions jsonb
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_norm text := translate(coalesce(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789');
  v_tail text := right(regexp_replace(v_norm, '[^0-9]', '', 'g'), 10);
  v_rec record;
  v_j jsonb;
  v_stored text;
  v_matched boolean;
  v_blocked boolean;
  v_active boolean;
begin
  if to_regclass('public.salesmen') is null or length(v_tail) < 8 or coalesce(p_password, '') = '' then
    return;
  end if;

  for v_rec in select to_jsonb(s) as j from public.salesmen s
  loop
    v_j := v_rec.j;
    if right(regexp_replace(translate(coalesce(v_j->>'phone', v_j->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) <> v_tail then
      continue;
    end if;

    v_stored := coalesce(v_j->>'password', '');
    v_matched := v_stored <> '' and (
      v_stored = p_password
      or lower(v_stored) = encode(digest(p_password, 'sha256'), 'hex')
    );

    if v_matched then
      v_blocked := coalesce((v_j->>'is_blocked')::boolean, false)
        or coalesce((v_j->>'blocked')::boolean, false)
        or lower(coalesce(v_j->>'status', '')) = 'blocked';
      v_active := case
        when v_blocked then false
        when v_j ? 'active' and v_j->>'active' is not null then (v_j->>'active')::boolean
        when v_j ? 'is_active' and v_j->>'is_active' is not null then (v_j->>'is_active')::boolean
        else true
      end;

      id := coalesce(v_j->>'id', '');
      user_id := nullif(coalesce(v_j->>'user_id', v_j->>'owner_id', ''), '');
      business_id := nullif(coalesce(v_j->>'business_id', ''), '');
      name := coalesce(v_j->>'name', v_j->>'salesman_name', 'Salesman');
      phone := coalesce(v_j->>'phone', v_j->>'mobile', p_phone);
      active := v_active;
      hide_phone := coalesce((v_j->>'hide_phone')::boolean, (v_j->>'hidePhone')::boolean, false);
      permissions := case
        when jsonb_typeof(v_j->'permissions') = 'object' then v_j->'permissions'
        else '{}'::jsonb
      end;
      return next;
      return;
    end if;
  end loop;
end;
$$;

grant execute on function public.hisabnexa_salesman_login(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
`;

export const HISABNEXA_LOGIN_FIX_SQL = `-- Run once in Supabase SQL Editor to enable Web Phone Login & Salesman Login
create extension if not exists pgcrypto;

drop function if exists public.hisabnexa_phone_login_lookup(text);
create or replace function public.hisabnexa_phone_login_lookup(p_phone text)
returns table(user_id uuid, email text, phone text, owner_name text, shop_name text)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_norm text := translate(coalesce(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789');
  v_digits text := regexp_replace(v_norm, '[^0-9]', '', 'g');
  v_tail text := right(v_digits, 10);
  v_tbl text;
  v_found record;
begin
  if length(v_tail) < 8 then
    return;
  end if;

  begin
    return query
    select
      u.id as user_id,
      u.email::text as email,
      coalesce(
        nullif(u.phone, ''),
        nullif(u.raw_user_meta_data->>'phone', ''),
        nullif(u.raw_user_meta_data->>'mobile', ''),
        nullif(u.raw_user_meta_data->>'phone_number', ''),
        nullif(u.raw_app_meta_data->>'phone', ''),
        ''
      )::text as phone,
      coalesce(
        nullif(u.raw_user_meta_data->>'owner_name', ''),
        nullif(u.raw_user_meta_data->>'name', ''),
        nullif(u.raw_user_meta_data->>'full_name', ''),
        'Owner'
      )::text as owner_name,
      coalesce(
        nullif(u.raw_user_meta_data->>'shop_name', ''),
        nullif(u.raw_user_meta_data->>'store_name', ''),
        'Shop'
      )::text as shop_name
    from auth.users u
    where right(regexp_replace(translate(coalesce(u.phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'phone_number', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'owner_phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'shop_phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_user_meta_data->>'contact', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_app_meta_data->>'phone', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(translate(coalesce(u.raw_app_meta_data->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) = v_tail
       or right(regexp_replace(split_part(coalesce(u.email, ''), '@', 1), '[^0-9]', '', 'g'), 10) = v_tail
    limit 1;

    if found then
      return;
    end if;
  exception when others then
    null;
  end;

  foreach v_tbl in array array['profiles', 'user_profiles', 'users', 'app_users', 'owners', 'shops', 'shop_profiles', 'shop_settings', 'businesses', 'business_profiles', 'stores', 'merchants', 'accounts']
  loop
    if to_regclass('public.' || v_tbl) is null then
      continue;
    end if;

    begin
      for v_found in execute format(
        'select u.id as user_id,
                u.email::text as email,
                coalesce(nullif(j->>''phone'', ''''), nullif(j->>''mobile'', ''''), nullif(j->>''phone_number'', ''''), nullif(j->>''owner_phone'', ''''), nullif(j->>''shop_phone'', ''''), nullif(j->>''business_phone'', ''''), nullif(j->>''contact'', ''''), nullif(j->>''contact_no'', ''''), nullif(j->>''whatsapp'', ''''), nullif(j->>''tel'', ''''), u.phone, '''')::text as phone,
                coalesce(nullif(j->>''owner_name'', ''''), nullif(j->>''name'', ''''), nullif(j->>''full_name'', ''''), nullif(u.raw_user_meta_data->>''owner_name'', ''''), ''Owner'')::text as owner_name,
                coalesce(nullif(j->>''shop_name'', ''''), nullif(j->>''store_name'', ''''), nullif(j->>''business_name'', ''''), nullif(u.raw_user_meta_data->>''shop_name'', ''''), ''Shop'')::text as shop_name
         from public.%I t
         cross join lateral to_jsonb(t) as j
         join auth.users u on u.id::text = coalesce(
           nullif(j->>''user_id'', ''''),
           nullif(j->>''owner_id'', ''''),
           nullif(j->>''auth_id'', ''''),
           nullif(j->>''auth_user_id'', ''''),
           nullif(j->>''uid'', ''''),
           nullif(j->>''created_by'', ''''),
           nullif(j->>''id'', '''')
         )
         where right(regexp_replace(translate(coalesce(j->>''phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''mobile'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''phone_number'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''owner_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''shop_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''business_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''contact'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''contact_no'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''whatsapp'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
            or right(regexp_replace(translate(coalesce(j->>''tel'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
         limit 1',
        v_tbl
      ) using v_tail
      loop
        user_id := v_found.user_id;
        email := v_found.email;
        phone := v_found.phone;
        owner_name := v_found.owner_name;
        shop_name := v_found.shop_name;
        return next;
        return;
      end loop;
    exception when others then
      continue;
    end;

    if to_regclass('public.businesses') is not null and v_tbl <> 'businesses' then
      begin
        for v_found in execute format(
          'select u.id as user_id,
                  u.email::text as email,
                  coalesce(nullif(j->>''phone'', ''''), nullif(j->>''mobile'', ''''), nullif(j->>''phone_number'', ''''), nullif(j->>''owner_phone'', ''''), nullif(j->>''shop_phone'', ''''), nullif(j->>''business_phone'', ''''), nullif(j->>''contact'', ''''), nullif(j->>''contact_no'', ''''), nullif(j->>''whatsapp'', ''''), nullif(j->>''tel'', ''''), u.phone, '''')::text as phone,
                  coalesce(nullif(j->>''owner_name'', ''''), nullif(j->>''name'', ''''), nullif(j->>''full_name'', ''''), nullif(u.raw_user_meta_data->>''owner_name'', ''''), ''Owner'')::text as owner_name,
                  coalesce(nullif(j->>''shop_name'', ''''), nullif(j->>''store_name'', ''''), nullif(j->>''business_name'', ''''), nullif(bj->>''shop_name'', ''''), nullif(bj->>''business_name'', ''''), nullif(bj->>''name'', ''''), ''Shop'')::text as shop_name
           from public.%I t
           cross join lateral to_jsonb(t) as j
           join public.businesses b on to_jsonb(b)->>''id'' = nullif(j->>''business_id'', '''')
           cross join lateral to_jsonb(b) as bj
           join auth.users u on u.id::text = coalesce(nullif(bj->>''owner_id'', ''''), nullif(bj->>''user_id'', ''''), nullif(bj->>''created_by'', ''''))
           where right(regexp_replace(translate(coalesce(j->>''phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''mobile'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''phone_number'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''shop_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''owner_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''business_phone'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''contact'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''contact_no'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''whatsapp'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
              or right(regexp_replace(translate(coalesce(j->>''tel'', ''''), ''০১২৩৪৫৬৭৮৯'', ''0123456789''), ''[^0-9]'', '''', ''g''), 10) = $1
           limit 1',
          v_tbl
        ) using v_tail
        loop
          user_id := v_found.user_id;
          email := v_found.email;
          phone := v_found.phone;
          owner_name := v_found.owner_name;
          shop_name := v_found.shop_name;
          return next;
          return;
        end loop;
      exception when others then
        continue;
      end;
    end if;
  end loop;
end;
$$;

create table if not exists public.hisabnexa_salesman_sessions (
  token_hash text primary key,
  salesman_id text not null,
  owner_user_id text,
  business_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.hisabnexa_salesman_sessions enable row level security;
revoke all on table public.hisabnexa_salesman_sessions from public, anon, authenticated;

create or replace function public._hisabnexa_resolve_parent_shop(p_owner_uid text, p_biz_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tbl text;
  v_j jsonb;
  v_shop_name text := '';
  v_shop_phone text := '';
  v_owner_phone text := '';
  v_shop_address text := '';
  v_shop_logo_url text := '';
  v_resolved_biz text := coalesce(nullif(p_biz_id, ''), '');
  v_resolved_owner text := coalesce(nullif(p_owner_uid, ''), '');
  v_cand_name text;
  v_cand_phone text;
  v_cand_addr text;
  v_cand_logo text;
  v_is_shop boolean;
  v_rows jsonb := '[]'::jsonb;
begin
  foreach v_tbl in array array['shop_settings', 'businesses', 'shops', 'stores', 'profiles', 'user_profiles', 'users']
  loop
    if to_regclass('public.' || v_tbl) is null then
      continue;
    end if;
    v_is_shop := v_tbl in ('shop_settings', 'businesses', 'shops', 'stores');
    begin
      for v_j in execute format(
        'select to_jsonb(t) from public.%I t
         where ($1 <> '''' and (
                  coalesce(to_jsonb(t)->>''user_id'', '''') = $1
               or coalesce(to_jsonb(t)->>''owner_id'', '''') = $1
               or coalesce(to_jsonb(t)->>''created_by'', '''') = $1
               or coalesce(to_jsonb(t)->>''id'', '''') = $1
               ))
            or ($2 <> '''' and (
                  coalesce(to_jsonb(t)->>''business_id'', '''') = $2
               or coalesce(to_jsonb(t)->>''id'', '''') = $2
               ))
         limit 3',
        v_tbl
      ) using v_resolved_owner, v_resolved_biz
      loop
        if v_resolved_biz = '' then
          v_resolved_biz := coalesce(nullif(v_j->>'business_id', ''), case when v_tbl in ('businesses', 'shops') then nullif(v_j->>'id', '') else '' end, '');
        end if;
        if v_resolved_owner = '' then
          v_resolved_owner := coalesce(nullif(v_j->>'user_id', ''), nullif(v_j->>'owner_id', ''), nullif(v_j->>'created_by', ''), '');
        end if;

        v_cand_name := coalesce(
          nullif(btrim(v_j->>'shop_name'), ''),
          nullif(btrim(v_j->>'store_name'), ''),
          nullif(btrim(v_j->>'business_name'), ''),
          case when v_is_shop then nullif(btrim(v_j->>'name'), '') else null end,
          ''
        );
        if v_shop_name = '' and v_cand_name <> '' and lower(v_cand_name) not in ('shop', 'my shop', 'hisabnexa', 'hisab nexa', 'default') then
          v_shop_name := v_cand_name;
        end if;

        v_cand_phone := coalesce(
          nullif(btrim(v_j->>'shop_phone'), ''),
          nullif(btrim(v_j->>'business_phone'), ''),
          nullif(btrim(v_j->>'store_phone'), ''),
          nullif(btrim(v_j->>'phone'), ''),
          nullif(btrim(v_j->>'mobile'), ''),
          nullif(btrim(v_j->>'contact'), ''),
          ''
        );
        if v_is_shop then
          if v_shop_phone = '' and v_cand_phone <> '' then
            v_shop_phone := v_cand_phone;
          end if;
        else
          if v_owner_phone = '' and v_cand_phone <> '' then
            v_owner_phone := v_cand_phone;
          end if;
          if v_shop_phone = '' and nullif(btrim(v_j->>'shop_phone'), '') is not null then
            v_shop_phone := btrim(v_j->>'shop_phone');
          end if;
        end if;

        v_cand_addr := coalesce(nullif(btrim(v_j->>'address'), ''), nullif(btrim(v_j->>'shop_address'), ''), nullif(btrim(v_j->>'business_address'), ''), '');
        if v_shop_address = '' and v_cand_addr <> '' then
          v_shop_address := v_cand_addr;
        end if;

        v_cand_logo := coalesce(nullif(btrim(v_j->>'logo_url'), ''), nullif(btrim(v_j->>'logoUrl'), ''), nullif(btrim(v_j->>'shop_logo'), ''), '');
        if v_shop_logo_url = '' and v_cand_logo <> '' then
          v_shop_logo_url := v_cand_logo;
        end if;

        if v_tbl = 'shop_settings' or (v_is_shop and jsonb_array_length(v_rows) < 5) then
          v_rows := v_rows || jsonb_build_array(v_j);
        end if;
      end loop;
    exception when others then
      continue;
    end;
  end loop;

  if v_shop_phone = '' then
    v_shop_phone := v_owner_phone;
  end if;
  if v_owner_phone = '' then
    v_owner_phone := v_shop_phone;
  end if;

  return jsonb_build_object(
    'owner_user_id', nullif(v_resolved_owner, ''),
    'business_id', nullif(v_resolved_biz, ''),
    'shop_name', nullif(v_shop_name, ''),
    'shop_phone', nullif(v_shop_phone, ''),
    'owner_phone', nullif(v_owner_phone, ''),
    'shop_address', nullif(v_shop_address, ''),
    'shop_logo_url', nullif(v_shop_logo_url, ''),
    'rows', v_rows
  );
end;
$$;
revoke all on function public._hisabnexa_resolve_parent_shop(text, text) from public, anon, authenticated;

drop function if exists public.hisabnexa_salesman_login(text, text);
create or replace function public.hisabnexa_salesman_login(p_phone text, p_password text)
returns table(
  id text,
  user_id text,
  business_id text,
  name text,
  phone text,
  active boolean,
  hide_phone boolean,
  permissions jsonb,
  session_token text,
  shop_name text,
  shop_phone text,
  owner_phone text,
  shop_address text,
  shop_logo_url text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_norm text := translate(coalesce(p_phone, ''), '০১২৩৪৫৬৭৮৯', '0123456789');
  v_tail text := right(regexp_replace(v_norm, '[^0-9]', '', 'g'), 10);
  v_rec record;
  v_j jsonb;
  v_stored text;
  v_matched boolean;
  v_blocked boolean;
  v_active boolean;
  v_owner_uid text;
  v_biz_id text;
  v_parent jsonb;
  v_token text;
  v_token_hash text;
begin
  if to_regclass('public.salesmen') is null or length(v_tail) < 8 or coalesce(p_password, '') = '' then
    return;
  end if;

  delete from public.hisabnexa_salesman_sessions where expires_at < now();

  for v_rec in select to_jsonb(s) as j from public.salesmen s
  loop
    v_j := v_rec.j;
    if right(regexp_replace(translate(coalesce(v_j->>'phone', v_j->>'mobile', ''), '০১২৩৪৫৬৭৮৯', '0123456789'), '[^0-9]', '', 'g'), 10) <> v_tail then
      continue;
    end if;

    v_stored := coalesce(v_j->>'password', '');
    v_matched := false;
    if v_stored <> '' then
      if v_stored = p_password then
        v_matched := true;
      else
        begin
          v_matched := lower(v_stored) = encode(extensions.digest(p_password, 'sha256'), 'hex');
        exception when others then
          v_matched := false;
        end;
      end if;
    end if;

    if v_matched then
      v_blocked := coalesce((v_j->>'is_blocked')::boolean, false)
        or coalesce((v_j->>'blocked')::boolean, false)
        or lower(coalesce(v_j->>'status', '')) = 'blocked';
      v_active := case
        when v_blocked then false
        when v_j ? 'active' and v_j->>'active' is not null then (v_j->>'active')::boolean
        when v_j ? 'is_active' and v_j->>'is_active' is not null then (v_j->>'is_active')::boolean
        else true
      end;

      v_owner_uid := nullif(coalesce(
        nullif(v_j->>'user_id', ''),
        nullif(v_j->>'owner_id', ''),
        nullif(v_j->>'shop_id', ''),
        nullif(v_j->>'created_by', ''),
        ''
      ), '');
      v_biz_id := nullif(coalesce(v_j->>'business_id', ''), '');
      v_parent := public._hisabnexa_resolve_parent_shop(v_owner_uid, v_biz_id);
      v_owner_uid := coalesce(v_owner_uid, nullif(v_parent->>'owner_user_id', ''));
      v_biz_id := coalesce(v_biz_id, nullif(v_parent->>'business_id', ''));

      v_token := null;
      if v_active then
        v_token := encode(extensions.gen_random_bytes(32), 'hex');
        v_token_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
        insert into public.hisabnexa_salesman_sessions(token_hash, salesman_id, owner_user_id, business_id, expires_at)
        values (v_token_hash, coalesce(v_j->>'id', ''), v_owner_uid, v_biz_id, now() + interval '12 hours');
      end if;

      id := coalesce(v_j->>'id', '');
      user_id := v_owner_uid;
      business_id := v_biz_id;
      name := coalesce(nullif(v_j->>'name', ''), nullif(v_j->>'salesman_name', ''), 'Salesman');
      phone := coalesce(nullif(v_j->>'phone', ''), nullif(v_j->>'mobile', ''), p_phone);
      active := v_active;
      hide_phone := coalesce((v_j->>'hide_phone')::boolean, (v_j->>'hidePhone')::boolean, false);
      permissions := case
        when jsonb_typeof(v_j->'permissions') = 'object' then v_j->'permissions'
        else '{}'::jsonb
      end;
      session_token := v_token;
      shop_name := coalesce(nullif(v_parent->>'shop_name', ''), nullif(v_j->>'shop_name', ''));
      shop_phone := coalesce(nullif(v_parent->>'shop_phone', ''), nullif(v_j->>'shop_phone', ''));
      owner_phone := coalesce(nullif(v_parent->>'owner_phone', ''), nullif(v_j->>'owner_phone', ''));
      shop_address := nullif(v_parent->>'shop_address', '');
      shop_logo_url := nullif(v_parent->>'shop_logo_url', '');
      return next;
      return;
    end if;
  end loop;
end;
$$;

drop function if exists public.hisabnexa_salesman_logout(text);
create or replace function public.hisabnexa_salesman_logout(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
begin
  if coalesce(p_token, '') = '' then
    return false;
  end if;
  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  delete from public.hisabnexa_salesman_sessions where token_hash = v_hash;
  return true;
end;
$$;

drop function if exists public.hisabnexa_salesman_fetch_data(text);
create or replace function public.hisabnexa_salesman_fetch_data(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_sess record;
  v_sm jsonb;
  v_blocked boolean;
  v_active boolean;
  v_owner_uid text;
  v_biz_id text;
  v_parent jsonb;
  v_products jsonb := '[]'::jsonb;
  v_sales jsonb := '[]'::jsonb;
  v_customers jsonb := '[]'::jsonb;
  v_stock_invoices jsonb := '[]'::jsonb;
  v_expenses jsonb := '[]'::jsonb;
  v_tbl text;
  v_rows jsonb;
  v_perms jsonb;
begin
  if coalesce(p_token, '') = '' or to_regclass('public.salesmen') is null then
    return jsonb_build_object('ok', false, 'error', 'Unauthorized');
  end if;

  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  select * into v_sess
  from public.hisabnexa_salesman_sessions
  where token_hash = v_hash and expires_at > now()
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Session expired');
  end if;

  select to_jsonb(s) into v_sm
  from public.salesmen s
  where to_jsonb(s)->>'id' = v_sess.salesman_id
  limit 1;

  if v_sm is null then
    return jsonb_build_object('ok', false, 'error', 'Account not found');
  end if;

  v_blocked := coalesce((v_sm->>'is_blocked')::boolean, false)
    or coalesce((v_sm->>'blocked')::boolean, false)
    or lower(coalesce(v_sm->>'status', '')) = 'blocked';
  v_active := case
    when v_blocked then false
    when v_sm ? 'active' and v_sm->>'active' is not null then (v_sm->>'active')::boolean
    when v_sm ? 'is_active' and v_sm->>'is_active' is not null then (v_sm->>'is_active')::boolean
    else true
  end;
  if not v_active then
    return jsonb_build_object('ok', false, 'error', 'Account blocked');
  end if;

  v_owner_uid := coalesce(nullif(v_sess.owner_user_id, ''), nullif(v_sm->>'user_id', ''), nullif(v_sm->>'owner_id', ''), nullif(v_sm->>'shop_id', ''), nullif(v_sm->>'created_by', ''), '');
  v_biz_id := coalesce(nullif(v_sess.business_id, ''), nullif(v_sm->>'business_id', ''), '');
  v_parent := public._hisabnexa_resolve_parent_shop(v_owner_uid, v_biz_id);
  v_owner_uid := coalesce(nullif(v_owner_uid, ''), nullif(v_parent->>'owner_user_id', ''), '');
  v_biz_id := coalesce(nullif(v_biz_id, ''), nullif(v_parent->>'business_id', ''), '');

  if v_owner_uid = '' and v_biz_id = '' then
    return jsonb_build_object('ok', false, 'error', 'Parent shop not linked');
  end if;

  v_perms := case when jsonb_typeof(v_sm->'permissions') = 'object' then v_sm->'permissions' else '{}'::jsonb end;

  foreach v_tbl in array array['products', 'sales', 'customers', 'stock_invoices', 'expenses']
  loop
    if to_regclass('public.' || v_tbl) is null then
      continue;
    end if;
    begin
      execute format(
        'select coalesce(jsonb_agg(sub.j), ''[]''::jsonb)
         from (
           select to_jsonb(t) as j
           from public.%I t
           where ($1 <> '''' and (
                    coalesce(to_jsonb(t)->>''user_id'', '''') = $1
                 or coalesce(to_jsonb(t)->>''owner_id'', '''') = $1
                 or coalesce(to_jsonb(t)->>''created_by'', '''') = $1
                 ))
              or ($2 <> '''' and (
                    coalesce(to_jsonb(t)->>''business_id'', '''') = $2
                 or coalesce(to_jsonb(t)->>''shop_id'', '''') = $2
                 ))
         ) sub',
        v_tbl
      ) into v_rows using v_owner_uid, v_biz_id;

      if v_tbl = 'products' then v_products := coalesce(v_rows, '[]'::jsonb);
      elsif v_tbl = 'sales' then v_sales := coalesce(v_rows, '[]'::jsonb);
      elsif v_tbl = 'customers' then v_customers := coalesce(v_rows, '[]'::jsonb);
      elsif v_tbl = 'stock_invoices' then v_stock_invoices := coalesce(v_rows, '[]'::jsonb);
      elsif v_tbl = 'expenses' then v_expenses := coalesce(v_rows, '[]'::jsonb);
      end if;
    exception when others then
      continue;
    end;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'owner_user_id', nullif(v_owner_uid, ''),
    'business_id', nullif(v_biz_id, ''),
    'shop_name', v_parent->'shop_name',
    'shop_phone', v_parent->'shop_phone',
    'owner_phone', v_parent->'owner_phone',
    'shop_address', v_parent->'shop_address',
    'shop_logo_url', v_parent->'shop_logo_url',
    'shop_settings', coalesce(v_parent->'rows', '[]'::jsonb),
    'salesman', jsonb_build_object(
      'id', v_sm->>'id',
      'name', coalesce(nullif(v_sm->>'name', ''), nullif(v_sm->>'salesman_name', ''), 'Salesman'),
      'phone', coalesce(nullif(v_sm->>'phone', ''), nullif(v_sm->>'mobile', ''), ''),
      'active', v_active,
      'hide_phone', coalesce((v_sm->>'hide_phone')::boolean, (v_sm->>'hidePhone')::boolean, false),
      'permissions', v_perms
    ),
    'products', v_products,
    'sales', v_sales,
    'customers', v_customers,
    'stock_invoices', v_stock_invoices,
    'expenses', v_expenses
  );
end;
$$;

drop function if exists public.hisabnexa_salesman_mutate(text, text, text, jsonb);
create or replace function public.hisabnexa_salesman_mutate(p_token text, p_table text, p_op text, p_row jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_sess record;
  v_sm jsonb;
  v_blocked boolean;
  v_active boolean;
  v_owner_uid text;
  v_biz_id text;
  v_perms jsonb;
  v_tbl text := lower(btrim(coalesce(p_table, '')));
  v_op text := lower(btrim(coalesce(p_op, 'upsert')));
  v_clean jsonb := coalesce(p_row, '{}'::jsonb);
  v_row_id text := nullif(btrim(coalesce(v_clean->>'id', '')), '');
  v_exists boolean := false;
  v_owned boolean := false;
  v_col_names text;
  v_upd_cols text;
  v_has_col boolean;
  v_can_do boolean := false;
  v_p_bool boolean;
begin
  if coalesce(p_token, '') = '' or to_regclass('public.salesmen') is null then
    return jsonb_build_object('ok', false, 'error', 'Unauthorized');
  end if;
  if v_tbl not in ('products', 'sales', 'customers', 'stock_invoices', 'expenses') then
    return jsonb_build_object('ok', false, 'error', 'Table not allowed');
  end if;
  if v_op not in ('upsert', 'update_stock') then
    return jsonb_build_object('ok', false, 'error', 'Operation not allowed');
  end if;
  if to_regclass('public.' || v_tbl) is null then
    return jsonb_build_object('ok', false, 'error', 'Table not found');
  end if;

  v_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  select * into v_sess
  from public.hisabnexa_salesman_sessions
  where token_hash = v_hash and expires_at > now()
  limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Session expired');
  end if;

  select to_jsonb(s) into v_sm
  from public.salesmen s
  where to_jsonb(s)->>'id' = v_sess.salesman_id
  limit 1;
  if v_sm is null then
    return jsonb_build_object('ok', false, 'error', 'Account not found');
  end if;

  v_blocked := coalesce((v_sm->>'is_blocked')::boolean, false)
    or coalesce((v_sm->>'blocked')::boolean, false)
    or lower(coalesce(v_sm->>'status', '')) = 'blocked';
  v_active := case
    when v_blocked then false
    when v_sm ? 'active' and v_sm->>'active' is not null then (v_sm->>'active')::boolean
    when v_sm ? 'is_active' and v_sm->>'is_active' is not null then (v_sm->>'is_active')::boolean
    else true
  end;
  if not v_active then
    return jsonb_build_object('ok', false, 'error', 'Account blocked');
  end if;

  v_owner_uid := coalesce(nullif(v_sess.owner_user_id, ''), nullif(v_sm->>'user_id', ''), nullif(v_sm->>'owner_id', ''), nullif(v_sm->>'shop_id', ''), nullif(v_sm->>'created_by', ''), '');
  v_biz_id := coalesce(nullif(v_sess.business_id, ''), nullif(v_sm->>'business_id', ''), '');
  v_perms := case when jsonb_typeof(v_sm->'permissions') = 'object' then v_sm->'permissions' else '{}'::jsonb end;

  if v_row_id is not null then
    execute format('select exists(select 1 from public.%I t where to_jsonb(t)->>''id'' = $1)', v_tbl)
      into v_exists using v_row_id;
    if v_exists then
      execute format(
        'select exists(
           select 1 from public.%I t
           where to_jsonb(t)->>''id'' = $1
             and (
               ($2 <> '''' and (coalesce(to_jsonb(t)->>''user_id'', '''') = $2 or coalesce(to_jsonb(t)->>''owner_id'', '''') = $2))
               or ($3 <> '''' and (coalesce(to_jsonb(t)->>''business_id'', '''') = $3 or coalesce(to_jsonb(t)->>''shop_id'', '''') = $3))
             )
         )',
        v_tbl
      ) into v_owned using v_row_id, v_owner_uid, v_biz_id;
      if not v_owned then
        return jsonb_build_object('ok', false, 'error', 'Forbidden record');
      end if;
    end if;
  end if;

  -- Check live permission flags (default-true only for keys matching DEFAULT_SALESMAN_PERMISSIONS)
  if v_tbl = 'products' and v_op = 'update_stock' then
    v_can_do := coalesce((v_perms->>'pos')::boolean, true)
      or coalesce((v_perms->>'manualSale')::boolean, true)
      or coalesce((v_perms->>'editProduct')::boolean, false)
      or coalesce((v_perms->>'addProduct')::boolean, true)
      or coalesce((v_perms->>'stockPurchase')::boolean, false);
  elsif v_tbl = 'products' then
    if v_exists then
      v_can_do := coalesce((v_perms->>'editProduct')::boolean, false)
        or coalesce((v_perms->>'stockPurchase')::boolean, false)
        or coalesce((v_perms->>'pos')::boolean, true)
        or coalesce((v_perms->>'manualSale')::boolean, true);
    else
      v_can_do := coalesce((v_perms->>'addProduct')::boolean, true)
        or coalesce((v_perms->>'stockPurchase')::boolean, false);
    end if;
  elsif v_tbl = 'sales' then
    v_can_do := coalesce((v_perms->>'pos')::boolean, true)
      or coalesce((v_perms->>'manualSale')::boolean, true)
      or coalesce((v_perms->>'dueList')::boolean, true)
      or coalesce((v_perms->>'addDue')::boolean, true);
  elsif v_tbl = 'customers' then
    v_can_do := coalesce((v_perms->>'customers')::boolean, true)
      or coalesce((v_perms->>'pos')::boolean, true)
      or coalesce((v_perms->>'manualSale')::boolean, true)
      or coalesce((v_perms->>'dueList')::boolean, true)
      or coalesce((v_perms->>'addDue')::boolean, true);
  elsif v_tbl = 'stock_invoices' then
    v_can_do := coalesce((v_perms->>'addProduct')::boolean, true)
      or coalesce((v_perms->>'stockPurchase')::boolean, false)
      or coalesce((v_perms->>'stockInvoices')::boolean, true);
  elsif v_tbl = 'expenses' then
    v_p_bool := coalesce((v_perms->>'expenses')::boolean, false);
    v_can_do := v_p_bool;
  end if;

  if not v_can_do then
    return jsonb_build_object('ok', false, 'error', 'Permission denied for this action');
  end if;

  -- Enforce verified parent shop ownership columns (never trust client tenant IDs)
  v_clean := v_clean - 'user_id' - 'owner_id' - 'business_id' - 'shop_id' - 'created_by';
  select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = v_tbl and column_name = 'user_id') into v_has_col;
  if v_has_col and v_owner_uid <> '' then v_clean := v_clean || jsonb_build_object('user_id', v_owner_uid); end if;
  select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = v_tbl and column_name = 'owner_id') into v_has_col;
  if v_has_col and v_owner_uid <> '' then v_clean := v_clean || jsonb_build_object('owner_id', v_owner_uid); end if;
  select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = v_tbl and column_name = 'business_id') into v_has_col;
  if v_has_col and v_biz_id <> '' then v_clean := v_clean || jsonb_build_object('business_id', v_biz_id); end if;

  if v_op = 'update_stock' then
    if v_row_id is null or not v_exists then
      return jsonb_build_object('ok', false, 'error', 'Product not found');
    end if;
    select string_agg(format('%I = r.%I', c.column_name, c.column_name), ', ')
    into v_upd_cols
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = v_tbl
      and v_clean ? c.column_name
      and c.column_name not in ('id', 'created_at', 'created_by', 'user_id', 'owner_id', 'business_id');

    if v_upd_cols is null then
      return jsonb_build_object('ok', true, 'id', v_row_id);
    end if;

    execute format(
      'update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where to_jsonb(t)->>''id'' = $2',
      v_tbl, v_upd_cols, v_tbl
    ) using v_clean, v_row_id;
    return jsonb_build_object('ok', true, 'id', v_row_id);
  end if;

  select string_agg(format('%I', c.column_name), ', ')
  into v_col_names
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = v_tbl
    and v_clean ? c.column_name;

  select string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ', ')
  into v_upd_cols
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = v_tbl
    and v_clean ? c.column_name
    and c.column_name not in ('id', 'created_at', 'created_by');

  if v_col_names is null then
    return jsonb_build_object('ok', false, 'error', 'No valid columns provided');
  end if;

  if v_upd_cols is not null then
    execute format(
      'insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (id) do update set %s',
      v_tbl, v_col_names, v_col_names, v_tbl, v_upd_cols
    ) using v_clean;
  else
    execute format(
      'insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (id) do nothing',
      v_tbl, v_col_names, v_col_names, v_tbl
    ) using v_clean;
  end if;

  return jsonb_build_object('ok', true, 'id', coalesce(v_row_id, ''));
exception when others then
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$$;

grant usage on schema public to anon, authenticated;
grant execute on function public.hisabnexa_phone_login_lookup(text) to anon, authenticated;
grant execute on function public.hisabnexa_salesman_login(text, text) to anon, authenticated;
grant execute on function public.hisabnexa_salesman_logout(text) to anon, authenticated;
grant execute on function public.hisabnexa_salesman_fetch_data(text) to anon, authenticated;
grant execute on function public.hisabnexa_salesman_mutate(text, text, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
`;

let cachedClient: SupabaseClient | null = null;
let cachedKeySignature = '';
const clientConfigMap = new WeakMap<SupabaseClient, SupabaseConfig>();
let authEpoch = 0;
let pendingSignOutPromise: Promise<void> | null = null;

export async function waitForPendingSignOut(): Promise<void> {
  if (pendingSignOutPromise) {
    try {
      await pendingSignOutPromise;
    } catch {
      // ignore sign-out errors
    }
  }
}

export function resetSupabaseClient() {
  cachedClient = null;
  cachedKeySignature = '';
}

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    return parsed.origin;
  } catch {
    return withProto.replace(/\/rest\/v1.*$/i, '').replace(/\/+$/, '');
  }
}

export function normalizeSupabaseKey(rawKey: string): string {
  return rawKey.trim().replace(/^["']|["']$/g, '').replace(/\s+/g, '');
}

export function getEnvSupabaseConfig(): SupabaseConfig {
  const url = normalizeSupabaseUrl(
    String(import.meta.env.VITE_SUPABASE_URL || '')
  );
  const key = normalizeSupabaseKey(
    String(
      import.meta.env.VITE_SUPABASE_ANON_KEY ||
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        ''
    )
  );
  const isSafePublicKey =
    Boolean(key) &&
    !key.startsWith('sb_secret_') &&
    !key.includes('service_role');

  if (url && isSafePublicKey) {
    return {
      projectUrl: url,
      publishableKey: key,
      enabled: true,
      tableMapping: DEFAULT_TABLE_MAPPING,
    };
  }

  return {
    projectUrl: '',
    publishableKey: '',
    enabled: false,
    tableMapping: DEFAULT_TABLE_MAPPING,
  };
}

function isLegacyJwtKey(key: string): boolean {
  return key.startsWith('eyJ') && key.split('.').length === 3;
}

const SALESMAN_TOKEN_STORAGE_KEY = 'hisabnexa_salesman_token';

export function migrateSessionStorageAuthToLocalStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToMove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (!k) continue;
      if (
        k === 'supabase.auth.token' ||
        (k.startsWith('sb-') && k.includes('auth-token')) ||
        k === SALESMAN_TOKEN_STORAGE_KEY
      ) {
        keysToMove.push(k);
      }
    }
    for (const k of keysToMove) {
      const val = window.sessionStorage.getItem(k);
      if (val && !window.localStorage.getItem(k)) {
        window.localStorage.setItem(k, val);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function hasPersistedSupabaseAuthToken(): boolean {
  if (typeof window === 'undefined') return false;
  migrateSessionStorageAuthToLocalStorage();
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) || '';
      if (
        k === 'supabase.auth.token' ||
        (k.startsWith('sb-') && k.includes('auth-token')) ||
        k === SALESMAN_TOKEN_STORAGE_KEY
      ) {
        const val = window.localStorage.getItem(k);
        if (val && val.trim() && val !== 'null') return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function clearAllSupabaseAuthStorage() {
  const removeMatching = (store: Storage | undefined) => {
    if (!store) return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (!key) continue;
        if (
          key === 'supabase.auth.token' ||
          (key.startsWith('sb-') && key.includes('auth-token')) ||
          key === 'hisabnexa_active_session' ||
          key === SALESMAN_TOKEN_STORAGE_KEY ||
          key.startsWith('hn_acct_cache_')
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => store.removeItem(k));
    } catch {
      // ignore storage errors
    }
  };
  if (typeof window !== 'undefined') {
    removeMatching(window.localStorage);
    removeMatching(window.sessionStorage);
  }
}

export function getSupabaseClient(config: SupabaseConfig): SupabaseClient | null {
  const url = normalizeSupabaseUrl(config.projectUrl || '');
  const key = normalizeSupabaseKey(config.publishableKey || '');
  if (!config.enabled || !url || !key) {
    return null;
  }
  const sig = `${url}::${key}`;
  if (!cachedClient || cachedKeySignature !== sig) {
    migrateSessionStorageAuthToLocalStorage();
    cachedClient = createClient(url, key, {
      auth: {
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    cachedKeySignature = sig;
  }
  clientConfigMap.set(cachedClient, {
    ...config,
    projectUrl: url,
    publishableKey: key,
  });
  return cachedClient;
}

export async function inspectSupabaseSchema(
  projectUrl: string,
  publishableKey: string,
  accessToken?: string
): Promise<{
  ok: boolean;
  normalizedUrl: string;
  tables: DiscoveredTable[];
  rpcs: string[];
  phoneAuthEnabled?: boolean;
  suggestedMapping: SupabaseTableMapping;
  error?: string;
}> {
  const cleanUrl = normalizeSupabaseUrl(projectUrl);
  const cleanKey = normalizeSupabaseKey(publishableKey);

  if (!cleanUrl || !cleanUrl.startsWith('http')) {
    return {
      ok: false,
      normalizedUrl: cleanUrl,
      tables: [],
      rpcs: [],
      suggestedMapping: DEFAULT_TABLE_MAPPING,
      error: 'সঠিক Supabase Project URL দিন (যেমন: https://xxxx.supabase.co)',
    };
  }
  if (!cleanKey) {
    return {
      ok: false,
      normalizedUrl: cleanUrl,
      tables: [],
      rpcs: [],
      suggestedMapping: DEFAULT_TABLE_MAPPING,
      error: 'Supabase Publishable / Anon Key দিন।',
    };
  }

  if (cleanKey.startsWith('sb_secret_') || cleanKey.includes('service_role')) {
    return {
      ok: false,
      normalizedUrl: cleanUrl,
      tables: [],
      rpcs: [],
      suggestedMapping: DEFAULT_TABLE_MAPPING,
      error: 'দয়া করে Secret Key নয়, Supabase Publishable Key (sb_publishable_... বা anon key) ব্যবহার করুন।',
    };
  }

  const hasUserToken = Boolean(accessToken && accessToken.trim());
  const headers: Record<string, string> = {
    apikey: cleanKey,
    Accept: 'application/openapi+json',
  };
  // Prefer the authenticated user's JWT so RLS-protected tables appear in OpenAPI;
  // only attach a legacy JWT anon key when no user token is available.
  if (hasUserToken) {
    headers.Authorization = `Bearer ${accessToken!.trim()}`;
  } else if (isLegacyJwtKey(cleanKey)) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const [res, authRes] = await Promise.all([
      fetch(`${cleanUrl}/rest/v1/`, { headers, signal: controller.signal }),
      fetch(`${cleanUrl}/auth/v1/settings`, {
        headers: { apikey: cleanKey },
        signal: controller.signal,
      }).catch(() => null),
    ]);
    clearTimeout(timeoutId);

    let phoneAuthEnabled: boolean | undefined;
    if (authRes && authRes.ok) {
      try {
        const authJson = await authRes.json();
        if (typeof authJson?.external?.phone === 'boolean') {
          phoneAuthEnabled = authJson.external.phone;
        }
      } catch {
        // ignore
      }
    }

    if (res.ok) {
      const spec = await res.json();
      const definitions = spec?.definitions || spec?.components?.schemas || {};
      const paths = spec?.paths || {};

      const tableMap = new Map<string, string[]>();
      const rpcs: string[] = [];
      Object.keys(paths).forEach((p) => {
        const name = p.replace(/^\//, '');
        if (!name) return;
        if (name.startsWith('rpc/')) {
          rpcs.push(name.slice(4));
          return;
        }
        const def = definitions[name];
        const props = def?.properties || {};
        const cols = Object.keys(props);
        tableMap.set(name, cols);
        if (cols.length > 0) {
          const typeMap = new Map<string, { type?: string; format?: string }>();
          cols.forEach((col) => {
            typeMap.set(col, {
              type: props[col]?.type,
              format: props[col]?.format,
            });
          });
          discoveredColumnTypesCache.set(name, typeMap);
        }
      });

      if (tableMap.size === 0 && Object.keys(definitions).length > 0) {
        Object.entries(definitions).forEach(([name, def]: [string, any]) => {
          const props = def?.properties || {};
          const cols = Object.keys(props);
          tableMap.set(name, cols);
          if (cols.length > 0) {
            const typeMap = new Map<string, { type?: string; format?: string }>();
            cols.forEach((col) => {
              typeMap.set(col, {
                type: props[col]?.type,
                format: props[col]?.format,
              });
            });
            discoveredColumnTypesCache.set(name, typeMap);
          }
        });
      }

      const tables: DiscoveredTable[] = Array.from(tableMap.entries()).map(([name, columns]) => {
        // Only cache the authoritative table allowlist & columns when queried with an authenticated JWT.
        // An unauthenticated (anon) OpenAPI response omits RLS-protected tables and must never poison caches.
        if (hasUserToken) {
          discoveredTablesListCache.add(name);
          if (columns.length > 0) {
            discoveredColumnsCache.set(name, new Set(columns));
          }
        }
        return { name, columns };
      });
      if (hasUserToken) {
        schemaHasAuthenticatedSnapshot = true;
        schemaLoadedForProject.add(`${cleanUrl}::${cleanKey}`);
      } else {
        anonSchemaCheckedForProject.add(`${cleanUrl}::${cleanKey}`);
      }

      const findMatch = (candidates: string[], fallback: string) => {
        for (const c of candidates) {
          const found = tables.find((t) => t.name.toLowerCase() === c);
          if (found) return found.name;
        }
        for (const c of candidates) {
          const found = tables.find((t) => t.name.toLowerCase().includes(c));
          if (found) return found.name;
        }
        return fallback;
      };

      const suggestedMapping: SupabaseTableMapping = {
        products: findMatch(['products', 'inventory', 'stock', 'items', 'product'], 'products'),
        sales: findMatch(['sales', 'invoices', 'orders', 'bills', 'sale'], 'sales'),
        customers: findMatch(['customers', 'clients', 'parties', 'customer'], 'customers'),
        salesmen: findMatch(['salesmen', 'salesman', 'staff', 'sellers', 'employees'], 'salesmen'),
        shopSettings: findMatch(
          ['shop_settings', 'shop_info', 'settings', 'shops', 'shop', 'profiles', 'profile'],
          'shop_settings'
        ),
        expenses: findMatch(['expenses', 'expense', 'costs', 'expenditures'], 'expenses'),
        stockInvoices: findMatch(['stock_invoices', 'stock_purchases', 'purchases', 'purchase_invoices'], 'stock_invoices'),
      };

      return {
        ok: true,
        normalizedUrl: cleanUrl,
        tables,
        rpcs,
        phoneAuthEnabled,
        suggestedMapping,
      };
    }

    if (authRes && authRes.ok) {
      if (hasUserToken) {
        schemaLoadedForProject.add(`${cleanUrl}::${cleanKey}`);
      } else {
        anonSchemaCheckedForProject.add(`${cleanUrl}::${cleanKey}`);
      }
      return {
        ok: true,
        normalizedUrl: cleanUrl,
        tables: [],
        rpcs: [],
        phoneAuthEnabled,
        suggestedMapping: DEFAULT_TABLE_MAPPING,
      };
    }

    const client = createClient(cleanUrl, cleanKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const probe = await client.from('products').select('*').limit(1);
    if (!probe.error || (probe.status !== 401 && probe.status !== 403)) {
      if (hasUserToken) {
        schemaLoadedForProject.add(`${cleanUrl}::${cleanKey}`);
      } else {
        anonSchemaCheckedForProject.add(`${cleanUrl}::${cleanKey}`);
      }
      return {
        ok: true,
        normalizedUrl: cleanUrl,
        tables: [],
        rpcs: [],
        phoneAuthEnabled,
        suggestedMapping: DEFAULT_TABLE_MAPPING,
      };
    }

    return {
      ok: false,
      normalizedUrl: cleanUrl,
      tables: [],
      rpcs: [],
      suggestedMapping: DEFAULT_TABLE_MAPPING,
      error: `Supabase কানেকশন ব্যর্থ হয়েছে (HTTP ${res.status})। Project URL (https://xxx.supabase.co) এবং Publishable Key (sb_publishable_... বা anon key) সঠিক কিনা যাচাই করুন।`,
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (hasUserToken) {
      schemaLoadedForProject.add(`${cleanUrl}::${cleanKey}`);
    } else {
      anonSchemaCheckedForProject.add(`${cleanUrl}::${cleanKey}`);
    }
    return {
      ok: false,
      normalizedUrl: cleanUrl,
      tables: [],
      rpcs: [],
      suggestedMapping: DEFAULT_TABLE_MAPPING,
      error: err?.message || 'নেটওয়ার্ক ত্রুটি — Supabase সার্ভারে পৌঁছানো যায়নি।',
    };
  }
}

// --- Row Normalizers (supports both snake_case & camelCase mobile schemas) ---

function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string') {
    let cur: unknown = val.trim();
    if (!cur) return [];
    // Unwrap up to 2 levels of JSON encoding (handles double-encoded jsonb/text strings)
    for (let depth = 0; depth < 2 && typeof cur === 'string'; depth++) {
      try {
        cur = JSON.parse(cur);
      } catch {
        break;
      }
    }
    if (Array.isArray(cur)) return cur as T[];
    if (cur && typeof cur === 'object') {
      const obj = cur as Record<string, any>;
      const nested =
        obj.items ?? obj.sale_items ?? obj.invoice_items ?? obj.order_items ?? obj.products ?? obj.data ?? obj.lines;
      if (Array.isArray(nested)) return nested as T[];
      return [];
    }
    // Parse PostgreSQL text[] array literals such as {"Midnight Black","Sky Blue"} or {Black,Blue}
    const rawTrimmed = val.trim();
    if (rawTrimmed.startsWith('{') && rawTrimmed.endsWith('}')) {
      const inner = rawTrimmed.slice(1, -1).trim();
      if (!inner) return [];
      const items: string[] = [];
      let buf = '';
      let inQuote = false;
      for (let i = 0; i < inner.length; i++) {
        const ch = inner[i];
        if (inQuote) {
          if (ch === '\\' && i + 1 < inner.length) {
            buf += inner[++i];
          } else if (ch === '"') {
            inQuote = false;
          } else {
            buf += ch;
          }
        } else if (ch === '"') {
          inQuote = true;
        } else if (ch === ',') {
          const clean = buf.trim();
          if (clean && clean.toUpperCase() !== 'NULL') items.push(clean);
          buf = '';
        } else {
          buf += ch;
        }
      }
      const last = buf.trim();
      if (last && last.toUpperCase() !== 'NULL') items.push(last);
      return items as unknown as T[];
    }
    return rawTrimmed ? (rawTrimmed.split(',').map((s) => s.trim()).filter(Boolean) as unknown as T[]) : [];
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, any>;
    const nested =
      obj.items ?? obj.sale_items ?? obj.invoice_items ?? obj.order_items ?? obj.products ?? obj.data ?? obj.lines;
    if (Array.isArray(nested)) return nested as T[];
  }
  return [];
}

const VALID_UNITS: ProductUnit[] = ['piece', 'kg', 'gram', 'liter', 'ml', 'packet', 'box'];

function normalizeUnitValue(raw: unknown): ProductUnit {
  const s = String(raw || '').trim().toLowerCase();
  if (VALID_UNITS.includes(s as ProductUnit)) return s as ProductUnit;
  if (['pcs', 'pc', 'pieces', 'পিস', 'unit'].includes(s)) return 'piece';
  if (['kilogram', 'kgs', 'কেজি'].includes(s)) return 'kg';
  if (['g', 'gm', 'gms', 'grams', 'গ্রাম'].includes(s)) return 'gram';
  if (['l', 'ltr', 'litre', 'liters', 'লিটার'].includes(s)) return 'liter';
  if (['milliliter', 'mls', 'মিলি'].includes(s)) return 'ml';
  if (['pkt', 'pack', 'packs', 'packets', 'প্যাকেট'].includes(s)) return 'packet';
  if (['bx', 'boxes', 'বক্স'].includes(s)) return 'box';
  return 'piece';
}

// Authoritative quantity extractor across Web & Mobile schemas
const STOCK_QTY_KEYS = [
  'stock_qty',
  'stockQty',
  'stock_quantity',
  'stockQuantity',
  'quantity',
  'qty',
  'stock',
  'available_qty',
  'availableQty',
  'available_stock',
  'availableStock',
  'current_stock',
  'currentStock',
  'current_qty',
  'currentQty',
  'qty_in_stock',
  'stock_count',
  'stockCount',
  'total_stock',
  'totalStock',
  'total_qty',
  'totalQty',
  'remaining_stock',
  'remaining_qty',
  'inventory_qty',
  'stock_balance',
  'closing_stock',
  'opening_stock',
  'stock_in_hand',
  'on_hand',
  'on_hand_qty',
  'qty_available',
  'available',
  'balance',
  'total_pcs',
  'piece_count',
  'in_stock',
  'pcs',
  'pieces',
  'units',
  'count',
];

function toAsciiDigits(str: string): string {
  return str.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}

function parseNumericMoney(val: unknown): number | null {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = toAsciiDigits(val)
      .replace(/[৳$€£,\s]/g, '')
      .replace(/^(?:bdt|tk|taka|rs\.?|inr|usd)/i, '')
      .trim();
    if (!cleaned) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function pickMoneyFromRow(row: Record<string, any>, keys: string[], fallback = 0): number {
  for (const key of keys) {
    const n = parseNumericMoney(row[key]);
    if (n !== null) return n;
  }
  return fallback;
}

function pickPreferredMoneyFromRow(row: Record<string, any>, keys: string[], fallback = 0): number {
  let firstNonNull: number | null = null;
  for (const key of keys) {
    const n = parseNumericMoney(row[key]);
    if (n !== null) {
      if (n > 0) return n;
      if (firstNonNull === null) firstNonNull = n;
    }
  }
  return firstNonNull !== null ? firstNonNull : fallback;
}

function parseNumericQty(val: unknown): number | null {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = toAsciiDigits(val).replace(/,/g, '').trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : null;
    }
    const leadMatch = trimmed.match(
      /^(-?\d+(?:\.\d+)?)\s*(?:pcs?\.?|pieces?|kgs?|gm?|grams?|ltr?s?|l|ml|pkt|packs?|packets?|bx|boxes?|units?|পিস|টি|টা|বক্স|কেজি|গ্রাম|লিটার|মিলি|প্যাকেট)?$/i
    );
    if (leadMatch) {
      const n = Number(leadMatch[1]);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

const LIVE_STOCK_QTY_KEYS = [
  'stock_qty',
  'stockQty',
  'stock_quantity',
  'stockQuantity',
  'current_stock',
  'currentStock',
  'current_qty',
  'currentQty',
  'available_stock',
  'availableStock',
  'available_qty',
  'availableQty',
  'remaining_stock',
  'remaining_qty',
  'stock_in_hand',
  'on_hand',
  'on_hand_qty',
  'qty_in_stock',
  'stock_balance',
  'closing_stock',
  'inventory_qty',
  'stock_count',
  'stockCount',
  'quantity',
  'qty',
  'stock',
];

function pickStockQtyFromRow(row: Record<string, any>): number {
  // Strictly prioritize exact live `stock_qty` column when explicitly stored on the DB row
  const directLiveCandidates: number[] = [];
  for (const key of LIVE_STOCK_QTY_KEYS) {
    const n = parseNumericQty(row[key]);
    if (n !== null) directLiveCandidates.push(n);
  }
  if (directLiveCandidates.length > 0) {
    // If the canonical `stock_qty` field is explicitly present and > 0, return it verbatim
    const canonical = parseNumericQty(row.stock_qty ?? row.stockQty);
    if (canonical !== null && canonical > 0) {
      return roundStockQty(canonical);
    }
    // If canonical `stock_qty` is absent/null, use the first live quantity column on the row
    if (canonical === null) {
      return roundStockQty(Math.max(0, directLiveCandidates[0]));
    }
    // If canonical `stock_qty` is explicitly 0, only fall back to mobile live columns when
    // mobile left canonical at its default 0 while storing real stock elsewhere
    // (completeSaleInSupabase now keeps all alias columns in sync on sale).
    const mobileLiveKeys = [
      'stock_quantity',
      'stockQuantity',
      'current_stock',
      'currentStock',
      'current_qty',
      'currentQty',
      'available_stock',
      'availableStock',
      'available_qty',
      'availableQty',
      'remaining_stock',
      'remaining_qty',
      'stock_in_hand',
      'on_hand',
      'on_hand_qty',
      'qty_in_stock',
      'stock_balance',
      'closing_stock',
      'inventory_qty',
      'stock_count',
      'stockCount',
      'quantity',
      'qty',
      'stock',
    ];
    for (const k of mobileLiveKeys) {
      const mVal = parseNumericQty(row[k]);
      if (mVal !== null && mVal > 0) {
        return roundStockQty(mVal);
      }
    }
    return roundStockQty(Math.max(0, canonical));
  }

  // Only inspect snapshot/fallback columns if NO live stock column exists on the row
  const fallbackCandidates: number[] = [];
  for (const key of STOCK_QTY_KEYS) {
    const n = parseNumericQty(row[key]);
    if (n !== null) fallbackCandidates.push(n);
  }
  if (fallbackCandidates.length > 0) {
    const positive = fallbackCandidates.find((n) => n > 0);
    return roundStockQty(Math.max(0, positive !== undefined ? positive : fallbackCandidates[0]));
  }

  // Fallback for mobile schemas that store quantities inside variants JSON array
  const variants = parseJsonArray<any>(row.variants ?? row.product_variants ?? row.stock_items);
  if (variants.length > 0) {
    let sum = 0;
    let foundVariantQty = false;
    for (const v of variants) {
      if (!v || typeof v !== 'object') continue;
      for (const k of LIVE_STOCK_QTY_KEYS) {
        const n = parseNumericQty(v[k]);
        if (n !== null) {
          sum += Math.max(0, n);
          foundVariantQty = true;
          break;
        }
      }
    }
    if (foundVariantQty) return roundStockQty(sum);
  }
  return 0;
}

export function normalizeProductRow(row: Record<string, any>): Product {
  const category = (row.category || row.product_type || row.type || 'mobile').toLowerCase() as ProductCategoryId;
  const barcode = String(row.barcode || row.barcode_number || row.qr_code || row.product_code || '');
  const rawCodeType = String(row.code_type || row.codeType || '').toLowerCase();
  const codeType: 'none' | 'barcode' | 'qr' =
    rawCodeType === 'qr' || rawCodeType === 'qrcode'
      ? 'qr'
      : rawCodeType === 'barcode'
      ? 'barcode'
      : barcode
      ? 'barcode'
      : 'none';

  const parsedStockQty = pickStockQtyFromRow(row);
  const parsedColorStocks = extractColorStocksFromRow(row) ?? normalizeColorStocksMap(row.color_stocks);
  const parsedColors = (() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const pushColor = (rawVal: string) => {
      for (const part of rawVal.split(/[,;|•·/\n&]+/)) {
        const clean = part
          .replace(/^["'{[\s]+|["'}\]\s]+$/g, '')
          .replace(/^[0-9০-৯]+[.)]\s*/, '')
          .replace(/^(?:colors?|colours?|কালারসমূহ|কালার|রঙসমূহ|রঙ|stock|স্টক)\s*[:=\-–—]+\s*/i, '')
          .replace(/\s*(?:[:=\-–—]+\s*[0-9০-৯]+(?:\.[0-9০-৯]+)?\s*(?:pcs?|pieces?|qty|units?|পিস|টি|টা)?|\(\s*[0-9০-৯]+(?:\.[0-9০-৯]+)?\s*(?:pcs?|pieces?|qty|units?|পিস|টি|টা)?\s*\))$/i, '')
          .trim();
        if (!clean) continue;
        if (/^\d+\s*(?:GB|TB|MB|RAM|ROM)?$/i.test(clean)) continue;
        const k = clean.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(clean);
      }
    };
    const extractFromEntry = (entry: unknown) => {
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) {
              parsed.forEach(extractFromEntry);
              return;
            }
            if (parsed && typeof parsed === 'object') {
              extractFromEntry(parsed);
              return;
            }
          } catch {
            // fall through to plain string parsing
          }
        }
        pushColor(entry);
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const obj = entry as Record<string, any>;
        const c =
          obj.color ??
          obj.colour ??
          obj.primary_color ??
          obj.primaryColor ??
          obj.primary_colour ??
          obj.main_color ??
          obj.mainColor ??
          obj.main_colour ??
          obj.first_color ??
          obj.firstColor ??
          obj.default_color ??
          obj.defaultColor ??
          obj.base_color ??
          obj.baseColor ??
          obj.selected_color ??
          obj.selectedColor ??
          obj.device_color ??
          obj.deviceColor ??
          obj.body_color ??
          obj.bodyColor ??
          obj.product_color ??
          obj.productColor ??
          obj.item_color ??
          obj.itemColor ??
          obj.color_name ??
          obj.colorName ??
          obj.colour_name ??
          obj.variant_color ??
          obj.variantColor ??
          obj.color_label ??
          obj.colour_label ??
          obj.color_value ??
          obj.colorValue ??
          obj.stock_color ??
          obj.stockColor ??
          obj.option_value ??
          obj.variant_name ??
          obj.variantName ??
          obj.name ??
          obj.label ??
          obj.title ??
          obj.value ??
          '';
        if (typeof c === 'string' && c.trim()) {
          pushColor(c);
        } else {
          // Plain map object like { "Black": 2, "Blue": "1 pcs" }
          for (const [ok, ov] of Object.entries(obj)) {
            const cleanK = String(ok || '').trim();
            if (!cleanK) continue;
            if (/^(?:id|ram|rom|storage|qty|quantity|stock|stock_qty|price|sku|imei|serial|unit|name|brand|model|category)$/i.test(cleanK)) continue;
            if (
              typeof ov === 'number' ||
              (typeof ov === 'string' &&
                /^\s*[0-9০-৯]+(?:\.[0-9০-৯]+)?\s*(?:pcs?|pieces?|qty|units?|পিস|টি|টা)?\s*$/i.test(ov))
            ) {
              pushColor(cleanK);
            }
          }
        }
      }
    };
    const colorSourceKeys = [
      'primary_color',
      'primaryColor',
      'primary_colour',
      'main_color',
      'mainColor',
      'main_colour',
      'first_color',
      'firstColor',
      'first_colour',
      'default_color',
      'defaultColor',
      'default_colour',
      'base_color',
      'baseColor',
      'base_colour',
      'initial_color',
      'initialColor',
      'active_color',
      'activeColor',
      'selected_color',
      'selectedColor',
      'selected_colour',
      'device_color',
      'deviceColor',
      'body_color',
      'bodyColor',
      'product_color',
      'productColor',
      'item_color',
      'itemColor',
      'stock_color',
      'stockColor',
      'color_name',
      'colorName',
      'colour_name',
      'colourName',
      'variant_color',
      'variantColor',
      'color_variant',
      'colorVariant',
      'color',
      'colour',
      'colors',
      'colours',
      'color_variants',
      'colorVariants',
      'colour_variants',
      'colourVariants',
      'variants',
      'product_variants',
      'available_colors',
      'selected_colors',
      'color_options',
      'product_colors',
      'variant_colors',
      'color_names',
      'stock_variants',
      'stock_items',
      'color_list',
      'colorList',
      'variant_list',
    ];
    const extractFromSource = (rawSrc: unknown) => {
      if (!rawSrc) return;
      if (typeof rawSrc === 'string') {
        const t = rawSrc.trim();
        if (t.startsWith('{') && t.endsWith('}') && t.includes(':')) {
          try {
            const parsedObj = JSON.parse(t);
            if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
              extractFromEntry(parsedObj);
              return;
            }
          } catch {
            // continue to parseJsonArray (handles PG text[] literals like {"Black","Blue"})
          }
        }
      } else if (typeof rawSrc === 'object' && !Array.isArray(rawSrc)) {
        extractFromEntry(rawSrc);
        return;
      }
      const parsedArr = parseJsonArray<unknown>(rawSrc);
      for (const entry of parsedArr) extractFromEntry(entry);
    };
    for (const srcKey of colorSourceKeys) {
      extractFromSource(row[srcKey]);
    }
    // Numbered color columns (0-indexed & 1-indexed: color_0..color_6, color0..color6)
    for (let i = 0; i <= 6; i++) {
      const cVal = row[`color_${i}`] ?? row[`color${i}`] ?? row[`colour_${i}`] ?? row[`colour${i}`];
      if (typeof cVal === 'string' && cVal.trim()) pushColor(cVal);
    }
    // Nested JSON objects (meta/options/attributes/specs/details/extra/custom_fields)
    for (const nestKey of ['options', 'attributes', 'specs', 'specifications', 'details', 'extra', 'extras', 'custom_fields', 'meta', 'metadata', 'info', 'properties']) {
      let nv = row[nestKey];
      if (!nv) continue;
      if (typeof nv === 'string') {
        const t = nv.trim();
        if (!t.startsWith('{') && !t.startsWith('[')) continue;
        try {
          nv = JSON.parse(t);
        } catch {
          continue;
        }
      }
      if (nv && typeof nv === 'object' && !Array.isArray(nv)) {
        const obj = nv as Record<string, any>;
        for (const srcKey of colorSourceKeys) {
          extractFromSource(obj[srcKey]);
        }
      }
    }
    if (parsedColorStocks) {
      for (const ck of Object.keys(parsedColorStocks)) {
        const clean = ck.trim();
        if (!clean) continue;
        const k = clean.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(clean);
      }
    }
    return out;
  })();

  // If exactly one color (commonly the 1st/primary color) is missing from colorStocks,
  // infer its exact remaining stock from total stockQty so its stock pill never shows blank.
  const finalColorStocks = (() => {
    if (!parsedColorStocks || Object.keys(parsedColorStocks).length === 0) return parsedColorStocks;
    if (parsedColors.length < 2) return parsedColorStocks;
    const stockKeySet = new Set(Object.keys(parsedColorStocks).map((k) => k.trim().toLowerCase()));
    const missingColors = parsedColors.filter((c) => !stockKeySet.has(c.trim().toLowerCase()));
    if (missingColors.length !== 1) return parsedColorStocks;
    const knownSum = Object.values(parsedColorStocks).reduce((s, v) => s + (Number(v) || 0), 0);
    if (parsedStockQty >= knownSum - 0.001) {
      const remaining = Math.max(0, roundStockQty(parsedStockQty - knownSum));
      return { [missingColors[0]]: remaining, ...parsedColorStocks };
    }
    return parsedColorStocks;
  })();

  return {
    id: String(row.id ?? row.product_id ?? crypto.randomUUID()),
    sku: row.sku || row.code || row.product_code || '',
    codeType,
    barcode,
    category,
    brand: row.brand || row.brand_name || row.company || row.company_name || '',
    model: row.model || row.model_name || '',
    name:
      row.name ||
      row.product_name ||
      row.item_name ||
      row.title ||
      [row.brand || row.company, row.model || row.model_name].filter(Boolean).join(' ') ||
      'Unnamed Product',
    unit: normalizeUnitValue(row.unit ?? row.product_unit ?? row.unit_name),
    ram: (() => {
      const extracted = extractRamRomFromRow(row);
      return extracted.ram;
    })(),
    rom: (() => {
      const extracted = extractRamRomFromRow(row);
      return extracted.rom;
    })(),
    colors: parsedColors,
    colorStocks: finalColorStocks,
    colorImeis: normalizeColorImeisMap(row.color_imeis ?? row.colorImeis ?? row.imei_by_color),
    supplierName: String(row.supplier_name ?? row.supplierName ?? row.supplier ?? '').trim() || undefined,
    supplierPhone: String(row.supplier_phone ?? row.supplierPhone ?? row.vendor_phone ?? '').trim() || undefined,
    imeiOrSerial: row.imei_or_serial || row.imei || row.serial || row.serial_number || '',
    purchasePrice: pickPreferredMoneyFromRow(row, [
      'purchase_price',
      'purchasePrice',
      'buy_price',
      'buying_price',
      'cost_price',
      'unit_cost',
      'purchase_rate',
      'buy_rate',
      'cost_rate',
      'cost',
      'dp',
      'tp',
    ]),
    sellingPrice: pickPreferredMoneyFromRow(row, [
      'selling_price',
      'sellingPrice',
      'sell_price',
      'sale_price',
      'sale_rate',
      'selling_rate',
      'price',
      'unit_price',
      'mrp',
      'rate',
    ]),
    stockQty: pickStockQtyFromRow(row),
    initialQty: (() => {
      for (const k of [
        'purchased_qty',
        'purchase_qty',
        'initial_qty',
        'initial_stock',
        'opening_stock',
        'opening_qty',
        'total_bought',
        'total_purchased_qty',
      ]) {
        const n = parseNumericQty(row[k]);
        if (n !== null && n > 0) return roundStockQty(n);
      }
      return undefined;
    })(),
    lowStockThreshold: roundStockQty(
      Number(
        row.low_stock_threshold ??
          row.lowStockThreshold ??
          row.min_stock ??
          row.min_qty ??
          row.alert_qty ??
          row.reorder_level ??
          5
      )
    ),
    entryDate: toLocalISODate(
      [
        row.entry_date,
        row.entryDate,
        row.purchase_date,
        row.purchaseDate,
        row.stock_date,
        row.added_date,
        row.date,
        row.created_at,
      ].find((v) => v !== undefined && v !== null && String(v).trim() !== '')
    ),
    imageUrl: row.image_url ?? row.imageUrl ?? row.image ?? '',
    issue: row.issue || row.problem || row.defect || row.condition_note || '',
    notes: row.notes || '',
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

const COLOR_STOCK_MAP_KEYS = [
  'color_stocks',
  'colorStocks',
  'color_stock',
  'colorStock',
  'colors_stock',
  'colorsStock',
  'variant_stocks',
  'variantStocks',
  'variants_stock',
  'colour_stocks',
  'colourStocks',
  'stock_by_color',
  'stockByColor',
  'color_quantities',
  'colorQuantities',
  'color_qty',
  'colorQty',
  'color_counts',
  'colorCounts',
  'color_map',
  'colorMap',
  'color_inventory',
  'colorInventory',
  'stock_details',
  'stockDetails',
  'stock_breakdown',
  'stockBreakdown',
  'variant_quantities',
  'variantQuantities',
] as const;

const COLOR_VARIANT_ARRAY_KEYS = [
  'color_variants',
  'colorVariants',
  'product_variants',
  'variants',
  'stock_variants',
  'stock_items',
  'stock_entries',
  'color_list',
  'colorList',
  'variant_list',
] as const;

const COLOR_IMEI_MAP_KEYS = ['color_imeis', 'colorImeis', 'imei_by_color'] as const;

const VARIANT_COMPANION_TABLES = [
  'product_variants',
  'color_variants',
  'product_colors',
  'product_stocks',
  'stock_variants',
  'stocks',
] as const;

function resolveEffectiveColorStocks(
  colorStocks: Record<string, number> | undefined,
  colors: string[] | undefined,
  stockQty: number
): Record<string, number> | undefined {
  const cleanQty = Math.max(0, roundStockQty(Number(stockQty) || 0));
  const out: Record<string, number> = {};
  const seen = new Map<string, string>();
  if (colorStocks && typeof colorStocks === 'object') {
    for (const [k, v] of Object.entries(colorStocks)) {
      const cleanColor = String(k || '').trim();
      if (!cleanColor) continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) continue;
      const low = cleanColor.toLowerCase();
      const rounded = Math.max(0, roundStockQty(n));
      const existing = seen.get(low);
      if (existing) {
        out[existing] = rounded;
      } else {
        seen.set(low, cleanColor);
        out[cleanColor] = rounded;
      }
    }
  }
  if (Object.keys(out).length > 0) {
    return out;
  }
  const cleanColors = Array.isArray(colors)
    ? colors.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  if (cleanColors.length === 1) {
    return { [cleanColors[0]]: cleanQty };
  }
  return undefined;
}

function buildColorVariantArray(
  colorStocks: Record<string, number>,
  opts?: { ram?: string; rom?: string; colorImeis?: Record<string, string[]> }
): Array<Record<string, any>> {
  return Object.entries(colorStocks).map(([color, qty]) => {
    const cleanQty = Math.max(0, roundStockQty(qty));
    const entry: Record<string, any> = {
      color,
      name: color,
      variant_name: color,
      qty: cleanQty,
      quantity: cleanQty,
      stock: cleanQty,
      stock_qty: cleanQty,
    };
    if (opts?.ram) entry.ram = opts.ram;
    if (opts?.rom) entry.rom = opts.rom;
    if (opts?.colorImeis && typeof opts.colorImeis === 'object') {
      const matchKey = Object.keys(opts.colorImeis).find(
        (k) => k.trim().toLowerCase() === color.trim().toLowerCase()
      );
      if (matchKey && Array.isArray(opts.colorImeis[matchKey]) && opts.colorImeis[matchKey].length > 0) {
        entry.imeis = opts.colorImeis[matchKey];
      }
    }
    return entry;
  });
}

function applyColorStockColumnsToPayload(
  payload: Record<string, any>,
  meta: {
    colorStocks?: Record<string, number>;
    colorImeis?: Record<string, string[]>;
    colors?: string[];
    ram?: string;
    rom?: string;
    stockQty: number;
  },
  cols: Set<string>,
  colTypes?: Map<string, { type?: string; format?: string }>
): void {
  const effectiveColorStocks = resolveEffectiveColorStocks(meta.colorStocks, meta.colors, meta.stockQty);
  const cleanColors = Array.isArray(meta.colors)
    ? meta.colors.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  if (cols.has('color') && cleanColors.length > 0) {
    const t = colTypes?.get('color')?.type;
    payload.color = t === 'array' ? cleanColors : cleanColors.join(', ');
  }
  if (cols.has('colors') && cleanColors.length > 0) {
    const t = colTypes?.get('colors')?.type;
    payload.colors = t === 'string' ? JSON.stringify(cleanColors) : cleanColors;
  }

  if (effectiveColorStocks && Object.keys(effectiveColorStocks).length > 0) {
    const variantArr = buildColorVariantArray(effectiveColorStocks, {
      ram: meta.ram,
      rom: meta.rom,
      colorImeis: meta.colorImeis,
    });
    for (const k of COLOR_STOCK_MAP_KEYS) {
      if (!cols.has(k)) continue;
      const t = colTypes?.get(k)?.type;
      if (t === 'string') {
        payload[k] = JSON.stringify(effectiveColorStocks);
      } else if (t === 'array') {
        payload[k] = variantArr;
      } else {
        payload[k] = effectiveColorStocks;
      }
    }
    for (const k of COLOR_VARIANT_ARRAY_KEYS) {
      if (!cols.has(k)) continue;
      const t = colTypes?.get(k)?.type;
      if (t === 'string') {
        payload[k] = JSON.stringify(variantArr);
      } else if (!t || t === 'array' || t === 'object') {
        payload[k] = variantArr;
      }
    }
  }

  if (meta.colorImeis && Object.keys(meta.colorImeis).length > 0) {
    for (const k of COLOR_IMEI_MAP_KEYS) {
      if (!cols.has(k)) continue;
      const t = colTypes?.get(k)?.type;
      payload[k] = t === 'string' ? JSON.stringify(meta.colorImeis) : meta.colorImeis;
    }
  }
}

export function toProductRow(
  p: Product,
  userId?: string,
  businessId?: string,
  tableName = 'products'
): Record<string, any> {
  const cleanQty = Math.max(0, roundStockQty(p.stockQty));
  const cleanLowStock = Math.max(0, roundStockQty(p.lowStockThreshold));
  const effectiveColorStocks = resolveEffectiveColorStocks(p.colorStocks, p.colors, cleanQty);
  const nowIso = new Date().toISOString();
  const row: Record<string, any> = {
    id: ensureUuid(p.id),
    sku: p.sku || null,
    code_type: p.codeType || (p.barcode ? 'barcode' : 'none'),
    barcode: p.barcode || null,
    category: p.category,
    brand: p.brand,
    model: p.model,
    name: p.name,
    unit: p.unit || 'piece',
    ram: p.ram || null,
    rom: p.rom || null,
    colors: p.colors,
    imei_or_serial: p.imeiOrSerial || null,
    purchase_price: roundMoney(p.purchasePrice),
    selling_price: roundMoney(p.sellingPrice),
    stock_qty: cleanQty,
    low_stock_threshold: cleanLowStock,
    entry_date: p.entryDate,
    image_url: p.imageUrl || null,
    issue: p.issue || null,
    notes: p.notes || null,
    created_at: p.createdAt,
    updated_at: nowIso,
  };
  if (effectiveColorStocks && Object.keys(effectiveColorStocks).length > 0) {
    row.color_stocks = effectiveColorStocks;
  }
  if (p.colorImeis && Object.keys(p.colorImeis).length > 0) {
    row.color_imeis = p.colorImeis;
  }

  // Sync ALL discovered quantity, price, name, visibility & tenant columns so mobile & web stay 100% consistent
  const cols = discoveredColumnsCache.get(tableName);
  const colTypes = discoveredColumnTypesCache.get(tableName);
  const hasDecimalStockCol = Boolean(
    cols &&
      STOCK_QTY_KEYS.some(
        (k) => cols.has(k) && colTypes?.get(k)?.type && colTypes.get(k)?.type !== 'integer'
      )
  );

  if (cols && cols.size > 0) {
    for (const k of STOCK_QTY_KEYS) {
      if (!cols.has(k)) continue;
      const t = colTypes?.get(k)?.type;
      if (t === 'boolean') {
        row[k] = cleanQty > 0;
      } else if (t === 'integer' && !Number.isInteger(cleanQty) && hasDecimalStockCol) {
        row[k] = Math.round(cleanQty);
      } else {
        row[k] = cleanQty;
      }
    }

    // Selling & purchase price aliases
    for (const k of ['selling_price', 'sellingPrice', 'sell_price', 'sale_price', 'price', 'unit_price']) {
      if (cols.has(k)) row[k] = roundMoney(p.sellingPrice);
    }
    for (const k of ['purchase_price', 'purchasePrice', 'buy_price', 'buying_price', 'cost_price', 'cost']) {
      if (cols.has(k)) row[k] = roundMoney(p.purchasePrice);
    }

    // Name, brand, model aliases
    for (const k of ['name', 'product_name', 'title', 'item_name']) {
      if (cols.has(k)) row[k] = p.name;
    }
    for (const k of ['brand', 'brand_name', 'company', 'company_name']) {
      if (cols.has(k)) row[k] = p.brand;
    }
    for (const k of ['model', 'model_name']) {
      if (cols.has(k)) row[k] = p.model;
    }
    for (const k of ['unit', 'product_unit', 'unit_name']) {
      if (cols.has(k)) row[k] = p.unit || 'piece';
    }
    for (const k of ['low_stock_threshold', 'lowStockThreshold', 'min_stock', 'min_qty', 'alert_qty', 'reorder_level']) {
      if (cols.has(k)) {
        const t = colTypes?.get(k)?.type;
        row[k] = t === 'integer' ? Math.round(cleanLowStock) : cleanLowStock;
      }
    }

    if (cols.has('barcode_number') && p.codeType !== 'qr') row.barcode_number = p.barcode || null;
    if (cols.has('qr_code') && p.codeType === 'qr') row.qr_code = p.barcode || null;
    if (cols.has('code') && !cols.has('sku')) row.code = p.sku || null;
    if (cols.has('product_code')) row.product_code = p.barcode || p.sku || null;
    if (cols.has('imei') && !cols.has('imei_or_serial')) row.imei = p.imeiOrSerial || null;
    if (cols.has('serial') && !cols.has('imei_or_serial')) row.serial = p.imeiOrSerial || null;
    if (cols.has('serial_number') && !cols.has('imei_or_serial')) row.serial_number = p.imeiOrSerial || null;
    if (cols.has('storage') && !cols.has('rom')) row.storage = p.rom || null;
    if (cols.has('image') && !cols.has('image_url')) row.image = p.imageUrl || null;
    if (cols.has('entry_date') || cols.has('date')) {
      if (cols.has('date')) row.date = p.entryDate;
    }
    applyColorStockColumnsToPayload(
      row,
      {
        colorStocks: effectiveColorStocks,
        colorImeis: p.colorImeis,
        colors: p.colors,
        ram: p.ram,
        rom: p.rom,
        stockQty: cleanQty,
      },
      cols,
      colTypes
    );
    if (cols.has('supplier_name')) row.supplier_name = p.supplierName?.trim() || null;
    if (cols.has('supplier_phone')) row.supplier_phone = p.supplierPhone?.trim() || null;

    // Active / visibility flags so mobile queries filtering active products never hide web additions
    if (cols.has('is_active') && colTypes?.get('is_active')?.type === 'boolean') row.is_active = true;
    if (cols.has('active') && colTypes?.get('active')?.type === 'boolean') row.active = true;
    if (cols.has('is_deleted') && colTypes?.get('is_deleted')?.type === 'boolean') row.is_deleted = false;
    if (cols.has('deleted') && colTypes?.get('deleted')?.type === 'boolean') row.deleted = false;
    if (cols.has('is_available') && colTypes?.get('is_available')?.type === 'boolean') row.is_available = cleanQty > 0;

    // Multi-tenant & ownership columns required by mobile app filters
    const effectiveBiz = isUuid(businessId)
      ? businessId
      : resolvedBusinessIdCache || resolvedTenantIdsCache.business_id;
    const effectiveUid = isUuid(userId) ? userId : resolvedTenantIdsCache.user_id || userId;
    if (cols.has('business_id') && effectiveBiz) row.business_id = effectiveBiz;
    if (cols.has('shop_id') && (resolvedTenantIdsCache.shop_id || effectiveBiz)) {
      row.shop_id = resolvedTenantIdsCache.shop_id || effectiveBiz;
    }
    if (cols.has('store_id') && (resolvedTenantIdsCache.store_id || effectiveBiz)) {
      row.store_id = resolvedTenantIdsCache.store_id || effectiveBiz;
    }
    if (cols.has('company_id') && (resolvedTenantIdsCache.company_id || effectiveBiz)) {
      row.company_id = resolvedTenantIdsCache.company_id || effectiveBiz;
    }
    if (cols.has('tenant_id') && (resolvedTenantIdsCache.tenant_id || effectiveBiz)) {
      row.tenant_id = resolvedTenantIdsCache.tenant_id || effectiveBiz;
    }
    if (cols.has('owner_id') && (resolvedTenantIdsCache.owner_id || (isUuid(effectiveUid) ? effectiveUid : null))) {
      row.owner_id = resolvedTenantIdsCache.owner_id || effectiveUid;
    }
    if (cols.has('created_by') && isUuid(effectiveUid)) {
      row.created_by = effectiveUid;
    }
    if (cols.has('user_id') && effectiveUid) {
      row.user_id = effectiveUid;
    }
  } else {
    const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
    if (effectiveBiz) row.business_id = effectiveBiz;
    if (userId) row.user_id = userId;
  }

  return row;
}

function extractSaleItemMetaFromRaw(
  itemObj: Record<string, any> | null | undefined,
  parentRow?: Record<string, any> | null,
  allowParentFallback = false
): { color: string; ram: string; rom: string; variant: string } {
  const tryParseObj = (val: unknown): Record<string, any> | null => {
    if (!val) return null;
    if (typeof val === 'object' && !Array.isArray(val)) return val as Record<string, any>;
    if (typeof val === 'string') {
      const s = val.trim();
      if (s.startsWith('{') && s.endsWith('}')) {
        try {
          const parsed = JSON.parse(s);
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, any>)
            : null;
        } catch {
          return null;
        }
      }
    }
    return null;
  };

  const colorSources: Record<string, any>[] = [];
  const specSources: Record<string, any>[] = [];
  const pushTo = (list: Record<string, any>[], src: unknown) => {
    const obj = tryParseObj(src);
    if (obj) list.push(obj);
  };

  if (itemObj) {
    const itemMetaNodes = [
      itemObj,
      itemObj.options,
      itemObj.attributes,
      itemObj.meta,
      itemObj.metadata,
      itemObj.variant_details,
      itemObj.product_variant,
      itemObj.productVariant,
      itemObj.selected_variant,
      itemObj.selectedVariant,
    ];
    for (const node of itemMetaNodes) {
      pushTo(colorSources, node);
      pushTo(specSources, node);
    }
    // Embedded product/item snapshots carry full catalog colors, so use them only for RAM/ROM specs.
    pushTo(specSources, itemObj.product);
    pushTo(specSources, itemObj.item);
  }
  if (allowParentFallback && parentRow) {
    const parentNodes = [
      parentRow,
      parentRow.options,
      parentRow.attributes,
      parentRow.meta,
      parentRow.metadata,
    ];
    for (const node of parentNodes) {
      pushTo(colorSources, node);
      pushTo(specSources, node);
    }
  }

  const pickStr = (
    list: Record<string, any>[],
    keys: string[],
    singleArrayOnly = false
  ): string => {
    for (const src of list) {
      for (const k of keys) {
        const v = src[k];
        if (v === undefined || v === null) continue;
        if (typeof v === 'string') {
          const t = v.trim();
          if (t) return t;
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          return String(v);
        } else if (typeof v === 'object' && !Array.isArray(v)) {
          const nested = String(
            (v as any).color ??
              (v as any).colour ??
              (v as any).color_name ??
              (v as any).colorName ??
              (v as any).name ??
              (v as any).label ??
              (v as any).value ??
              ''
          ).trim();
          if (nested) return nested;
        } else if (Array.isArray(v) && v.length > 0) {
          const collected: string[] = [];
          const seen = new Set<string>();
          for (const el of v) {
            const one =
              typeof el === 'string'
                ? el.trim()
                : el && typeof el === 'object'
                ? String(
                    (el as any).color ??
                      (el as any).colour ??
                      (el as any).color_name ??
                      (el as any).colorName ??
                      (el as any).name ??
                      (el as any).label ??
                      ''
                  ).trim()
                : '';
            if (one && !seen.has(one.toLowerCase())) {
              seen.add(one.toLowerCase());
              collected.push(one);
            }
          }
          if (singleArrayOnly) {
            if (collected.length === 1) return collected[0];
          } else if (collected.length > 0) {
            return collected.join(', ');
          }
        }
      }
    }
    return '';
  };

  const rawVariant = pickStr(
    colorSources,
    [
      'variant',
      'variant_name',
      'variantName',
      'variant_label',
      'variantLabel',
      'item_variant',
      'itemVariant',
      'sku_variant',
      'selected_variant',
      'selectedVariant',
      'product_variant',
      'productVariant',
    ],
    true
  );
  let color = pickStr(
    colorSources,
    [
      'sold_color',
      'soldColor',
      'sold_colour',
      'soldColour',
      'sale_color',
      'saleColor',
      'picked_color',
      'pickedColor',
      'selected_color',
      'selectedColor',
      'selected_colour',
      'selectedColour',
      'chosen_color',
      'chosenColor',
      'chosen_colour',
      'chosenColour',
      'color',
      'colour',
      'color_name',
      'colorName',
      'colour_name',
      'colourName',
      'product_color',
      'productColor',
      'item_color',
      'itemColor',
      'color_variant',
      'colorVariant',
      'variant_color',
      'variantColor',
    ],
    true
  );
  if (!color && rawVariant) {
    const extracted = extractColorFromVariant(rawVariant);
    if (extracted) color = extracted;
  }
  // Only accept plural colors/colours when it resolves to strictly one color
  if (!color) {
    const fromColors = pickStr(colorSources, ['colors', 'colours'], true);
    if (fromColors) {
      const list = splitColorValues(fromColors);
      if (list.length === 1) color = list[0];
    }
  }

  let ram = pickStr(specSources, ['ram', 'ram_size', 'ramSize']);
  let rom = pickStr(specSources, ['rom', 'rom_size', 'romSize', 'storage', 'storage_size', 'memory']);
  if (!ram && !rom && specSources.length > 0) {
    const parsedSpec = extractRamRomFromRow(specSources[0]);
    if (parsedSpec.ram) ram = parsedSpec.ram;
    if (parsedSpec.rom) rom = parsedSpec.rom;
  }

  const parts: string[] = [];
  if (color) parts.push(color);
  const spec = [ram, rom].filter(Boolean).join('/');
  if (spec && !parts.some((p) => p.toLowerCase().includes(spec.toLowerCase()))) {
    parts.push(spec);
  }
  const variant =
    parts.length > 0
      ? rawVariant && color && !rawVariant.toLowerCase().includes(color.toLowerCase())
        ? parts.join(' • ')
        : rawVariant || parts.join(' • ')
      : rawVariant;

  return { color, ram, rom, variant };
}

export function normalizeSaleRow(row: Record<string, any>): SaleInvoice {
  const isItemLikeObject = (el: any): boolean => {
    if (!el || typeof el !== 'object' || Array.isArray(el)) return false;
    const hasNameOrId = Boolean(
      el.name ??
        el.product_name ??
        el.productName ??
        el.item_name ??
        el.itemName ??
        el.product_title ??
        el.productTitle ??
        el.title ??
        el.product_id ??
        el.productId ??
        el.item_id ??
        el.product?.name ??
        el.product?.product_name
    );
    const hasQtyOrPrice =
      el.qty !== undefined ||
      el.quantity !== undefined ||
      el.count !== undefined ||
      el.unit_price !== undefined ||
      el.unitPrice !== undefined ||
      el.selling_price !== undefined ||
      el.sale_price !== undefined ||
      el.price !== undefined ||
      el.rate !== undefined ||
      el.total_price !== undefined ||
      el.totalPrice !== undefined ||
      el.amount !== undefined;
    return hasNameOrId && hasQtyOrPrice;
  };

  const extractSaleItemsFromRow = (): any[] => {
    const knownFields = [
      row.items,
      row.sale_items,
      row.sales_items,
      row.invoice_items,
      row.order_items,
      row.products,
      row.line_items,
      row.cart_items,
      row.cart,
      row.sold_items,
      row.products_sold,
      row.product_list,
      row.item_list,
      row.items_list,
      row.items_json,
      row.products_json,
      row.product_details,
      row.sale_details,
      row.order_details,
      row.invoice_details,
      row.receipt_items,
      row.bill_items,
      row.lines,
      row.details,
      row.payload,
      row.meta,
      row.metadata,
      row.data,
    ];
    for (const candidate of knownFields) {
      if (candidate === undefined || candidate === null || candidate === '') continue;
      const arr = parseJsonArray<any>(candidate);
      if (arr.length > 0) return arr;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate) && isItemLikeObject(candidate)) {
        return [candidate];
      }
    }
    // Deep fallback: scan any remaining array / JSON-string column on `row` for item-like objects
    for (const key of Object.keys(row)) {
      const val = row[key];
      if (val === undefined || val === null || val === '') continue;
      if (Array.isArray(val) && val.length > 0 && val.some(isItemLikeObject)) {
        return val;
      }
      if (typeof val === 'string' && (val.trim().startsWith('[') || val.trim().startsWith('{'))) {
        const arr = parseJsonArray<any>(val);
        if (arr.length > 0 && arr.some(isItemLikeObject)) {
          return arr;
        }
      }
    }
    return [];
  };

  const rawItems = extractSaleItemsFromRow();
  let items: SaleItem[] = rawItems.map((it, idx) => {
    if (typeof it === 'string') {
      const cleanStr = it.trim();
      return {
        id: `${row.id ?? 'sale'}-item-${idx}`,
        productId: null,
        name: cleanStr || 'Item',
        brand: '',
        model: '',
        variant: '',
        unit: 'piece',
        qty: 1,
        unitPrice: 0,
        purchasePrice: 0,
        totalPrice: 0,
      };
    }
    const nestedProdName =
      it?.product && typeof it.product === 'object'
        ? it.product.name ?? it.product.product_name ?? it.product.title
        : it?.item && typeof it.item === 'object'
        ? it.item.name ?? it.item.product_name ?? it.item.title
        : undefined;
    const rawItemName = String(
      it?.name ??
        it?.product_name ??
        it?.productName ??
        it?.item_name ??
        it?.itemName ??
        it?.product_title ??
        it?.productTitle ??
        it?.title ??
        it?.label ??
        nestedProdName ??
        it?.description ??
        'Item'
    ).trim();
    const meta = extractSaleItemMetaFromRaw(it, row, rawItems.length === 1);
    return {
      id: String(it?.id ?? `item-${idx}`),
      productId: it?.productId ?? it?.product_id ?? it?.item_id ?? it?.product?.id ?? null,
      name: rawItemName || 'Item',
      brand: it?.brand ?? '',
      model: it?.model ?? '',
      variant: meta.variant,
      color: meta.color || undefined,
      ram: meta.ram || undefined,
      rom: meta.rom || undefined,
      unit: normalizeUnitValue(it?.unit ?? it?.unit_name),
      qty: roundStockQty(parseNumericQty(it?.qty ?? it?.quantity ?? it?.count) ?? 1),
      unitPrice: pickPreferredMoneyFromRow(it, ['unitPrice', 'unit_price', 'price', 'selling_price', 'sale_price', 'rate']),
      purchasePrice: pickPreferredMoneyFromRow(it, ['purchasePrice', 'purchase_price', 'buy_price', 'buying_price', 'cost_price', 'unit_cost', 'cost']),
      totalPrice: pickPreferredMoneyFromRow(it, ['totalPrice', 'total_price', 'total', 'subtotal', 'line_total', 'amount']),
      isManual: Boolean(it?.isManual ?? it?.is_manual),
    };
  });

  const discount = pickMoneyFromRow(row, ['discount', 'discount_amount'], 0);
  const grandTotalFallback = items.reduce((s, it) => s + (it.totalPrice || it.unitPrice * it.qty), 0);
  const subtotal = pickPreferredMoneyFromRow(
    row,
    ['subtotal', 'sub_total', 'total_amount', 'grand_total', 'bill_amount', 'total'],
    grandTotalFallback
  );
  const grandTotal = pickPreferredMoneyFromRow(
    row,
    ['grand_total', 'grandTotal', 'total_amount', 'payable_amount', 'net_amount', 'bill_amount', 'total', 'net_total', 'amount'],
    Math.max(0, subtotal - discount)
  );

  // If mobile app stored a single-item sale directly on the sales row without an items array
  if (items.length === 0) {
    const topName = String(
      row.product_name ??
        row.productName ??
        row.item_name ??
        row.itemName ??
        row.product_title ??
        row.sold_product ??
        row.products_summary ??
        row.title ??
        (typeof row.product === 'string' ? row.product : row.product?.name) ??
        row.item_title ??
        row.product_summary ??
        row.description ??
        ''
    ).trim();
    const topPid = row.product_id ?? row.productId ?? row.item_id ?? null;
    if (topName || topPid) {
      const topQty = roundStockQty(parseNumericQty(row.qty ?? row.quantity ?? row.pcs) ?? 1);
      const topPrice = pickMoneyFromRow(
        row,
        ['unit_price', 'unitPrice', 'selling_price', 'sell_price', 'sale_price', 'price', 'rate'],
        topQty > 0 ? roundMoney(grandTotal / topQty) : grandTotal
      );
      const topBuy = pickMoneyFromRow(
        row,
        ['purchase_price', 'purchasePrice', 'buy_price', 'cost_price', 'unit_cost', 'cost'],
        0
      );
      const topMeta = extractSaleItemMetaFromRaw(row, null, false);
      items = [
        {
          id: `${row.id ?? 'sale'}-item-0`,
          productId: topPid ? String(topPid) : null,
          name: topName || 'Item',
          brand: row.brand ?? '',
          model: row.model ?? '',
          variant: topMeta.variant,
          color: topMeta.color || undefined,
          ram: topMeta.ram || undefined,
          rom: topMeta.rom || undefined,
          unit: normalizeUnitValue(row.unit),
          qty: topQty,
          unitPrice: topPrice,
          purchasePrice: topBuy,
          totalPrice: grandTotal || roundMoney(topPrice * topQty),
        },
      ];
    }
  }

  // Ensure line items have totalPrice computed when missing
  items = items.map((it) => ({
    ...it,
    totalPrice: it.totalPrice > 0 ? it.totalPrice : roundMoney(it.unitPrice * it.qty),
  }));

  const itemsCost = items.reduce((s, it) => s + it.purchasePrice * it.qty, 0);
  const rawDue = pickMoneyFromRow(
    row,
    ['due_amount', 'dueAmount', 'due', 'balance_due', 'remaining_amount', 'credit_amount'],
    NaN
  );
  const rawPaid = pickMoneyFromRow(
    row,
    ['paid_amount', 'paidAmount', 'paid', 'cash_received', 'received_amount', 'amount_paid', 'cash_amount'],
    NaN
  );
  const statusStr = String(row.payment_status ?? row.paymentStatus ?? row.status ?? '').toLowerCase();
  const pm = String(row.payment_method ?? row.paymentMethod ?? row.payment_type ?? '').toLowerCase();
  const isCashOrWallet =
    pm === 'cash' ||
    pm === 'bkash' ||
    pm === 'nagad' ||
    pm === 'rocket' ||
    pm === 'bank' ||
    pm === 'card' ||
    pm === 'online';
  const isDueMethod = pm === 'due' || pm === 'credit' || pm === 'baki' || statusStr === 'due' || statusStr === 'unpaid';

  let paidAmount = Number.isFinite(rawPaid) ? rawPaid : 0;
  let dueAmount = Number.isFinite(rawDue) ? rawDue : 0;
  if (!Number.isFinite(rawPaid) && Number.isFinite(rawDue)) {
    paidAmount = Math.max(0, grandTotal - rawDue);
  } else if (Number.isFinite(rawPaid) && !Number.isFinite(rawDue)) {
    dueAmount = Math.max(0, grandTotal - rawPaid);
  } else if (dueAmount > 0 && paidAmount === 0 && grandTotal > dueAmount && !isDueMethod) {
    paidAmount = Math.max(0, grandTotal - dueAmount);
  } else if (paidAmount > 0 && dueAmount === 0 && paidAmount < grandTotal && statusStr !== 'paid') {
    dueAmount = Math.max(0, grandTotal - paidAmount);
  } else if (paidAmount === 0 && dueAmount === 0 && grandTotal > 0) {
    if (statusStr === 'paid' || (isCashOrWallet && !isDueMethod)) {
      paidAmount = grandTotal;
      dueAmount = 0;
    } else if (isDueMethod) {
      paidAmount = 0;
      dueAmount = grandTotal;
    }
  }

  const rawTotalCost = pickPreferredMoneyFromRow(row, ['total_cost', 'totalCost', 'cost_total', 'purchase_total'], NaN);
  const totalCost = Number.isFinite(rawTotalCost) && rawTotalCost > 0 ? rawTotalCost : itemsCost;
  const rawProfit = pickMoneyFromRow(row, ['profit', 'net_profit', 'gross_profit', 'total_profit'], NaN);
  const rawLoss = pickMoneyFromRow(row, ['loss', 'net_loss', 'total_loss'], NaN);
  let profit = 0;
  if (Number.isFinite(rawProfit) && (rawProfit !== 0 || totalCost <= 0)) {
    profit = rawProfit;
  } else if (Number.isFinite(rawLoss) && rawLoss > 0) {
    profit = -Math.abs(rawLoss);
  } else if (grandTotal > 0 && totalCost > 0) {
    profit = roundMoney(grandTotal - totalCost);
  }

  return {
    id: String(row.id ?? crypto.randomUUID()),
    invoiceNo: String(
      row.invoice_no ?? row.invoiceNo ?? row.invoice_number ?? row.memo_no ?? row.bill_no ?? `HN-${String(row.id).slice(0, 6)}`
    ),
    saleDate: toLocalISODate(
      row.sale_date ?? row.saleDate ?? row.invoice_date ?? row.order_date ?? row.date ?? row.created_at
    ),
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
    customerId: row.customer_id ?? row.customerId ?? null,
    customerName:
      row.customer_name ?? row.customerName ?? row.buyer_name ?? row.client_name ?? row.party_name ?? row.customer ?? 'Walk-in Customer',
    customerPhone: row.customer_phone ?? row.customerPhone ?? row.buyer_phone ?? row.phone ?? '',
    customerAddress: row.customer_address ?? row.customerAddress ?? '',
    items,
    subtotal,
    discount,
    grandTotal,
    paidAmount,
    dueAmount,
    paymentMethod: String(row.payment_method ?? row.paymentMethod ?? row.payment_type ?? 'CASH').toUpperCase() as any,
    totalCost,
    profit,
    salesmanId: row.salesman_id ?? row.salesmanId ?? null,
    salesmanName: row.salesman_name ?? row.salesmanName ?? '',
    notes: row.notes || '',
  };
}

export function toSaleRow(
  s: SaleInvoice,
  userId?: string,
  businessId?: string,
  tableName = 'sales'
): Record<string, any> {
  const enrichedItems = (s.items || []).map((it) => {
    const cleanName = String(it.name || '').trim();
    const qty = roundStockQty(Number(it.qty) || 0);
    const unitPrice = roundMoney(Number(it.unitPrice) || 0);
    const purchasePrice = roundMoney(Number(it.purchasePrice) || 0);
    const totalPrice = roundMoney(it.totalPrice > 0 ? it.totalPrice : unitPrice * qty);
    const cleanColor =
      String(it.color || '').trim() || extractColorFromVariant(it.variant) || '';
    const cleanVariant = String(it.variant || '').trim() || cleanColor;
    return {
      ...it,
      name: cleanName,
      product_name: cleanName,
      productName: cleanName,
      item_name: cleanName,
      itemName: cleanName,
      title: cleanName,
      product_id: it.productId || null,
      variant: cleanVariant,
      variant_name: cleanVariant,
      ...(cleanColor
        ? {
            color: cleanColor,
            color_name: cleanColor,
            selected_color: cleanColor,
          }
        : {}),
      ...(it.ram ? { ram: it.ram } : {}),
      ...(it.rom ? { rom: it.rom } : {}),
      qty,
      quantity: qty,
      unitPrice,
      unit_price: unitPrice,
      purchasePrice,
      purchase_price: purchasePrice,
      totalPrice,
      total_price: totalPrice,
    };
  });
  const firstItem = enrichedItems[0];
  const summaryProductName = enrichedItems
    .map((it) => it.name)
    .filter(Boolean)
    .join(', ');
  const totalQty = roundStockQty(enrichedItems.reduce((sum, it) => sum + it.qty, 0));

  const row: Record<string, any> = {
    id: ensureUuid(s.id),
    invoice_no: s.invoiceNo,
    sale_date: s.saleDate,
    created_at: s.createdAt,
    customer_id: isUuid(s.customerId) ? s.customerId : null,
    customer_name: s.customerName,
    customer_phone: s.customerPhone,
    customer_address: s.customerAddress || '',
    items: enrichedItems,
    subtotal: s.subtotal,
    discount: s.discount,
    grand_total: s.grandTotal,
    paid_amount: s.paidAmount,
    due_amount: s.dueAmount,
    payment_method: s.paymentMethod,
    total_cost: s.totalCost,
    profit: s.profit,
    salesman_id: isUuid(s.salesmanId) ? s.salesmanId : null,
    salesman_name: s.salesmanName || null,
    notes: s.notes || null,
  };

  // Map common mobile schema aliases when discovered on sales table
  const cols = discoveredColumnsCache.get(tableName);
  if (cols && cols.size > 0) {
    for (const itemCol of ['sale_items', 'invoice_items', 'order_items', 'products', 'line_items', 'cart_items']) {
      if (cols.has(itemCol) && row[itemCol] === undefined) {
        row[itemCol] = enrichedItems;
      }
    }
    if (summaryProductName) {
      for (const nameCol of ['product_name', 'productName', 'item_name', 'itemName', 'product_title', 'title']) {
        if (cols.has(nameCol) && row[nameCol] === undefined) {
          row[nameCol] = summaryProductName;
        }
      }
    }
    if (firstItem) {
      if (cols.has('product_id') && row.product_id === undefined && isUuid(firstItem.productId)) {
        row.product_id = firstItem.productId;
      }
      if (cols.has('qty') && row.qty === undefined) row.qty = totalQty;
      if (cols.has('quantity') && row.quantity === undefined) row.quantity = totalQty;
      if (cols.has('unit_price') && row.unit_price === undefined) row.unit_price = firstItem.unitPrice;
      if (cols.has('purchase_price') && row.purchase_price === undefined && !firstItem.isManual) {
        row.purchase_price = firstItem.purchasePrice;
      }
      const firstColor =
        String((firstItem as any).color || '').trim() || extractColorFromVariant(firstItem.variant);
      const firstVariant = String(firstItem.variant || '').trim() || firstColor;
      if (firstVariant) {
        if (cols.has('variant') && row.variant === undefined) row.variant = firstVariant;
        if (cols.has('variant_name') && row.variant_name === undefined) row.variant_name = firstVariant;
      }
      if (firstColor) {
        for (const colorCol of ['color', 'color_name', 'selected_color', 'product_color', 'colour']) {
          if (cols.has(colorCol) && row[colorCol] === undefined) row[colorCol] = firstColor;
        }
      }
    }
    if (cols.has('invoice_number') && row.invoice_number === undefined) {
      row.invoice_number = s.invoiceNo;
    }
    if (cols.has('invoice_no') && row.invoice_no === undefined) {
      row.invoice_no = s.invoiceNo;
    }
    if (!cols.has('invoice_no') && !cols.has('invoice_number')) {
      if (cols.has('memo_no')) row.memo_no = s.invoiceNo;
      else if (cols.has('bill_no')) row.bill_no = s.invoiceNo;
    }
    if (!cols.has('sale_date') && cols.has('date')) {
      row.date = s.saleDate;
    }
    if (!cols.has('grand_total')) {
      if (cols.has('total_amount')) row.total_amount = s.grandTotal;
      else if (cols.has('total')) row.total = s.grandTotal;
    }
    if (!cols.has('paid_amount') && cols.has('paid')) {
      row.paid = s.paidAmount;
    }
    if (!cols.has('due_amount') && cols.has('due')) {
      row.due = s.dueAmount;
    }
    if (!cols.has('payment_method') && cols.has('payment_type')) {
      row.payment_type = s.paymentMethod;
    }
    if (cols.has('net_profit') && row.net_profit === undefined) {
      row.net_profit = s.profit;
    }
    if (cols.has('gross_profit') && row.gross_profit === undefined) {
      row.gross_profit = s.profit;
    }
    if (cols.has('total_profit') && row.total_profit === undefined) {
      row.total_profit = s.profit;
    }
    if (cols.has('total_cost') && row.total_cost === undefined) {
      row.total_cost = s.totalCost;
    }
    if (cols.has('cost_total') && row.cost_total === undefined) {
      row.cost_total = s.totalCost;
    }
    if (cols.has('purchase_total') && row.purchase_total === undefined) {
      row.purchase_total = s.totalCost;
    }
  }

  // Always include invoice_number on unknown schemas so NOT NULL sales.invoice_number succeeds on first try
  if ((!cols || cols.size === 0) && row.invoice_number === undefined && s.invoiceNo) {
    row.invoice_number = s.invoiceNo;
  }

  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  if (effectiveBiz) {
    row.business_id = effectiveBiz;
  }
  if (userId) row.user_id = userId;
  return row;
}

export function normalizeCustomerRow(row: Record<string, any>): Customer {
  return {
    id: String(row.id ?? generateUuid()),
    name: row.name ?? row.customer_name ?? row.client_name ?? row.party_name ?? 'Customer',
    phone: row.phone ?? row.mobile ?? row.customer_phone ?? row.contact ?? '',
    address: row.address ?? row.customer_address ?? '',
    totalPurchases: pickMoneyFromRow(row, ['total_purchases', 'totalPurchases', 'total_spent', 'total_sales', 'total_bill']),
    totalDue: pickMoneyFromRow(row, [
      'total_due',
      'totalDue',
      'due',
      'due_amount',
      'balance_due',
      'customer_due',
      'total_baki',
      'baki',
      'credit_balance',
      'pending_amount',
      'payable_due',
      'balance',
    ]),
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
  };
}

export function toCustomerRow(
  c: Customer,
  userId?: string,
  businessId?: string
): Record<string, any> {
  const row: Record<string, any> = {
    id: ensureUuid(c.id),
    name: c.name,
    phone: c.phone,
    address: c.address || '',
    total_purchases: c.totalPurchases,
    total_due: c.totalDue,
    created_at: c.createdAt,
  };
  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  if (effectiveBiz) row.business_id = effectiveBiz;
  if (userId) row.user_id = userId;
  return row;
}

export function normalizeSalesmanRow(row: Record<string, any>): Salesman {
  let parsedPerms: Record<string, any> | undefined;
  const rawPerms = row.permissions ?? row.perms ?? row.access_permissions;
  if (rawPerms && typeof rawPerms === 'object' && !Array.isArray(rawPerms)) {
    parsedPerms = rawPerms;
  } else if (typeof rawPerms === 'string' && rawPerms.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(rawPerms);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedPerms = obj;
      }
    } catch {
      parsedPerms = undefined;
    }
  }
  const isBlocked =
    row.is_blocked === true || row.blocked === true || String(row.status || '').toLowerCase() === 'blocked';
  const isActive =
    isBlocked
      ? false
      : row.active !== undefined
      ? Boolean(row.active)
      : row.is_active !== undefined
      ? Boolean(row.is_active)
      : true;
  return {
    id: String(row.id ?? generateUuid()),
    name: row.name ?? row.salesman_name ?? 'Salesman',
    phone: row.phone ?? row.mobile ?? '',
    password: row.password ?? '',
    active: isActive,
    hidePhone: Boolean(row.hide_phone ?? row.hidePhone ?? false),
    permissions: parsedPerms,
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
  };
}

export function toSalesmanRow(
  s: Salesman,
  userId?: string,
  businessId?: string
): Record<string, any> {
  const row: Record<string, any> = {
    id: ensureUuid(s.id),
    name: s.name,
    phone: s.phone,
    password: s.password,
    active: s.active,
    is_active: s.active,
    is_blocked: !s.active,
    blocked: !s.active,
    hide_phone: Boolean(s.hidePhone),
    permissions: s.permissions || {},
    created_at: s.createdAt,
  };
  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  if (effectiveBiz) row.business_id = effectiveBiz;
  if (userId) row.user_id = userId;
  return row;
}

const PLACEHOLDER_SHOP_LABELS = new Set([
  '',
  'shop',
  'my shop',
  'owner',
  'hisabnexa',
  'hisabnexa shop',
  'হিসাব নেক্সা',
  'দোকান',
]);

const SHOP_ENTITY_TABLES = new Set([
  'businesses',
  'business',
  'shops',
  'shop',
  'stores',
  'store',
  'shop_settings',
  'business_settings',
  'store_settings',
  'settings',
]);

function isPlaceholderShopLabel(raw: unknown): boolean {
  return PLACEHOLDER_SHOP_LABELS.has(String(raw ?? '').trim().toLowerCase());
}

function extractRealShopNameFromRow(row: Record<string, any>, tableName?: string): string {
  if (!row || typeof row !== 'object') return '';
  const explicit = [
    row.shop_name,
    row.shopName,
    row.store_name,
    row.storeName,
    row.business_name,
    row.businessName,
    row.outlet_name,
    row.outletName,
    row.organization_name,
    row.company_name,
  ];
  for (const cand of explicit) {
    const val = String(cand ?? '').trim();
    if (val && !isPlaceholderShopLabel(val)) return val;
  }
  const tbl = (tableName || '').trim().toLowerCase();
  if (SHOP_ENTITY_TABLES.has(tbl)) {
    const entityName = String(row.name ?? row.title ?? '').trim();
    if (entityName && !isPlaceholderShopLabel(entityName)) return entityName;
  }
  return '';
}

function extractShopLogoFromRow(row: Record<string, any>, tableName?: string): string {
  if (!row || typeof row !== 'object') return '';
  const candidates = [
    row.logo_url,
    row.logoUrl,
    row.shop_logo_url,
    row.shopLogoUrl,
    row.shop_logo,
    row.shopLogo,
    row.business_logo_url,
    row.business_logo,
    row.store_logo_url,
    row.store_logo,
    row.icon_url,
    row.iconUrl,
    row.brand_logo,
    row.logo,
  ];
  for (const cand of candidates) {
    const val = String(cand ?? '').trim();
    if (val && (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('data:image/'))) {
      return val;
    }
  }
  const tbl = (tableName || '').trim().toLowerCase();
  if (SHOP_ENTITY_TABLES.has(tbl)) {
    const imgCand = String(row.image_url ?? row.avatar_url ?? '').trim();
    if (
      imgCand &&
      (imgCand.startsWith('http://') ||
        imgCand.startsWith('https://') ||
        imgCand.startsWith('data:image/'))
    ) {
      return imgCand;
    }
  }
  return '';
}

function extractShopAddressFromRow(row: Record<string, any>): string {
  if (!row || typeof row !== 'object') return '';
  const candidates = [
    row.shop_address,
    row.shopAddress,
    row.business_address,
    row.businessAddress,
    row.store_address,
    row.address,
    row.location,
  ];
  for (const cand of candidates) {
    const val = String(cand ?? '').trim();
    if (val) return val;
  }
  return '';
}

function extractShopPhoneFromRow(row: Record<string, any>): string {
  if (!row || typeof row !== 'object') return '';
  const candidates = [
    row.shop_phone,
    row.shopPhone,
    row.business_phone,
    row.businessPhone,
    row.store_phone,
    row.phone,
    row.mobile,
    row.owner_phone,
  ];
  for (const cand of candidates) {
    const val = String(cand ?? '').trim();
    if (val) return val;
  }
  return '';
}

export function normalizeShopSettingsRow(
  row: Record<string, any>,
  tableName?: string
): ShopSettings {
  return {
    shopName: extractRealShopNameFromRow(row, tableName),
    phone: extractShopPhoneFromRow(row),
    address: extractShopAddressFromRow(row),
    brandAppName: '',
    logoText: String(row.logo_text ?? row.logoText ?? '').trim(),
    logoUrl: extractShopLogoFromRow(row, tableName),
    currencySymbol: row.currency_symbol ?? row.currencySymbol ?? '৳',
    lowStockDefault: Number(row.low_stock_default ?? row.lowStockDefault ?? 5),
  };
}

export function normalizeExpenseRow(row: Record<string, any>): Expense {
  const firstNonEmpty = (...vals: any[]): string => {
    for (const v of vals) {
      if (v === undefined || v === null) continue;
      const s = String(v).trim();
      if (s) return s;
    }
    return '';
  };

  const rawCategory = firstNonEmpty(row.category, 'other').toLowerCase();
  const rawName = firstNonEmpty(
    row.name,
    row.title,
    row.expense_name,
    row.expenseName,
    row.label
  );
  const rawDesc = firstNonEmpty(row.description);
  const rawNotes = firstNonEmpty(row.notes, row.note, row.remarks, row.memo);

  const genericNames = new Set([
    'expense',
    'other',
    'other expense',
    'other expenses',
    'অন্যান্য',
    'অন্যান্য খরচ',
  ]);
  const isGenericName = !rawName || genericNames.has(rawName.toLowerCase());

  let finalName = rawName;
  let finalDescription = '';
  if (!isGenericName) {
    finalName = rawName;
    const candidateDesc = rawDesc || rawNotes;
    finalDescription = candidateDesc && candidateDesc !== finalName ? candidateDesc : '';
  } else if (rawDesc) {
    // Mobile rows often omit `name` (or set a generic placeholder) and store the actual expense name in `description`
    finalName = rawDesc;
    finalDescription = rawNotes && rawNotes !== rawDesc ? rawNotes : '';
  } else if (rawNotes) {
    finalName = rawNotes;
    finalDescription = '';
  } else {
    finalName = rawName || 'Expense';
    finalDescription = '';
  }

  return {
    id: String(row.id ?? generateUuid()),
    expenseDate: toLocalISODate(row.expense_date ?? row.expenseDate ?? row.date ?? row.created_at),
    name: finalName,
    category: (rawCategory as ExpenseCategory) || 'other',
    description: finalDescription,
    amount: roundMoney(pickMoneyFromRow(row, ['amount', 'total', 'cost', 'expense_amount'])),
    paymentMethod: (String(row.payment_method ?? row.paymentMethod ?? 'CASH').toUpperCase() as any) || 'CASH',
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

export function toExpenseRow(
  e: Expense,
  userId?: string,
  businessId?: string,
  tableName = 'expenses'
): Record<string, any> {
  const rawMethod = String(e.paymentMethod || 'CASH').trim();
  const style = discoveredPaymentStyleCache.get(tableName);
  const formattedMethod =
    style === 'lower'
      ? rawMethod.toLowerCase()
      : style === 'title'
      ? rawMethod.charAt(0).toUpperCase() + rawMethod.slice(1).toLowerCase()
      : rawMethod;

  const row: Record<string, any> = {
    id: ensureUuid(e.id),
    expense_date: e.expenseDate,
    name: e.name,
    category: e.category || 'other',
    description: e.description || '',
    amount: roundMoney(e.amount),
    payment_method: formattedMethod,
    created_at: e.createdAt,
    updated_at: new Date().toISOString(),
  };

  const cols = discoveredColumnsCache.get(tableName);
  if (cols && cols.size > 0) {
    if (!cols.has('name')) {
      if (cols.has('title')) row.title = e.name;
      else if (cols.has('expense_name')) row.expense_name = e.name;
    }
    if (!cols.has('expense_date') && cols.has('date')) {
      row.date = e.expenseDate;
    }
    if (!cols.has('description') && cols.has('notes')) {
      row.notes = e.description || '';
    }
    if (!cols.has('amount') && cols.has('total')) {
      row.total = roundMoney(e.amount);
    }
  }

  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  if (effectiveBiz) row.business_id = effectiveBiz;
  if (userId) row.user_id = userId;
  return row;
}

const CASH_BALANCE_COLUMNS = [
  'current_cash',
  'currentCash',
  'cash_balance',
  'cashBalance',
  'cash_in_hand',
  'cashInHand',
  'available_cash',
  'availableCash',
  'hand_cash',
  'handCash',
  'closing_cash',
  'closingCash',
  'drawer_cash',
  'drawerCash',
  'total_cash',
  'totalCash',
];

function extractDbCashBalanceFromRow(row: Record<string, any> | null | undefined): number | undefined {
  if (!row || typeof row !== 'object') return undefined;
  for (const col of CASH_BALANCE_COLUMNS) {
    if (!Object.prototype.hasOwnProperty.call(row, col)) continue;
    const raw = row[col];
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const num = parseNumericMoney(raw);
    if (num !== null && Number.isFinite(num)) return roundMoney(num);
  }
  return undefined;
}

export function normalizeCashTransactionRow(
  row: Record<string, any>,
  tableName = 'cash_transactions'
): CashTransaction | null {
  if (!row || typeof row !== 'object') return null;
  if (row.is_deleted === true || row.deleted === true || Boolean(row.deleted_at)) return null;

  const amount = roundMoney(
    Math.abs(
      pickMoneyFromRow(row, [
        'amount',
        'deposit_amount',
        'depositAmount',
        'withdraw_amount',
        'withdrawAmount',
        'cash_amount',
        'cashAmount',
        'total',
        'value',
      ])
    )
  );
  if (amount <= 0) return null;

  const tblLow = tableName.toLowerCase();
  const rawType = String(
    row.type ??
      row.tx_type ??
      row.transaction_type ??
      row.entry_type ??
      row.kind ??
      row.direction ??
      row.flow ??
      row.category ??
      ''
  )
    .trim()
    .toLowerCase();

  const noteText = String(
    row.note ??
      row.notes ??
      row.description ??
      row.remarks ??
      row.memo ??
      row.title ??
      row.name ??
      ''
  ).trim();
  const combinedLow = `${rawType} ${noteText}`.toLowerCase();

  let type: CashTxType;
  if (
    row.is_debit === true ||
    /(^|[_\-\s])(deposit|bank_deposit|cash_deposit|withdraw|withdrawal|cash_withdraw|cash_out|out|debit|transfer|bank_transfer|send|expense|deduct)([_\-\s]|$)/.test(
      rawType
    ) ||
    /(ক্যাশ\s*জমা|ব্যাংক[ে]?\s*জমা|উইথড্র|উত্তোলন|ক্যাশ\s*আউট|bank\s*deposit|cash\s*deposit|withdraw)/.test(
      combinedLow
    )
  ) {
    type = 'deposit';
  } else if (
    /(due_collect|collection|baki_aday|due_paid|বাকি\s*আদায়|বাকি\s*আদায়)/.test(combinedLow)
  ) {
    type = 'due_collected';
  } else if (
    row.is_credit === true ||
    /(^|[_\-\s])(cash_in|in|add|cash_add|credit|opening|opening_cash|receive|received)([_\-\s]|$)/.test(
      rawType
    ) ||
    /(ক্যাশ\s*যোগ|cash\s*in|cash\s*add)/.test(combinedLow)
  ) {
    type = 'cash_in';
  } else if (/(deposit|withdraw|transfer|cash_out)/.test(tblLow)) {
    type = 'deposit';
  } else {
    type = 'deposit';
  }

  const rawMethod = String(
    row.method ??
      row.payment_method ??
      row.paymentMethod ??
      row.channel ??
      row.account_type ??
      row.provider ??
      ''
  )
    .trim()
    .toUpperCase();
  const methodText = `${rawMethod} ${row.bank_name || ''} ${noteText}`.toLowerCase();
  const method: CashDepositMethod =
    rawMethod === 'BANK' || /(bank|ব্যাংক)/.test(methodText)
      ? 'BANK'
      : rawMethod === 'BKASH' || /(bkash|বিকাশ)/.test(methodText)
      ? 'BKASH'
      : rawMethod === 'NAGAD' || /(nagad|নগদ)/.test(methodText)
      ? 'NAGAD'
      : rawMethod === 'ROCKET' || /(rocket|রকেট)/.test(methodText)
      ? 'ROCKET'
      : rawMethod === 'CASH' || /(cash|হাতে)/.test(methodText)
      ? 'CASH'
      : type === 'deposit'
      ? 'BANK'
      : 'CASH';

  const rawDate = [
    row.tx_date,
    row.transaction_date,
    row.deposit_date,
    row.withdraw_date,
    row.entry_date,
    row.expense_date,
    row.date,
    row.created_at,
    row.createdAt,
  ].find((v) => v !== undefined && v !== null && String(v).trim() !== '');

  return {
    id: String(row.id ?? generateUuid()),
    date: toLocalISODate(rawDate),
    type,
    amount,
    method,
    accountName:
      String(
        row.account_name ??
          row.accountName ??
          row.bank_name ??
          row.bankName ??
          row.wallet_name ??
          row.recipient ??
          ''
      ).trim() || undefined,
    accountNumber:
      String(
        row.account_number ??
          row.accountNumber ??
          row.bank_account ??
          row.wallet_number ??
          row.phone ??
          row.number ??
          ''
      ).trim() || undefined,
    txId:
      String(
        row.tx_id ??
          row.txId ??
          row.transaction_id ??
          row.transactionId ??
          row.trx_id ??
          row.receipt_no ??
          row.reference ??
          row.ref_no ??
          row.slip_no ??
          ''
      ).trim() || undefined,
    documentUrl:
      String(
        row.document_url ??
          row.documentUrl ??
          row.receipt_url ??
          row.slip_url ??
          row.image_url ??
          row.photo_url ??
          row.attachment_url ??
          ''
      ).trim() || undefined,
    note: noteText || undefined,
    customerId: row.customer_id ?? row.customerId ?? undefined,
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
  };
}

const PURCHASE_QTY_KEYS = [
  'qty',
  'quantity',
  'purchase_qty',
  'purchaseQty',
  'purchased_qty',
  'purchasedQty',
  'buy_qty',
  'buyQty',
  'stock_qty',
  'stockQty',
  'stock_quantity',
  'stockQuantity',
  'added_qty',
  'addedQty',
  'qty_added',
  'qtyAdded',
  'in_qty',
  'inQty',
  'qty_in',
  'qtyIn',
  'received_qty',
  'receivedQty',
  'new_qty',
  'newQty',
  'initial_qty',
  'initialQty',
  'opening_qty',
  'openingQty',
  'opening_stock',
  'openingStock',
  'total_qty',
  'totalQty',
  'total_pcs',
  'totalPcs',
  'pcs',
  'pc',
  'pieces',
  'piece_count',
  'pieceCount',
  'item_qty',
  'itemQty',
  'order_qty',
  'orderQty',
  'unit_qty',
  'unitQty',
  'units',
  'count',
  'change_qty',
  'qty_change',
  'stock_change',
  'stock',
];

function extractPurchaseQty(obj: Record<string, any>): { qty: number; explicit: boolean } {
  if (!obj || typeof obj !== 'object') return { qty: 1, explicit: false };
  for (const key of PURCHASE_QTY_KEYS) {
    const n = parseNumericQty(obj[key]);
    if (n !== null && n > 0) {
      return { qty: roundStockQty(n), explicit: true };
    }
  }
  return { qty: 1, explicit: false };
}

function extractRawPurchaseItems(row: Record<string, any>): any[] {
  const raw =
    row.items ??
    row.purchase_items ??
    row.purchaseItems ??
    row.products ??
    row.line_items ??
    row.lineItems ??
    row.purchase_details ??
    row.stock_items ??
    row.cart_items ??
    row.details;
  const arr = parseJsonArray<any>(raw);
  if (arr.length > 0) return arr;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return [raw];
  return [];
}

// Tracks whether each item's quantity came from an explicit DB field (>0) vs defaulted to 1
const stockInvoiceQtyExplicitMap = new WeakMap<StockInvoice, boolean[]>();

export function normalizeStockInvoiceRow(row: Record<string, any>): StockInvoice {
  const rawItems = extractRawPurchaseItems(row);
  const qtyExplicitFlags: boolean[] = [];

  let items: StockPurchaseItem[] = rawItems.map((it, idx) => {
    const { qty, explicit } = extractPurchaseQty(it);
    qtyExplicitFlags.push(explicit);
    // Strictly prioritize purchase/buy/cost price over generic unit_price (which mobile often maps to selling price)
    const explicitBuyPrice = pickPreferredMoneyFromRow(
      it,
      [
        'purchase_price',
        'purchasePrice',
        'buy_price',
        'buying_price',
        'cost_price',
        'unit_cost',
        'purchase_rate',
        'buy_rate',
        'cost_rate',
        'cost',
      ],
      NaN
    );
    const fallbackUnitPrice = pickPreferredMoneyFromRow(it, ['unitPrice', 'unit_price', 'rate', 'price'], 0);
    const rawBuyUnit = roundMoney(
      Number.isFinite(explicitBuyPrice) && explicitBuyPrice > 0 ? explicitBuyPrice : fallbackUnitPrice
    );
    const rawLineTotal = roundMoney(
      parseNumericMoney(it.totalPrice ?? it.total_price ?? it.line_total ?? it.subtotal ?? it.total) ?? 0
    );
    const buyUnitPrice =
      rawBuyUnit > 0
        ? rawBuyUnit
        : rawLineTotal > 0 && qty > 0
        ? roundMoney(rawLineTotal / qty)
        : 0;
    const totalPrice =
      buyUnitPrice > 0 && qty > 0
        ? roundMoney(buyUnitPrice * qty)
        : rawLineTotal;

    const itemColorStocks =
      extractColorStocksFromRow(it) ??
      (rawItems.length === 1 ? extractColorStocksFromRow(row) : undefined);
    const itemColorSources = [
      it.primary_color ?? it.primaryColor,
      it.main_color ?? it.mainColor,
      it.first_color ?? it.firstColor,
      it.selected_color ?? it.selectedColor,
      it.color_name ?? it.colorName,
      it.variant_color ?? it.variantColor,
      it.product_color ?? it.productColor,
      it.colors ?? it.color ?? it.colour,
      it.color_variants ?? it.colorVariants ?? it.variants,
      rawItems.length === 1 ? row.primary_color ?? row.primaryColor : undefined,
      rawItems.length === 1 ? row.colors ?? row.color ?? row.colour : undefined,
    ];
    const colorParts: string[] = [];
    const seenColorKeys = new Set<string>();
    const pushColorName = (v: unknown) => {
      const str =
        typeof v === 'string'
          ? v
          : v && typeof v === 'object'
          ? String(
              (v as any).color ??
                (v as any).colour ??
                (v as any).primary_color ??
                (v as any).color_name ??
                (v as any).colorName ??
                (v as any).name ??
                (v as any).label ??
                ''
            )
          : '';
      for (const seg of str.split(/[,;|•·/\n&]+/)) {
        const clean = seg
          .replace(/^[0-9০-৯]+[.)]\s*/, '')
          .replace(/^(?:colors?|colours?|কালারসমূহ|কালার|রঙসমূহ|রঙ)\s*[:=\-–—]+\s*/i, '')
          .trim();
        if (!clean) continue;
        const k = clean.toLowerCase();
        if (seenColorKeys.has(k)) continue;
        seenColorKeys.add(k);
        colorParts.push(clean);
      }
    };
    const ingestColorSource = (src: unknown) => {
      if (!src) return;
      if (Array.isArray(src)) src.forEach(pushColorName);
      else if (src && typeof src === 'object') {
        const rec = src as Record<string, any>;
        const direct = rec.color ?? rec.colour ?? rec.color_name ?? rec.name;
        if (typeof direct === 'string' && direct.trim()) pushColorName(direct);
        else Object.keys(rec).forEach(pushColorName);
      } else if (typeof src === 'string') {
        const trimmed = src.trim();
        if (trimmed.startsWith('{') && trimmed.endsWith('}') && trimmed.includes(':')) {
          try {
            const parsedObj = JSON.parse(trimmed);
            if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
              ingestColorSource(parsedObj);
              return;
            }
          } catch {
            // fall through
          }
        }
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
          const arr = parseJsonArray<any>(trimmed);
          if (arr.length > 0) arr.forEach(pushColorName);
        } else {
          pushColorName(trimmed);
        }
      }
    };
    itemColorSources.forEach(ingestColorSource);
    if (itemColorStocks) {
      Object.keys(itemColorStocks).forEach(pushColorName);
    }

    return {
      id: String(it.id ?? `sitem-${idx}`),
      productId: String(it.productId ?? it.product_id ?? it.item_id ?? it.itemId ?? ''),
      productName: String(it.productName ?? it.product_name ?? it.item_name ?? it.name ?? 'Product'),
      sku: it.sku ?? it.code ?? it.product_code ?? '',
      brand: it.brand ?? it.brand_name ?? '',
      model: it.model ?? it.model_name ?? '',
      color: colorParts.join(', '),
      colorStocks: itemColorStocks,
      ram: it.ram ?? '',
      rom: it.rom ?? it.storage ?? '',
      imeiOrSerial: it.imeiOrSerial ?? it.imei_or_serial ?? it.imei ?? it.serial ?? '',
      unit: normalizeUnitValue(it.unit),
      qty,
      unitPrice: buyUnitPrice,
      totalPrice,
    };
  });

  // Fallback for mobile schemas that store single-item purchases directly on the row without an `items` array
  if (items.length === 0) {
    const topName = String(
      row.product_name ?? row.productName ?? row.item_name ?? row.itemName ?? row.product_title ?? ''
    ).trim();
    const topPid = row.product_id ?? row.productId ?? row.item_id ?? row.itemId ?? '';
    if (topName || topPid) {
      const { qty: topQty, explicit: topExplicit } = extractPurchaseQty(row);
      qtyExplicitFlags.push(topExplicit);
      const explicitBuy = pickPreferredMoneyFromRow(
        row,
        [
          'purchase_price',
          'purchasePrice',
          'buy_price',
          'buying_price',
          'cost_price',
          'unit_cost',
          'purchase_rate',
          'buy_rate',
          'cost_rate',
          'cost',
        ],
        NaN
      );
      const fallbackRate = pickPreferredMoneyFromRow(row, ['unit_price', 'unitPrice', 'rate', 'price'], 0);
      const topUnitPrice = roundMoney(
        Number.isFinite(explicitBuy) && explicitBuy > 0 ? explicitBuy : fallbackRate
      );
      const topLineTotal = roundMoney(topUnitPrice * topQty);
      const topColorStocks = extractColorStocksFromRow(row);
      const topColorParts: string[] = [];
      const seenTopColors = new Set<string>();
      const pushTopColor = (v: unknown) => {
        const str =
          typeof v === 'string'
            ? v
            : v && typeof v === 'object'
            ? String((v as any).color ?? (v as any).colour ?? (v as any).color_name ?? (v as any).colorName ?? (v as any).name ?? (v as any).label ?? '')
            : '';
        for (const seg of str.split(/[,;|•·/\n&]+/)) {
          const clean = seg.trim();
          if (!clean) continue;
          const k = clean.toLowerCase();
          if (seenTopColors.has(k)) continue;
          seenTopColors.add(k);
          topColorParts.push(clean);
        }
      };
      const topColorSources = [
        row.primary_color ?? row.primaryColor,
        row.main_color ?? row.mainColor,
        row.first_color ?? row.firstColor,
        row.selected_color ?? row.selectedColor,
        row.color_name ?? row.colorName,
        row.variant_color ?? row.variantColor,
        row.product_color ?? row.productColor,
        row.colors ?? row.color ?? row.colour,
        row.color_variants ?? row.colorVariants ?? row.variants,
      ];
      const ingestTopColor = (src: unknown) => {
        if (!src) return;
        if (Array.isArray(src)) src.forEach(pushTopColor);
        else if (src && typeof src === 'object') {
          const rec = src as Record<string, any>;
          const direct = rec.color ?? rec.colour ?? rec.color_name ?? rec.name;
          if (typeof direct === 'string' && direct.trim()) pushTopColor(direct);
          else Object.keys(rec).forEach(pushTopColor);
        } else if (typeof src === 'string') {
          const trimmed = src.trim();
          if (trimmed.startsWith('{') && trimmed.endsWith('}') && trimmed.includes(':')) {
            try {
              const parsedObj = JSON.parse(trimmed);
              if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
                ingestTopColor(parsedObj);
                return;
              }
            } catch {
              // fall through
            }
          }
          if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            parseJsonArray<any>(trimmed).forEach(pushTopColor);
          } else {
            pushTopColor(trimmed);
          }
        }
      };
      topColorSources.forEach(ingestTopColor);
      if (topColorStocks) Object.keys(topColorStocks).forEach(pushTopColor);
      items = [
        {
          id: `${row.id ?? 'pur'}-item-0`,
          productId: topPid ? String(topPid) : '',
          productName: topName || 'Product',
          sku: row.sku ?? row.code ?? row.product_code ?? '',
          brand: row.brand ?? row.brand_name ?? '',
          model: row.model ?? row.model_name ?? '',
          color: topColorParts.join(', '),
          colorStocks: topColorStocks,
          ram: row.ram ?? '',
          rom: row.rom ?? row.storage ?? '',
          imeiOrSerial: row.imei_or_serial ?? row.imei ?? row.serial ?? '',
          unit: normalizeUnitValue(row.unit),
          qty: topQty,
          unitPrice: topUnitPrice,
          totalPrice: topLineTotal,
        },
      ];
    }
  }

  // If a single-item row omitted an explicit qty field on the item, check if top-level row had one
  if (items.length === 1 && !qtyExplicitFlags[0]) {
    const topInfo = extractPurchaseQty(row);
    if (topInfo.explicit) {
      qtyExplicitFlags[0] = true;
      const u = items[0].unitPrice;
      items[0] = {
        ...items[0],
        qty: topInfo.qty,
        totalPrice: u > 0 ? roundMoney(u * topInfo.qty) : items[0].totalPrice,
      };
    }
  }

  const itemsTotalFallback = items.reduce((s, it) => s + (it.totalPrice || it.unitPrice * it.qty), 0);
  // Prioritize invoice-level totals BEFORE bare `cost` (which on single-item rows may be unit cost)
  const explicitInvoiceTotal = pickPreferredMoneyFromRow(
    row,
    [
      'purchase_amount',
      'purchaseAmount',
      'total_purchase',
      'total_cost',
      'totalCost',
      'cost_total',
      'grand_total',
      'grandTotal',
      'total_amount',
      'totalAmount',
      'payable_amount',
      'net_amount',
      'bill_amount',
      'total_price',
      'totalPrice',
      'total',
      'amount',
      'subtotal',
    ],
    NaN
  );
  const discount = roundMoney(Math.max(0, parseNumericMoney(row.discount) ?? 0));
  const expectedInvoiceTotal = roundMoney(Math.max(0, itemsTotalFallback - discount));
  const totalAmount = roundMoney(
    Number.isFinite(explicitInvoiceTotal) && explicitInvoiceTotal > 0
      ? explicitInvoiceTotal
      : expectedInvoiceTotal
  );
  // Prevent missing (0) or single-unit total_amount from undercounting multi-piece purchases
  const effectiveTotalAmount =
    itemsTotalFallback > 0
      ? roundMoney(Math.max(totalAmount, expectedInvoiceTotal))
      : totalAmount;

  // Single-item inference: derive unitPrice if missing, or derive qty if qty was missing/1 while total > unitPrice
  if (items.length === 1 && effectiveTotalAmount > 0) {
    const grossTotal = roundMoney(effectiveTotalAmount + discount);
    if (items[0].unitPrice <= 0 && items[0].qty > 0) {
      items[0] = {
        ...items[0],
        unitPrice: roundMoney(grossTotal / items[0].qty),
        totalPrice: grossTotal,
      };
    } else if (
      !qtyExplicitFlags[0] &&
      items[0].unitPrice > 0 &&
      grossTotal > items[0].unitPrice * 1.01
    ) {
      const inferredQty = roundStockQty(grossTotal / items[0].unitPrice);
      if (inferredQty > 1) {
        items[0] = {
          ...items[0],
          qty: inferredQty,
          totalPrice: roundMoney(items[0].unitPrice * inferredQty),
        };
        qtyExplicitFlags[0] = true;
      }
    }
  }

  const rawPaid = roundMoney(pickMoneyFromRow(row, ['paid_amount', 'paidAmount', 'paid', 'amount_paid']));
  const rawDue = pickMoneyFromRow(row, ['due_amount', 'dueAmount', 'due', 'balance_due'], NaN);
  const rawStatus = String(row.payment_status ?? row.paymentStatus ?? '').toLowerCase();

  let paidAmount = rawPaid;
  let dueAmount = Number.isFinite(rawDue) ? roundMoney(rawDue) : Math.max(0, roundMoney(effectiveTotalAmount - paidAmount));
  if (rawStatus === 'paid' && dueAmount <= 0 && effectiveTotalAmount > paidAmount) {
    paidAmount = effectiveTotalAmount;
    dueAmount = 0;
  } else if (paidAmount <= 0 && (!Number.isFinite(rawDue) || rawDue <= 0) && effectiveTotalAmount > 0 && rawStatus !== 'due' && rawStatus !== 'unpaid') {
    paidAmount = effectiveTotalAmount;
    dueAmount = 0;
  } else if (paidAmount > 0 && dueAmount <= 0 && paidAmount < effectiveTotalAmount && rawStatus !== 'paid') {
    dueAmount = Math.max(0, roundMoney(effectiveTotalAmount - paidAmount));
  }

  const paymentStatus: InvoicePaymentStatus =
    rawStatus === 'paid' || rawStatus === 'partial' || rawStatus === 'due'
      ? (rawStatus as InvoicePaymentStatus)
      : dueAmount <= 0
      ? 'paid'
      : paidAmount > 0
      ? 'partial'
      : 'due';

  const rawSubtotal = roundMoney(parseNumericMoney(row.subtotal) ?? 0);
  const effectiveSubtotal =
    itemsTotalFallback > 0
      ? roundMoney(Math.max(rawSubtotal, itemsTotalFallback))
      : rawSubtotal > 0
      ? rawSubtotal
      : effectiveTotalAmount;

  const normalized: StockInvoice = {
    id: String(row.id ?? generateUuid()),
    invoiceNo: String(
      row.invoice_no ??
        row.invoiceNo ??
        row.invoice_number ??
        row.purchase_no ??
        row.purchaseNo ??
        row.bill_no ??
        row.memo_no ??
        row.order_no ??
        row.ref_no ??
        row.reference_no ??
        row.receipt_no ??
        row.voucher_no ??
        `PUR-${String(row.id).slice(0, 6)}`
    ),
    purchaseDate: toLocalISODate(
      [
        row.purchase_date,
        row.purchaseDate,
        row.invoice_date,
        row.bill_date,
        row.order_date,
        row.transaction_date,
        row.entry_date,
        row.entryDate,
        row.stock_date,
        row.date,
        row.created_at,
      ].find((v) => v !== undefined && v !== null && String(v).trim() !== '')
    ),
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
    supplierName: String(
      row.supplier_name ??
        row.supplierName ??
        row.supplier ??
        row.vendor_name ??
        row.vendor ??
        row.party_name ??
        row.dealer_name ??
        row.company_name ??
        'Supplier'
    ),
    supplierPhone: String(
      row.supplier_phone ??
        row.supplierPhone ??
        row.vendor_phone ??
        row.party_phone ??
        row.phone ??
        ''
    ),
    supplierAddress: String(
      row.supplier_address ??
        row.supplierAddress ??
        row.vendor_address ??
        row.party_address ??
        row.address ??
        ''
    ),
    items,
    subtotal: effectiveSubtotal,
    discount,
    totalAmount: effectiveTotalAmount,
    paidAmount,
    dueAmount,
    paymentStatus,
    paymentMethod: (String(row.payment_method ?? row.paymentMethod ?? 'CASH').toUpperCase() as any) || 'CASH',
    notes: row.notes || '',
  };
  stockInvoiceQtyExplicitMap.set(normalized, qtyExplicitFlags);
  return normalized;
}

export function toStockInvoiceRow(
  inv: StockInvoice,
  userId?: string,
  businessId?: string,
  tableName = 'stock_invoices'
): Record<string, any> {
  const enrichedItems = (inv.items || []).map((it) => {
    const cleanName = String(it.productName || '').trim();
    const qty = roundStockQty(Number(it.qty) || 0);
    const unitPrice = roundMoney(Number(it.unitPrice) || 0);
    const totalPrice = roundMoney(it.totalPrice > 0 ? it.totalPrice : unitPrice * qty);
    return {
      ...it,
      productName: cleanName,
      product_name: cleanName,
      name: cleanName,
      product_id: isUuid(it.productId) ? it.productId : it.productId || null,
      qty,
      quantity: qty,
      unitPrice,
      unit_price: unitPrice,
      purchase_price: unitPrice,
      totalPrice,
      total_price: totalPrice,
      ...(it.color ? { color: it.color } : {}),
      ...(it.colorStocks && Object.keys(it.colorStocks).length > 0
        ? { color_stocks: it.colorStocks }
        : {}),
      ...(it.ram ? { ram: it.ram } : {}),
      ...(it.rom ? { rom: it.rom } : {}),
      ...(it.imeiOrSerial ? { imei_or_serial: it.imeiOrSerial, imei: it.imeiOrSerial } : {}),
    };
  });
  const firstItem = enrichedItems[0];
  const summaryProductName = enrichedItems
    .map((it) => it.productName)
    .filter(Boolean)
    .join(', ');
  const totalQty = roundStockQty(enrichedItems.reduce((s, it) => s + it.qty, 0));

  const row: Record<string, any> = {
    id: ensureUuid(inv.id),
    invoice_no: inv.invoiceNo,
    purchase_date: inv.purchaseDate,
    supplier_name: inv.supplierName,
    supplier_phone: inv.supplierPhone || '',
    supplier_address: inv.supplierAddress || '',
    items: enrichedItems,
    subtotal: roundMoney(inv.subtotal),
    discount: roundMoney(inv.discount),
    total_amount: roundMoney(inv.totalAmount),
    paid_amount: roundMoney(inv.paidAmount),
    due_amount: roundMoney(inv.dueAmount),
    payment_status: inv.paymentStatus,
    payment_method: inv.paymentMethod || 'CASH',
    notes: inv.notes || '',
    created_at: inv.createdAt,
  };

  // Map common mobile schema aliases when discovered on stock_invoices / purchases table
  const cols = discoveredColumnsCache.get(tableName);
  if (cols && cols.size > 0) {
    for (const itemCol of ['purchase_items', 'stock_items', 'products', 'line_items']) {
      if (cols.has(itemCol) && row[itemCol] === undefined) row[itemCol] = enrichedItems;
    }
    if (cols.has('invoice_number') && row.invoice_number === undefined) row.invoice_number = inv.invoiceNo;
    if (!cols.has('purchase_date') && cols.has('date')) row.date = inv.purchaseDate;
    if (!cols.has('total_amount') && cols.has('total')) row.total = roundMoney(inv.totalAmount);
    if (!cols.has('paid_amount') && cols.has('paid')) row.paid = roundMoney(inv.paidAmount);
    if (!cols.has('due_amount') && cols.has('due')) row.due = roundMoney(inv.dueAmount);
    if (!cols.has('payment_method') && cols.has('payment_type')) row.payment_type = inv.paymentMethod || 'CASH';
    if (summaryProductName) {
      for (const nameCol of ['product_name', 'productName', 'item_name', 'title']) {
        if (cols.has(nameCol) && row[nameCol] === undefined) row[nameCol] = summaryProductName;
      }
    }
    if (firstItem) {
      if (cols.has('product_id') && row.product_id === undefined && isUuid(firstItem.productId)) {
        row.product_id = firstItem.productId;
      }
      if (cols.has('qty') && row.qty === undefined) row.qty = totalQty;
      if (cols.has('quantity') && row.quantity === undefined) row.quantity = totalQty;
      if (cols.has('unit_price') && row.unit_price === undefined) row.unit_price = firstItem.unitPrice;
      if (cols.has('purchase_price') && row.purchase_price === undefined) row.purchase_price = firstItem.unitPrice;
      if (firstItem.color && cols.has('color') && row.color === undefined) row.color = firstItem.color;
      if (firstItem.ram && cols.has('ram') && row.ram === undefined) row.ram = firstItem.ram;
      if (firstItem.rom && cols.has('rom') && row.rom === undefined) row.rom = firstItem.rom;
      if (firstItem.imeiOrSerial && cols.has('imei_or_serial') && row.imei_or_serial === undefined) {
        row.imei_or_serial = firstItem.imeiOrSerial;
      }
    }
  }

  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  if (effectiveBiz) row.business_id = effectiveBiz;
  if (userId) row.user_id = userId;
  return row;
}

// Module-level caches for discovered columns, types, tables, constraints, and tenant/business IDs
const discoveredColumnsCache = new Map<string, Set<string>>();
const discoveredColumnTypesCache = new Map<string, Map<string, { type?: string; format?: string }>>();
const discoveredTablesListCache = new Set<string>();
const schemaLoadedForProject = new Set<string>();
const anonSchemaCheckedForProject = new Set<string>();
let schemaHasAuthenticatedSnapshot = false;
const inFlightSchemaMap = new Map<string, Promise<void>>();
const missingColumnsCache = new Map<string, Set<string>>();
const missingTablesCache = new Set<string>();
const MISSING_TABLES_STORAGE_PREFIX = 'hn_missing_tables_v1_';
const MISSING_TABLES_TTL_MS = 30 * 60 * 1000;
let activeMissingCacheKey: string | null = null;
const discoveredConstraintSamplesCache = new Map<string, Map<string, string[]>>();
const discoveredPaymentStyleCache = new Map<string, 'lower' | 'upper' | 'title'>();
let resolvedBusinessIdCache: string | null = null;
let lastAuthenticatedUserId: string | null = null;

function withTimeoutFallback<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

function loadMissingTablesForProject(projectUrl?: string) {
  const cleanUrl = normalizeSupabaseUrl(projectUrl || '');
  if (!cleanUrl) return;
  const key = `${MISSING_TABLES_STORAGE_PREFIX}${cleanUrl}`;
  if (activeMissingCacheKey === key) return;
  activeMissingCacheKey = key;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      Array.isArray(parsed.tables) &&
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts < MISSING_TABLES_TTL_MS
    ) {
      parsed.tables.forEach((t: any) => {
        if (typeof t === 'string' && t.trim()) missingTablesCache.add(t.trim().toLowerCase());
      });
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function persistMissingTables() {
  if (!activeMissingCacheKey) return;
  try {
    window.sessionStorage.setItem(
      activeMissingCacheKey,
      JSON.stringify({ ts: Date.now(), tables: Array.from(missingTablesCache) })
    );
  } catch {
    // ignore storage errors
  }
}

function isMissingTableError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'PGRST205' || err.code === '42P01') return true;
  const msg = (err.message || '').toLowerCase();
  return (
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('table missing (cached)')
  );
}

function rememberMissingTable(tableName: string) {
  const clean = String(tableName || '').trim().toLowerCase();
  if (!clean) return;
  const prevSize = missingTablesCache.size;
  missingTablesCache.add(clean);
  if (missingTablesCache.size !== prevSize) {
    persistMissingTables();
  }
}

function canQueryTable(tableName: string): boolean {
  const clean = String(tableName || '').trim().toLowerCase();
  if (!clean) return false;
  if (missingTablesCache.has(clean)) return false;
  if (
    schemaHasAuthenticatedSnapshot &&
    discoveredTablesListCache.size > 0 &&
    !discoveredTablesListCache.has(tableName) &&
    !discoveredTablesListCache.has(clean)
  ) {
    return false;
  }
  return true;
}
const resolvedTenantIdsCache: {
  business_id?: string;
  shop_id?: string;
  store_id?: string;
  company_id?: string;
  tenant_id?: string;
  owner_id?: string;
  user_id?: string;
} = {};

function readPersistedSalesmanToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(SALESMAN_TOKEN_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function setPersistedSalesmanToken(token: string | null) {
  activeSalesmanSessionToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      window.localStorage.setItem(SALESMAN_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(SALESMAN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

let activeSalesmanSessionToken: string | null = readPersistedSalesmanToken();

async function isSalesmanRpcWriteMode(client: SupabaseClient): Promise<boolean> {
  if (!activeSalesmanSessionToken) {
    activeSalesmanSessionToken = readPersistedSalesmanToken();
  }
  if (!activeSalesmanSessionToken) return false;
  try {
    const sess = await client.auth.getSession();
    return !sess?.data?.session?.user?.id;
  } catch {
    return true;
  }
}

export function hasActiveSalesmanRpcToken(): boolean {
  if (!activeSalesmanSessionToken) {
    activeSalesmanSessionToken = readPersistedSalesmanToken();
  }
  return Boolean(activeSalesmanSessionToken);
}

export function clearSalesmanSessionToken() {
  setPersistedSalesmanToken(null);
}

export function clearSupabaseTenantCache() {
  resolvedBusinessIdCache = null;
  lastAuthenticatedUserId = null;
  activeSalesmanSessionToken = null;
  delete resolvedTenantIdsCache.business_id;
  delete resolvedTenantIdsCache.shop_id;
  delete resolvedTenantIdsCache.store_id;
  delete resolvedTenantIdsCache.company_id;
  delete resolvedTenantIdsCache.tenant_id;
  delete resolvedTenantIdsCache.owner_id;
  delete resolvedTenantIdsCache.user_id;
  inFlightFetchMap.clear();
}

export function clearSupabaseMissingCaches() {
  missingTablesCache.clear();
  missingColumnsCache.clear();
  if (activeMissingCacheKey) {
    try {
      window.sessionStorage.removeItem(activeMissingCacheKey);
    } catch {
      // ignore storage errors
    }
  }
}

export function clearSupabaseSchemaCaches() {
  discoveredTablesListCache.clear();
  discoveredColumnsCache.clear();
  discoveredColumnTypesCache.clear();
  schemaLoadedForProject.clear();
  anonSchemaCheckedForProject.clear();
  schemaHasAuthenticatedSnapshot = false;
  inFlightSchemaMap.clear();
  discoveredConstraintSamplesCache.clear();
  discoveredPaymentStyleCache.clear();
  clearSupabaseMissingCaches();
}

export function setResolvedBusinessId(businessId?: string | null) {
  if (businessId && isUuid(businessId)) {
    const clean = businessId.trim();
    resolvedBusinessIdCache = clean;
    resolvedTenantIdsCache.business_id = clean;
  }
}

async function ensureSchemaDiscovered(
  config?: SupabaseConfig | null,
  accessToken?: string
): Promise<void> {
  if (!config?.projectUrl || !config?.publishableKey) return;
  const cleanUrl = normalizeSupabaseUrl(config.projectUrl);
  const cleanKey = normalizeSupabaseKey(config.publishableKey);
  if (!cleanUrl || !cleanKey) return;
  const hasToken = Boolean(accessToken && accessToken.trim());
  const sig = `${cleanUrl}::${cleanKey}::${hasToken ? 'auth' : 'anon'}`;
  if (hasToken && schemaLoadedForProject.has(`${cleanUrl}::${cleanKey}`) && schemaHasAuthenticatedSnapshot) {
    return;
  }
  if (!hasToken && anonSchemaCheckedForProject.has(`${cleanUrl}::${cleanKey}`)) {
    return;
  }

  const existing = inFlightSchemaMap.get(sig);
  if (existing) return existing;

  const p = (async () => {
    try {
      await inspectSupabaseSchema(cleanUrl, cleanKey, accessToken);
    } catch {
      // ignore if OpenAPI is restricted
    }
  })();

  inFlightSchemaMap.set(sig, p);
  try {
    await p;
  } finally {
    inFlightSchemaMap.delete(sig);
  }
}

async function ensureSchemaForClient(client: SupabaseClient): Promise<void> {
  const cfg = clientConfigMap.get(client);
  if (cfg) {
    await ensureSchemaDiscovered(cfg);
  }
}

function captureTenantIdsFromRow(row: any, tableName?: string, targetUserId?: string) {
  if (!row || typeof row !== 'object') return;
  if (targetUserId) {
    const targetLower = String(targetUserId).trim().toLowerCase();
    const rowOwners = [
      row.user_id,
      row.owner_id,
      row.uid,
      row.created_by,
      row.merchant_id,
      row.auth_id,
      row.auth_user_id,
    ].filter((v) => v !== undefined && v !== null && String(v).trim() !== '');
    if (rowOwners.length > 0 && !rowOwners.some((v) => String(v).trim().toLowerCase() === targetLower)) {
      return;
    }
  }
  const biz = extractBusinessIdFromRow(row, tableName);
  if (biz && !resolvedTenantIdsCache.business_id) {
    resolvedTenantIdsCache.business_id = biz;
    if (!resolvedBusinessIdCache) resolvedBusinessIdCache = biz;
  }
  if (isUuid(row.shop_id) && !resolvedTenantIdsCache.shop_id) {
    resolvedTenantIdsCache.shop_id = String(row.shop_id).trim();
  } else if (tableName && ['shops', 'shop', 'shop_settings'].includes(tableName.toLowerCase()) && isUuid(row.id) && !resolvedTenantIdsCache.shop_id) {
    resolvedTenantIdsCache.shop_id = String(row.id).trim();
  }
  if (isUuid(row.store_id) && !resolvedTenantIdsCache.store_id) {
    resolvedTenantIdsCache.store_id = String(row.store_id).trim();
  }
  if (isUuid(row.company_id) && !resolvedTenantIdsCache.company_id) {
    resolvedTenantIdsCache.company_id = String(row.company_id).trim();
  }
  if (isUuid(row.tenant_id) && !resolvedTenantIdsCache.tenant_id) {
    resolvedTenantIdsCache.tenant_id = String(row.tenant_id).trim();
  }
  if (isUuid(row.owner_id) && !resolvedTenantIdsCache.owner_id) {
    resolvedTenantIdsCache.owner_id = String(row.owner_id).trim();
  }
  if (isUuid(row.user_id) && !resolvedTenantIdsCache.user_id) {
    resolvedTenantIdsCache.user_id = String(row.user_id).trim();
  }
}

function extractBusinessIdFromRow(row: any, tableName?: string): string | null {
  if (!row || typeof row !== 'object') return null;
  const direct = row.business_id ?? row.businessId;
  if (isUuid(direct)) return String(direct).trim();
  if (
    tableName &&
    ['businesses', 'business', 'shops', 'shop'].includes(tableName.toLowerCase()) &&
    isUuid(row.id)
  ) {
    return String(row.id).trim();
  }
  return null;
}

async function resolveBusinessIdFromClient(
  client: SupabaseClient,
  fallbackUserId?: unknown
): Promise<string | null> {
  if (resolvedBusinessIdCache && isUuid(resolvedBusinessIdCache)) {
    return resolvedBusinessIdCache;
  }

  let authUid: string | null = isUuid(fallbackUserId) ? String(fallbackUserId).trim() : null;
  try {
    const sessRes = await client.auth.getSession();
    const user = sessRes.data?.session?.user;
    if (user) {
      if (!authUid && isUuid(user.id)) authUid = user.id;
      const metaBiz =
        user.user_metadata?.business_id ??
        user.user_metadata?.businessId ??
        user.user_metadata?.shop_id;
      if (isUuid(metaBiz)) {
        const clean = String(metaBiz).trim();
        resolvedBusinessIdCache = clean;
        resolvedTenantIdsCache.business_id = clean;
        return clean;
      }
    }
  } catch {
    // ignore
  }

  await ensureSchemaForClient(client);

  // Only query candidate tables that actually exist if schema is discovered
  const rawCandidates = [
    'businesses',
    'business',
    'business_members',
    'business_users',
    'profiles',
    'users',
    'shops',
    'shop_settings',
    'products',
    'sales',
    'customers',
  ];
  const candidateTables =
    discoveredTablesListCache.size > 0
      ? rawCandidates.filter((t) => discoveredTablesListCache.has(t))
      : rawCandidates;

  const probeOneTable = async (tbl: string): Promise<string | null> => {
    try {
      // Strictly require an authenticated user ID — never probe arbitrary rows
      if (!authUid) return null;
      const rows = await safeQueryScopedRows(client, tbl, [{ col: 'user_id', val: authUid }, { col: 'owner_id', val: authUid }, { col: 'id', val: authUid }, { col: 'created_by', val: authUid }], 5);
      if (rows.length > 0) {
        for (const r of rows) {
          captureTenantIdsFromRow(r, tbl, authUid);
          const found = extractBusinessIdFromRow(r, tbl);
          if (found) return found;
        }
      }
    } catch {
      // ignore missing table or permission error
    }
    return null;
  };

  // Run all probes in parallel so resolving takes 1 round-trip instead of 22 sequential requests
  const results = await Promise.all(candidateTables.map(probeOneTable));
  const found = results.find((r): r is string => Boolean(r));
  if (found) {
    resolvedBusinessIdCache = found;
    resolvedTenantIdsCache.business_id = found;
    return found;
  }

  return null;
}

function filterPayloadToDiscoveredColumns(tableName: string, payload: Record<string, any>) {
  const knownCols = discoveredColumnsCache.get(tableName);
  if (knownCols && knownCols.size > 0) {
    Object.keys(payload).forEach((k) => {
      if (!knownCols.has(k)) {
        delete payload[k];
      }
    });
  }
  const knownMissing = missingColumnsCache.get(tableName);
  if (knownMissing) {
    knownMissing.forEach((col) => {
      if (col in payload) delete payload[col];
    });
  }
}

function buildCheckConstraintCandidates(
  tableName: string,
  col: string,
  currentVal: unknown
): (string | null)[] {
  const candidates: (string | null)[] = [];
  const add = (v: string | null) => {
    if (!candidates.includes(v)) candidates.push(v);
  };

  // Prioritize real values already stored in this Supabase table
  const samples = discoveredConstraintSamplesCache.get(tableName)?.get(col) || [];
  samples.forEach((s) => add(s));

  const raw = String(currentVal ?? '').trim();
  const low = raw.toLowerCase();

  if (col === 'payment_method' || col === 'payment_type') {
    if (low) {
      add(low);
      add(low === 'bkash' ? 'bKash' : low.charAt(0).toUpperCase() + low.slice(1));
      add(low.toUpperCase());
    }
    if (low === 'bkash' || low === 'nagad') {
      [
        'bkash',
        'nagad',
        'mobile_banking',
        'mobile',
        'mfs',
        'online',
        'digital',
        'wallet',
        'bKash',
        'Nagad',
        'Mobile Banking',
        'MOBILE_BANKING',
        'MOBILE',
      ].forEach(add);
    } else if (low === 'card') {
      ['card', 'Card', 'pos', 'bank', 'bank_card', 'debit_card', 'credit_card'].forEach(add);
    } else if (low === 'bank') {
      ['bank', 'Bank', 'bank_transfer', 'transfer', 'cheque', 'online'].forEach(add);
    } else if (low === 'due') {
      ['due', 'Due', 'credit', 'unpaid', 'payable'].forEach(add);
    }
    [
      'cash',
      'Cash',
      'CASH',
      'bank',
      'Bank',
      'bkash',
      'bKash',
      'nagad',
      'card',
      'mobile_banking',
      'mobile',
      'online',
      'other',
      'Other',
      'OTHER',
      null,
    ].forEach(add);
    return candidates;
  }

  if (col === 'category') {
    if (low) {
      add(low);
      add(low.charAt(0).toUpperCase() + low.slice(1));
      add(low.toUpperCase());
    }
    [
      'other',
      'Other',
      'OTHER',
      'general',
      'General',
      'misc',
      'miscellaneous',
      'rent',
      'utilities',
      'utility',
      'salary',
      'transport',
      'maintenance',
      'marketing',
      'stock',
      'purchase',
      'supplies',
      'operational',
      null,
    ].forEach(add);
    return candidates;
  }

  if (col === 'payment_status' || col === 'status') {
    [
      'paid',
      'Paid',
      'PAID',
      'partial',
      'Partial',
      'due',
      'Due',
      'unpaid',
      'pending',
      'completed',
      null,
    ].forEach(add);
    return candidates;
  }

  if (low) {
    add(low);
    add(low.charAt(0).toUpperCase() + low.slice(1));
    add(low.toUpperCase());
  }
  add('other');
  add(null);
  return candidates;
}

function isTransientNetworkError(message: string): boolean {
  const m = String(message || '').toLowerCase();
  return (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('load failed') ||
    m.includes('fetch failed') ||
    m.includes('network request failed') ||
    m.includes('econnreset') ||
    m.includes('etimedout') ||
    m.includes('timeout') ||
    m.includes('aborted')
  );
}

function formatSyncErrorMessage(rawMessage: string): string {
  if (!isTransientNetworkError(rawMessage)) return rawMessage;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'ইন্টারনেট সংযোগ বিচ্ছিন্ন। সংযোগ চালু হলে আবার চেষ্টা করুন।';
  }
  return 'সার্ভারের সাথে সংযোগে সমস্যা হয়েছে (নেটওয়ার্ক ধীর বা বিচ্ছিন্ন)। একটু পর আবার চেষ্টা করুন।';
}

function sanitizeRowPayload(payload: Record<string, any>): void {
  for (const key of Object.keys(payload)) {
    const val = payload[key];
    if (val === undefined) {
      delete payload[key];
    } else if (typeof val === 'number' && !Number.isFinite(val)) {
      payload[key] = 0;
    }
  }
}

// Automatically maps aliases, strips unknown columns, injects tenant IDs, & handles NOT-NULL/CHECK/missing qty cols
export async function smartUpsertRow(
  client: SupabaseClient,
  tableName: string,
  row: Record<string, any>
): Promise<{ error: { message: string } | null; savedId?: string }> {
  // Route salesman writes through server-verified SECURITY DEFINER RPC when no Supabase Auth JWT is active
  if (await isSalesmanRpcWriteMode(client)) {
    const normTbl = tableName.trim().toLowerCase();
    const allowTbl = ['products', 'sales', 'customers', 'stock_invoices', 'expenses'].includes(normTbl)
      ? normTbl
      : '';
    if (allowTbl && activeSalesmanSessionToken) {
      const rpcRes = await client.rpc('hisabnexa_salesman_mutate', {
        p_token: activeSalesmanSessionToken,
        p_table: allowTbl,
        p_op: 'upsert',
        p_row: row,
      });
      if (rpcRes.error) {
        return { error: { message: rpcRes.error.message } };
      }
      const resObj = rpcRes.data as any;
      if (resObj && resObj.ok === false) {
        return { error: { message: String(resObj.error || 'Salesman write rejected') } };
      }
      return { error: null, savedId: resObj?.id ? String(resObj.id) : row.id ? String(row.id) : undefined };
    }
  }

  // Ensure OpenAPI column definitions are discovered before the first upsert so we sync in 1 HTTP call
  await ensureSchemaForClient(client);

  const payload: Record<string, any> = { ...row };
  const intendedQty =
    'stock_qty' in row && typeof row.stock_qty === 'number'
      ? Math.max(0, roundStockQty(row.stock_qty))
      : null;

  const cols = discoveredColumnsCache.get(tableName);
  const colTypes = discoveredColumnTypesCache.get(tableName);

  // If toProductRow ran before schema discovery completed, hydrate newly discovered quantity/alias/tenant columns now
  if (cols && cols.size > 0) {
    if (intendedQty !== null) {
      const hasDecimalCol = STOCK_QTY_KEYS.some(
        (k) => cols.has(k) && colTypes?.get(k)?.type && colTypes.get(k)?.type !== 'integer'
      );
      for (const k of STOCK_QTY_KEYS) {
        if (!cols.has(k)) continue;
        const t = colTypes?.get(k)?.type;
        if (t === 'boolean') payload[k] = intendedQty > 0;
        else if (t === 'integer' && !Number.isInteger(intendedQty) && hasDecimalCol) payload[k] = Math.round(intendedQty);
        else payload[k] = intendedQty;
      }
    }
    if (row.name !== undefined) {
      for (const k of ['name', 'product_name', 'title', 'item_name']) {
        if (cols.has(k) && payload[k] === undefined) payload[k] = row.name;
      }
    }
    if (row.selling_price !== undefined) {
      for (const k of ['selling_price', 'sellingPrice', 'sell_price', 'sale_price', 'price', 'unit_price']) {
        if (cols.has(k) && payload[k] === undefined) payload[k] = row.selling_price;
      }
    }
    if (row.purchase_price !== undefined) {
      for (const k of ['purchase_price', 'purchasePrice', 'buy_price', 'buying_price', 'cost_price', 'cost']) {
        if (cols.has(k) && payload[k] === undefined) payload[k] = row.purchase_price;
      }
    }
    if (row.brand !== undefined) {
      for (const k of ['brand', 'brand_name', 'company', 'company_name']) {
        if (cols.has(k) && payload[k] === undefined) payload[k] = row.brand;
      }
    }
    if (row.model !== undefined) {
      for (const k of ['model', 'model_name']) {
        if (cols.has(k) && payload[k] === undefined) payload[k] = row.model;
      }
    }
    // Hydrate color stocks, color aliases, IMEIs, and variant JSON columns if schema finished after toProductRow
    if (
      intendedQty !== null ||
      row.color_stocks !== undefined ||
      row.color_imeis !== undefined ||
      Array.isArray(row.colors)
    ) {
      const rawColorStocks =
        row.color_stocks && typeof row.color_stocks === 'object' && !Array.isArray(row.color_stocks)
          ? (row.color_stocks as Record<string, number>)
          : undefined;
      const rawColorImeis =
        row.color_imeis && typeof row.color_imeis === 'object' && !Array.isArray(row.color_imeis)
          ? (row.color_imeis as Record<string, string[]>)
          : undefined;
      const rawColors = Array.isArray(row.colors) ? (row.colors as string[]) : undefined;
      applyColorStockColumnsToPayload(
        payload,
        {
          colorStocks: rawColorStocks,
          colorImeis: rawColorImeis,
          colors: rawColors,
          ram: typeof row.ram === 'string' ? row.ram : undefined,
          rom: typeof row.rom === 'string' ? row.rom : undefined,
          stockQty: intendedQty ?? 0,
        },
        cols,
        colTypes
      );
    }
    // Hydrate sales item / product name aliases if schema discovery completed after toSaleRow
    if (Array.isArray(row.items) && row.items.length > 0 && ('invoice_no' in row || 'grand_total' in row)) {
      const firstIt = row.items[0] || {};
      const itemNames = row.items
        .map((it: any) => String(it?.name || it?.product_name || it?.productName || it?.item_name || '').trim())
        .filter(Boolean);
      const summaryName = itemNames.join(', ');
      const totalQty = roundStockQty(
        row.items.reduce((sum: number, it: any) => sum + (Number(it?.qty ?? it?.quantity) || 0), 0)
      );
      for (const itemCol of ['sale_items', 'invoice_items', 'order_items', 'products', 'line_items', 'cart_items']) {
        if (cols.has(itemCol) && payload[itemCol] === undefined) payload[itemCol] = row.items;
      }
      if (summaryName) {
        for (const nameCol of ['product_name', 'productName', 'item_name', 'itemName', 'product_title', 'title']) {
          if (cols.has(nameCol) && payload[nameCol] === undefined) payload[nameCol] = summaryName;
        }
      }
      const firstPid = firstIt.product_id ?? firstIt.productId;
      if (cols.has('product_id') && payload.product_id === undefined && isUuid(firstPid)) {
        payload.product_id = firstPid;
      }
      if (cols.has('qty') && payload.qty === undefined) payload.qty = totalQty;
      if (cols.has('quantity') && payload.quantity === undefined) payload.quantity = totalQty;
      if (cols.has('unit_price') && payload.unit_price === undefined && firstIt.unit_price !== undefined) {
        payload.unit_price = firstIt.unit_price;
      }
      if (cols.has('purchase_price') && payload.purchase_price === undefined && firstIt.purchase_price !== undefined) {
        payload.purchase_price = firstIt.purchase_price;
      }
      const invNoSeed = row.invoice_no ?? row.invoiceNo ?? row.invoice_number ?? row.memo_no ?? row.bill_no;
      if (invNoSeed) {
        for (const invCol of ['invoice_no', 'invoice_number', 'memo_no', 'bill_no']) {
          if (cols.has(invCol) && (payload[invCol] === undefined || payload[invCol] === null || payload[invCol] === '')) {
            payload[invCol] = invNoSeed;
          }
        }
      }
    }
    if (cols.has('is_active') && colTypes?.get('is_active')?.type === 'boolean' && payload.is_active === undefined) {
      payload.is_active = true;
    }
    if (cols.has('active') && colTypes?.get('active')?.type === 'boolean' && payload.active === undefined) {
      payload.active = true;
    }
    if (cols.has('is_deleted') && colTypes?.get('is_deleted')?.type === 'boolean' && payload.is_deleted === undefined) {
      payload.is_deleted = false;
    }
  }

  filterPayloadToDiscoveredColumns(tableName, payload);

  // Ensure auth user_id & all expected tenant columns (business_id, shop_id, owner_id, store_id) are populated
  try {
    const sessRes = await client.auth.getSession();
    const authUid = sessRes.data?.session?.user?.id || resolvedTenantIdsCache.user_id;
    if (authUid && (!payload.user_id || !isUuid(payload.user_id))) {
      if (!cols || cols.has('user_id')) {
        payload.user_id = authUid;
      }
    }
    const needsBiz =
      !payload.business_id ||
      !isUuid(payload.business_id) ||
      (cols?.has('shop_id') && !payload.shop_id) ||
      (cols?.has('store_id') && !payload.store_id);
    if (needsBiz && (!cols || cols.has('business_id') || cols.has('shop_id') || cols.has('store_id'))) {
      const bizId =
        (isUuid(payload.business_id) ? payload.business_id : null) ||
        resolvedBusinessIdCache ||
        (await resolveBusinessIdFromClient(client, authUid));
      if (bizId) {
        if (!cols || cols.has('business_id')) payload.business_id = bizId;
        if (cols?.has('shop_id') && !payload.shop_id) payload.shop_id = resolvedTenantIdsCache.shop_id || bizId;
        if (cols?.has('store_id') && !payload.store_id) payload.store_id = resolvedTenantIdsCache.store_id || bizId;
      }
    }
    if (cols?.has('owner_id') && !payload.owner_id) {
      const ownerUid = resolvedTenantIdsCache.owner_id || (isUuid(authUid) ? authUid : null);
      if (ownerUid) payload.owner_id = ownerUid;
    }
    if (cols?.has('created_by') && !payload.created_by && isUuid(authUid)) {
      payload.created_by = authUid;
    }
  } catch {
    // ignore
  }

  const triedConstraintValues = new Map<string, Set<string>>();
  const triedQtyFallbackCols = new Set<string>(
    Object.keys(payload).filter((k) => STOCK_QTY_KEYS.includes(k))
  );
  let adaptedPaymentMethod = false;
  let networkRetries = 0;
  const maxNetworkRetries = 3;

  for (let attempt = 0; attempt < 30; attempt++) {
    sanitizeRowPayload(payload);
    let error: { message: string } | null = null;
    try {
      const res = await client.from(tableName).upsert(payload);
      error = res.error;
    } catch (thrown: any) {
      error = { message: thrown?.message || String(thrown || 'TypeError: Failed to fetch') };
    }
    // If upsert failed on an existing UUID row due to secondary unique key or RLS INSERT restriction,
    // try a direct UPDATE scoped by id (and owner user_id when present).
    if (error && isUuid(payload.id)) {
      const errLow = error.message.toLowerCase();
      if (
        errLow.includes('duplicate key') ||
        errLow.includes('unique constraint') ||
        errLow.includes('row-level security') ||
        errLow.includes('42501') ||
        errLow.includes('23505')
      ) {
        try {
          const patchPayload: Record<string, any> = { ...payload };
          delete patchPayload.id;
          delete patchPayload.created_at;
          delete patchPayload.created_by;
          let uq = client.from(tableName).update(patchPayload).eq('id', payload.id).select('id');
          if (payload.user_id && isUuid(payload.user_id) && (!cols || cols.has('user_id'))) {
            uq = uq.eq('user_id', payload.user_id);
          }
          const updRes = await uq;
          if (!updRes.error && Array.isArray(updRes.data) && updRes.data.length > 0) {
            error = null;
          }
        } catch {
          // keep original upsert error
        }
      }
    }
    if (!error) {
      if (adaptedPaymentMethod && typeof payload.payment_method === 'string' && payload.payment_method) {
        const val = payload.payment_method;
        if (val === val.toLowerCase()) discoveredPaymentStyleCache.set(tableName, 'lower');
        else if (val === val.toUpperCase()) discoveredPaymentStyleCache.set(tableName, 'upper');
        else discoveredPaymentStyleCache.set(tableName, 'title');
      }
      // Remember the working quantity column if schema discovery wasn't available
      if (intendedQty !== null) {
        const activeQtyCol = Object.keys(payload).find((k) => STOCK_QTY_KEYS.includes(k));
        if (activeQtyCol) {
          let known = discoveredColumnsCache.get(tableName);
          if (!known) {
            known = new Set<string>(Object.keys(payload));
            discoveredColumnsCache.set(tableName, known);
          } else {
            known.add(activeQtyCol);
          }
        }
      }
      return { error: null, savedId: payload.id ? String(payload.id) : undefined };
    }

    const colMatch =
      error.message.match(/Could not find the '([^']+)' column/i) ||
      error.message.match(/column "([^"]+)" of relation/i);
    if (colMatch && colMatch[1] && colMatch[1] in payload) {
      const missingCol = colMatch[1];
      let set = missingColumnsCache.get(tableName);
      if (!set) {
        set = new Set<string>();
        missingColumnsCache.set(tableName, set);
      }
      set.add(missingCol);
      delete payload[missingCol];

      // CRITICAL: Never strip the only quantity column and silently insert 0!
      // Rotate to the next quantity column alias if schema wasn't discovered via OpenAPI.
      if (intendedQty !== null && STOCK_QTY_KEYS.includes(missingCol)) {
        const stillHasQtyCol = Object.keys(payload).some((k) => STOCK_QTY_KEYS.includes(k));
        if (!stillHasQtyCol) {
          const nextQtyCol = STOCK_QTY_KEYS.find(
            (k) => k !== 'in_stock' && !triedQtyFallbackCols.has(k) && !set!.has(k)
          );
          if (nextQtyCol) {
            triedQtyFallbackCols.add(nextQtyCol);
            payload[nextQtyCol] = intendedQty;
          }
        }
      }
      // Rotate sales `items` JSON column alias when OpenAPI is hidden and `items` does not exist
      const saleItemCols = ['items', 'sale_items', 'invoice_items', 'order_items', 'products', 'line_items', 'cart_items'];
      if (
        Array.isArray(row.items) &&
        row.items.length > 0 &&
        saleItemCols.includes(missingCol) &&
        ('invoice_no' in row || 'grand_total' in row)
      ) {
        const stillHasItemsCol = Object.keys(payload).some((k) => saleItemCols.includes(k));
        if (!stillHasItemsCol) {
          const nextItemCol = saleItemCols.find((k) => k !== missingCol && !set!.has(k));
          if (nextItemCol) {
            payload[nextItemCol] = row.items;
          }
        }
      }
      continue;
    }

    // Handle integer column mismatch on decimals (round mirror int col or surface clear SQL notice)
    if (
      error.message.toLowerCase().includes('invalid input syntax for type integer') &&
      intendedQty !== null &&
      !Number.isInteger(intendedQty)
    ) {
      const valMatch = error.message.match(/integer:\s*"([^"]+)"/i);
      if (valMatch && !Number.isInteger(Number(valMatch[1]))) {
        const qtyColsInPayload = Object.keys(payload).filter(
          (k) => STOCK_QTY_KEYS.includes(k) && typeof payload[k] === 'number' && !Number.isInteger(payload[k])
        );
        if (qtyColsInPayload.length > 1) {
          // Keep stock_qty decimal if it's numeric, round secondary legacy column
          payload[qtyColsInPayload[qtyColsInPayload.length - 1]] = Math.round(intendedQty);
          continue;
        }
        return {
          error: {
            message:
              'দশমিক পরিমাণ সেভ করতে Supabase SQL Editor-এ একবার আপগ্রেড SQL রান করুন (stock_qty integer -> numeric)।',
          },
        };
      }
    }

    // Auto-recover from NOT NULL constraint violations (e.g. business_id, shop_id, owner_id, user_id, title, date)
    const notNullMatch = error.message.match(
      /null value in column "([^"]+)" of relation/i
    );
    if (notNullMatch && notNullMatch[1]) {
      const col = notNullMatch[1];
      let resolvedValue: any = undefined;

      if (col === 'business_id' || col === 'shop_id' || col === 'store_id' || col === 'company_id' || col === 'tenant_id') {
        resolvedValue = await resolveBusinessIdFromClient(client, payload.user_id);
        if (!resolvedValue && isUuid(payload.user_id)) {
          resolvedValue = payload.user_id;
        }
      } else if (col === 'user_id' || col === 'owner_id' || col === 'created_by') {
        if (isUuid(payload.user_id)) {
          resolvedValue = payload.user_id;
        } else {
          const sessRes = await client.auth.getSession();
          const uid = sessRes.data?.session?.user?.id;
          if (uid) resolvedValue = uid;
        }
      } else if (col === 'date') {
        resolvedValue =
          payload.sale_date ?? row.sale_date ?? payload.expense_date ?? row.expense_date ?? payload.purchase_date ?? row.purchase_date ?? String(payload.created_at || row.created_at || '').slice(0, 10);
      } else if (col === 'sale_date') {
        resolvedValue = payload.date ?? row.date ?? String(payload.created_at || row.created_at || '').slice(0, 10);
      } else if (col === 'expense_date') {
        resolvedValue = (payload.date ?? row.date) || String(payload.created_at || row.created_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
      } else if ((col === 'title' || col === 'expense_name' || col === 'product_name' || col === 'item_name') && (payload.name || row.name || payload.product_name || row.product_name || payload.item_name || row.item_name)) {
        resolvedValue = payload.name || row.name || payload.product_name || row.product_name || payload.item_name || row.item_name;
      } else if (col === 'name' && (payload.title || row.title || payload.expense_name || row.expense_name || payload.product_name || row.product_name || payload.item_name || row.item_name)) {
        resolvedValue = payload.title || row.title || payload.expense_name || row.expense_name || payload.product_name || row.product_name || payload.item_name || row.item_name;
      } else if (col === 'qty' && (payload.quantity ?? row.quantity ?? row.qty) !== undefined) {
        resolvedValue = payload.quantity ?? row.quantity ?? row.qty;
      } else if (col === 'quantity' && (payload.qty ?? row.qty ?? row.quantity) !== undefined) {
        resolvedValue = payload.qty ?? row.qty ?? row.quantity;
      } else if (col === 'unit_price' && (payload.price ?? row.price ?? row.unit_price) !== undefined) {
        resolvedValue = payload.price ?? row.price ?? row.unit_price;
      } else if (col === 'total_price' && (payload.total ?? row.total ?? payload.subtotal ?? row.subtotal ?? payload.line_total ?? row.line_total) !== undefined) {
        resolvedValue = payload.total ?? row.total ?? payload.subtotal ?? row.subtotal ?? payload.line_total ?? row.line_total;
      } else if ((col === 'total' || col === 'total_amount' || col === 'grand_total') && (payload.grand_total ?? row.grand_total ?? payload.total_amount ?? row.total_amount ?? payload.total ?? row.total ?? payload.amount ?? row.amount) !== undefined) {
        resolvedValue = payload.grand_total ?? row.grand_total ?? payload.total_amount ?? row.total_amount ?? payload.total ?? row.total ?? payload.amount ?? row.amount;
      } else if ((col === 'paid' || col === 'paid_amount') && (payload.paid_amount ?? row.paid_amount ?? payload.paid ?? row.paid) !== undefined) {
        resolvedValue = payload.paid_amount ?? row.paid_amount ?? payload.paid ?? row.paid;
      } else if ((col === 'due' || col === 'due_amount') && (payload.due_amount ?? row.due_amount ?? payload.due ?? row.due) !== undefined) {
        resolvedValue = payload.due_amount ?? row.due_amount ?? payload.due ?? row.due;
      } else if ((col === 'price' || col === 'sell_price' || col === 'selling_price') && (payload.selling_price ?? row.selling_price ?? payload.price ?? row.price ?? payload.sell_price ?? row.sell_price) !== undefined) {
        resolvedValue = payload.selling_price ?? row.selling_price ?? payload.price ?? row.price ?? payload.sell_price ?? row.sell_price ?? 0;
      } else if ((col === 'cost' || col === 'buy_price' || col === 'purchase_price') && (payload.purchase_price ?? row.purchase_price ?? payload.cost ?? row.cost ?? payload.buy_price ?? row.buy_price) !== undefined) {
        resolvedValue = payload.purchase_price ?? row.purchase_price ?? payload.cost ?? row.cost ?? payload.buy_price ?? row.buy_price ?? 0;
      } else if (STOCK_QTY_KEYS.includes(col) && intendedQty !== null) {
        resolvedValue = intendedQty;
      } else if (col === 'invoice_number' || col === 'invoice_no' || col === 'memo_no' || col === 'bill_no') {
        resolvedValue =
          payload.invoice_no ??
          row.invoice_no ??
          row.invoiceNo ??
          payload.invoice_number ??
          row.invoice_number ??
          payload.memo_no ??
          row.memo_no ??
          payload.bill_no ??
          row.bill_no ??
          `HN-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${String(row.id || '').slice(0, 5).toUpperCase() || Math.random().toString(16).slice(2, 7).toUpperCase()}`;
      } else if (col === 'payment_type') {
        resolvedValue = payload.payment_method ?? row.payment_method ?? 'CASH';
      } else if (col === 'payment_method') {
        resolvedValue = payload.payment_type ?? row.payment_type ?? 'cash';
      } else if (col === 'category') {
        resolvedValue = 'other';
      }

      if (resolvedValue !== undefined && resolvedValue !== null && payload[col] !== resolvedValue) {
        payload[col] = resolvedValue;
        // Also ensure we cache this discovered valid column so it won't be dropped on later calls
        let tblCols = discoveredColumnsCache.get(tableName);
        if (tblCols && tblCols.size > 0) tblCols.add(col);
        continue;
      }
    }

    // Auto-recover from CHECK constraint violations (e.g. expenses_payment_method_check, expenses_category_check)
    const checkMatch = error.message.match(/violates check constraint "([^"]+)"/i);
    if (checkMatch && checkMatch[1]) {
      const constraintName = checkMatch[1].toLowerCase();
      const tblLower = tableName.toLowerCase();
      let targetCol = '';

      if (constraintName.includes('payment_method')) targetCol = 'payment_method';
      else if (constraintName.includes('payment_type')) targetCol = 'payment_type';
      else if (constraintName.includes('payment_status')) targetCol = 'payment_status';
      else if (constraintName.includes('category')) targetCol = 'category';
      else if (constraintName.includes('code_type')) targetCol = 'code_type';
      else {
        const stripped = constraintName
          .replace(new RegExp(`^${tblLower}_`), '')
          .replace(/_check$/, '');
        if (stripped && stripped in payload) {
          targetCol = stripped;
        }
      }

      if (targetCol && targetCol in payload) {
        let tried = triedConstraintValues.get(targetCol);
        if (!tried) {
          tried = new Set<string>();
          triedConstraintValues.set(targetCol, tried);
        }
        tried.add(payload[targetCol] === null ? '__NULL__' : String(payload[targetCol]));

        const candidates = buildCheckConstraintCandidates(
          tableName,
          targetCol,
          row[targetCol] ?? payload[targetCol]
        );
        const nextCandidate = candidates.find(
          (c) => !tried!.has(c === null ? '__NULL__' : c)
        );
        if (nextCandidate !== undefined) {
          payload[targetCol] = nextCandidate;
          if (targetCol === 'payment_method') adaptedPaymentMethod = true;
          continue;
        }
      }
    }

    // Auto-recover from invalid UUID syntax (Postgres 22P02)
    if (error.message.toLowerCase().includes('invalid input syntax for type uuid')) {
      const badValMatch = error.message.match(/uuid:\s*"([^"]+)"/i);
      const badVal = badValMatch?.[1];
      let fixed = false;
      Object.keys(payload).forEach((k) => {
        const val = payload[k];
        if (typeof val === 'string' && ((badVal && val === badVal) || ((k === 'id' || k.endsWith('_id')) && !isUuid(val)))) {
          if (k === 'id') {
            payload[k] = generateUuid();
          } else {
            payload[k] = null;
          }
          fixed = true;
        }
      });
      if (fixed) continue;
    }

    if (isTransientNetworkError(error.message)) {
      if (networkRetries < maxNetworkRetries) {
        const delayMs = 350 * Math.pow(2, networkRetries);
        networkRetries += 1;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      return { error: { message: formatSyncErrorMessage(error.message) } };
    }

    return { error: { message: error.message } };
  }
  return { error: { message: `Could not sync row to ${tableName}` } };
}

export async function fastUpdateStockQty(
  client: SupabaseClient,
  tableName: string,
  id: string,
  nextQty: number,
  ownerUserId?: string,
  colorMeta?: {
    colorStocks?: Record<string, number>;
    colorImeis?: Record<string, string[]>;
    colors?: string[];
    ram?: string;
    rom?: string;
  }
): Promise<{ error: { message: string } | null }> {
  if (!isUuid(id)) {
    return { error: { message: 'Non-UUID local item id; falling back to upsert' } };
  }

  // Route live salesman stock updates through server-verified SECURITY DEFINER RPC when no Auth JWT exists
  if (await isSalesmanRpcWriteMode(client)) {
    const normTbl = tableName.trim().toLowerCase();
    if (normTbl === 'products' && activeSalesmanSessionToken) {
      const stockPatch: Record<string, any> = {
        id,
        stock_qty: Math.max(0, roundStockQty(nextQty)),
        updated_at: new Date().toISOString(),
      };
      if (colorMeta?.colorStocks) stockPatch.color_stocks = colorMeta.colorStocks;
      if (colorMeta?.colorImeis) stockPatch.color_imeis = colorMeta.colorImeis;
      if (colorMeta?.colors) stockPatch.colors = colorMeta.colors;
      if (colorMeta?.ram) stockPatch.ram = colorMeta.ram;
      if (colorMeta?.rom) stockPatch.rom = colorMeta.rom;
      const rpcRes = await client.rpc('hisabnexa_salesman_mutate', {
        p_token: activeSalesmanSessionToken,
        p_table: 'products',
        p_op: 'update_stock',
        p_row: stockPatch,
      });
      if (rpcRes.error) return { error: { message: rpcRes.error.message } };
      const resObj = rpcRes.data as any;
      if (resObj && resObj.ok === false) {
        return { error: { message: String(resObj.error || 'Stock update rejected') } };
      }
      return { error: null };
    }
  }

  await ensureSchemaForClient(client);

  const nowIso = new Date().toISOString();
  const cleanQty = Math.max(0, roundStockQty(nextQty));
  const cols = discoveredColumnsCache.get(tableName);
  const colTypes = discoveredColumnTypesCache.get(tableName);

  const payload: Record<string, any> = {
    updated_at: nowIso,
  };

  if (cols && cols.size > 0) {
    const hasDecimalCol = STOCK_QTY_KEYS.some(
      (k) => cols.has(k) && colTypes?.get(k)?.type && colTypes.get(k)?.type !== 'integer'
    );
    let anyQtyCol = false;
    for (const k of STOCK_QTY_KEYS) {
      if (!cols.has(k)) continue;
      const t = colTypes?.get(k)?.type;
      if (t === 'boolean') {
        payload[k] = cleanQty > 0;
      } else if (t === 'integer' && !Number.isInteger(cleanQty) && hasDecimalCol) {
        payload[k] = Math.round(cleanQty);
        anyQtyCol = true;
      } else {
        payload[k] = cleanQty;
        anyQtyCol = true;
      }
    }
    if (cols.has('is_available') && colTypes?.get('is_available')?.type === 'boolean') {
      payload.is_available = cleanQty > 0;
    }
    if (!anyQtyCol) payload.stock_qty = cleanQty;
    if (colorMeta) {
      applyColorStockColumnsToPayload(
        payload,
        {
          colorStocks: colorMeta.colorStocks,
          colorImeis: colorMeta.colorImeis,
          colors: colorMeta.colors,
          ram: colorMeta.ram,
          rom: colorMeta.rom,
          stockQty: cleanQty,
        },
        cols,
        colTypes
      );
    }
  } else {
    payload.stock_qty = cleanQty;
    if (colorMeta) {
      const eff = resolveEffectiveColorStocks(colorMeta.colorStocks, colorMeta.colors, cleanQty);
      if (eff && Object.keys(eff).length > 0) payload.color_stocks = eff;
    }
  }

  filterPayloadToDiscoveredColumns(tableName, payload);

  const triedQtyCols = new Set<string>(
    Object.keys(payload).filter((k) => STOCK_QTY_KEYS.includes(k))
  );

  let networkRetries = 0;
  const maxNetworkRetries = 3;

  for (let attempt = 0; attempt < 15; attempt++) {
    sanitizeRowPayload(payload);
    let res: { error: { message: string } | null };
    try {
      let query = client.from(tableName).update(payload).eq('id', id);
      if (ownerUserId && isUuid(ownerUserId) && (!cols || cols.has('user_id'))) {
        query = query.eq('user_id', ownerUserId);
      }
      res = await query;
    } catch (thrown: any) {
      res = { error: { message: thrown?.message || String(thrown || 'TypeError: Failed to fetch') } };
    }
    if (!res.error) {
      // Cache whichever quantity column succeeded
      const activeQtyCol = Object.keys(payload).find((k) => STOCK_QTY_KEYS.includes(k));
      if (activeQtyCol) {
        const known = discoveredColumnsCache.get(tableName);
        if (known) known.add(activeQtyCol);
      }
      return { error: null };
    }

    if (
      res.error.message.toLowerCase().includes('invalid input syntax for type integer') &&
      !Number.isInteger(cleanQty)
    ) {
      return {
        error: {
          message:
            'দশমিক পরিমাণ সেভ করতে Supabase SQL Editor-এ একবার আপগ্রেড SQL রান করুন (stock_qty integer -> numeric)।',
        },
      };
    }

    const colMatch =
      res.error.message.match(/Could not find the '([^']+)' column/i) ||
      res.error.message.match(/column "([^"]+)" of relation/i);
    if (colMatch && colMatch[1] && colMatch[1] in payload) {
      const missingCol = colMatch[1];
      let set = missingColumnsCache.get(tableName);
      if (!set) {
        set = new Set<string>();
        missingColumnsCache.set(tableName, set);
      }
      set.add(missingCol);
      delete payload[missingCol];

      if (STOCK_QTY_KEYS.includes(missingCol)) {
        const stillHasQty = Object.keys(payload).some((k) => STOCK_QTY_KEYS.includes(k));
        if (!stillHasQty) {
          const nextQtyCol = STOCK_QTY_KEYS.find(
            (k) => k !== 'in_stock' && !triedQtyCols.has(k) && !set!.has(k)
          );
          if (nextQtyCol) {
            triedQtyCols.add(nextQtyCol);
            payload[nextQtyCol] = cleanQty;
          } else {
            return { error: { message: 'No compatible stock quantity column found on products table.' } };
          }
        }
      }
      continue;
    }

    if (isTransientNetworkError(res.error.message)) {
      if (networkRetries < maxNetworkRetries) {
        const delayMs = 350 * Math.pow(2, networkRetries);
        networkRetries += 1;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      return { error: { message: formatSyncErrorMessage(res.error.message) } };
    }

    return { error: { message: res.error.message } };
  }

  return { error: { message: `Could not update stock in ${tableName}` } };
}

export async function syncProductColorVariantsToSupabase(
  client: SupabaseClient,
  product: Product,
  userId?: string,
  businessId?: string,
  productsTableName = 'products'
): Promise<{ synced: boolean; table?: string }> {
  if (!isUuid(product.id)) return { synced: false };

  await ensureSchemaForClient(client);

  // Only touch companion variant tables actually discovered in this project's authenticated schema
  // so accounts without those tables experience zero extra network requests.
  if (!schemaHasAuthenticatedSnapshot || discoveredTablesListCache.size === 0) {
    return { synced: false };
  }

  const effectiveColorStocks = resolveEffectiveColorStocks(
    product.colorStocks,
    product.colors,
    product.stockQty
  );
  if (!effectiveColorStocks || Object.keys(effectiveColorStocks).length === 0) {
    return { synced: false };
  }

  const candidateTables = VARIANT_COMPANION_TABLES.filter(
    (tbl) =>
      tbl.toLowerCase() !== productsTableName.toLowerCase() &&
      !missingTablesCache.has(tbl) &&
      discoveredTablesListCache.has(tbl)
  );
  if (candidateTables.length === 0) return { synced: false };

  const COLOR_COL_CANDIDATES = [
    'color',
    'colour',
    'color_name',
    'colorName',
    'colour_name',
    'variant_name',
    'variantName',
    'name',
  ];
  const FK_CANDIDATES = ['product_id', 'productId', 'item_id'];

  const effectiveUid = isUuid(userId) ? userId : resolvedTenantIdsCache.user_id || userId;
  const effectiveBiz = isUuid(businessId)
    ? businessId
    : resolvedBusinessIdCache || resolvedTenantIdsCache.business_id;
  const nowIso = new Date().toISOString();

  for (const tbl of candidateTables) {
    const cols = discoveredColumnsCache.get(tbl);
    const colTypes = discoveredColumnTypesCache.get(tbl);
    if (!cols || cols.size === 0) continue;

    const fkCol = FK_CANDIDATES.find((c) => cols.has(c));
    const colorCol = COLOR_COL_CANDIDATES.find((c) => cols.has(c));
    const qtyCols = STOCK_QTY_KEYS.filter((c) => cols.has(c) && colTypes?.get(c)?.type !== 'boolean');
    if (!fkCol || !colorCol || qtyCols.length === 0) continue;

    try {
      let existingQuery = client.from(tbl).select('*').eq(fkCol, product.id);
      if (isUuid(effectiveUid) && cols.has('user_id')) {
        existingQuery = existingQuery.eq('user_id', effectiveUid);
      } else if (isUuid(effectiveBiz) && cols.has('business_id')) {
        existingQuery = existingQuery.eq('business_id', effectiveBiz);
      } else if (isUuid(resolvedTenantIdsCache.shop_id || effectiveBiz) && cols.has('shop_id')) {
        existingQuery = existingQuery.eq('shop_id', resolvedTenantIdsCache.shop_id || effectiveBiz);
      }
      const existingRes = await existingQuery;
      if (existingRes.error) {
        if (isMissingTableError(existingRes.error)) rememberMissingTable(tbl);
        continue;
      }
      const existingRows = (existingRes.data || []) as Record<string, any>[];

      // Never overwrite individual IMEI-serialized rows with aggregate color quantities
      const hasIndividualImeiRows = existingRows.some((r) =>
        Boolean(
          String(r.imei ?? r.imei_or_serial ?? r.imei_number ?? r.serial ?? r.serial_number ?? '').trim()
        )
      );
      if (hasIndividualImeiRows) {
        continue;
      }

      const existingByColor = new Map<string, Record<string, any>>();
      for (const r of existingRows) {
        const key = String(
          r[colorCol] ?? r.color ?? r.colour ?? r.color_name ?? r.variant_name ?? r.name ?? ''
        )
          .trim()
          .toLowerCase();
        if (key && !existingByColor.has(key)) {
          existingByColor.set(key, r);
        }
      }

      const targetLowerKeys = new Set<string>();
      const ops: Promise<any>[] = [];

      const fillQtyCols = (target: Record<string, any>, qtyVal: number) => {
        const cleanQ = Math.max(0, roundStockQty(qtyVal));
        const hasDec = qtyCols.some((c) => {
          const t = colTypes?.get(c)?.type;
          return t && t !== 'integer';
        });
        for (const qk of qtyCols) {
          const t = colTypes?.get(qk)?.type;
          target[qk] = t === 'integer' && !Number.isInteger(cleanQ) && hasDec ? Math.round(cleanQ) : cleanQ;
        }
        if (cols.has('is_available') && colTypes?.get('is_available')?.type === 'boolean') {
          target.is_available = cleanQ > 0;
        }
        if (cols.has('in_stock') && colTypes?.get('in_stock')?.type === 'boolean') {
          target.in_stock = cleanQ > 0;
        }
      };

      for (const [colorName, qtyVal] of Object.entries(effectiveColorStocks)) {
        const cleanColor = colorName.trim();
        if (!cleanColor) continue;
        const low = cleanColor.toLowerCase();
        targetLowerKeys.add(low);
        const existingRow = existingByColor.get(low);

        if (existingRow && existingRow.id !== undefined) {
          const patch: Record<string, any> = {};
          fillQtyCols(patch, qtyVal);
          if (cols.has('updated_at')) patch.updated_at = nowIso;
          if (cols.has('is_active') && colTypes?.get('is_active')?.type === 'boolean') patch.is_active = true;
          if (cols.has('is_deleted') && colTypes?.get('is_deleted')?.type === 'boolean') patch.is_deleted = false;
          if (cols.has('ram') && product.ram) patch.ram = product.ram;
          if (cols.has('rom') && product.rom) patch.rom = product.rom;
          ops.push(
            (async () => {
              let uq = client.from(tbl).update(patch).eq('id', existingRow.id);
              if (isUuid(effectiveUid) && cols.has('user_id') && existingRow.user_id) {
                uq = uq.eq('user_id', effectiveUid);
              } else if (isUuid(effectiveBiz) && cols.has('business_id') && existingRow.business_id) {
                uq = uq.eq('business_id', effectiveBiz);
              }
              return uq;
            })()
          );
        } else {
          const insertRow: Record<string, any> = {
            [fkCol]: product.id,
            [colorCol]: cleanColor,
          };
          const idMeta = colTypes?.get('id');
          if (cols.has('id') && idMeta?.type === 'string' && (!idMeta.format || idMeta.format.includes('uuid'))) {
            insertRow.id = generateUuid();
          }
          if (cols.has('color') && colorCol !== 'color') insertRow.color = cleanColor;
          if (cols.has('color_name') && colorCol !== 'color_name') insertRow.color_name = cleanColor;
          if (cols.has('variant_name') && colorCol !== 'variant_name') insertRow.variant_name = cleanColor;
          fillQtyCols(insertRow, qtyVal);
          if (cols.has('ram') && product.ram) insertRow.ram = product.ram;
          if (cols.has('rom') && product.rom) insertRow.rom = product.rom;
          if (cols.has('sku') && product.sku) insertRow.sku = product.sku;
          if (cols.has('purchase_price')) insertRow.purchase_price = roundMoney(product.purchasePrice);
          if (cols.has('selling_price')) insertRow.selling_price = roundMoney(product.sellingPrice);
          if (cols.has('is_active') && colTypes?.get('is_active')?.type === 'boolean') insertRow.is_active = true;
          if (cols.has('is_deleted') && colTypes?.get('is_deleted')?.type === 'boolean') insertRow.is_deleted = false;
          if (cols.has('created_at')) insertRow.created_at = nowIso;
          if (cols.has('updated_at')) insertRow.updated_at = nowIso;
          if (cols.has('user_id') && isUuid(effectiveUid)) insertRow.user_id = effectiveUid;
          if (cols.has('owner_id') && (resolvedTenantIdsCache.owner_id || isUuid(effectiveUid))) {
            insertRow.owner_id = resolvedTenantIdsCache.owner_id || effectiveUid;
          }
          if (cols.has('created_by') && isUuid(effectiveUid)) insertRow.created_by = effectiveUid;
          if (cols.has('business_id') && effectiveBiz) insertRow.business_id = effectiveBiz;
          if (cols.has('shop_id') && (resolvedTenantIdsCache.shop_id || effectiveBiz)) {
            insertRow.shop_id = resolvedTenantIdsCache.shop_id || effectiveBiz;
          }
          if (cols.has('store_id') && (resolvedTenantIdsCache.store_id || effectiveBiz)) {
            insertRow.store_id = resolvedTenantIdsCache.store_id || effectiveBiz;
          }
          ops.push(Promise.resolve(client.from(tbl).upsert(insertRow)));
        }
      }

      // Zero out removed non-IMEI color rows so mobile app never shows stale deleted colors
      for (const [low, existingRow] of existingByColor.entries()) {
        if (targetLowerKeys.has(low) || existingRow.id === undefined) continue;
        const zeroPatch: Record<string, any> = {};
        fillQtyCols(zeroPatch, 0);
        if (cols.has('updated_at')) zeroPatch.updated_at = nowIso;
        ops.push(
          (async () => {
            let zq = client.from(tbl).update(zeroPatch).eq('id', existingRow.id);
            if (isUuid(effectiveUid) && cols.has('user_id') && existingRow.user_id) {
              zq = zq.eq('user_id', effectiveUid);
            } else if (isUuid(effectiveBiz) && cols.has('business_id') && existingRow.business_id) {
              zq = zq.eq('business_id', effectiveBiz);
            }
            return zq;
          })()
        );
      }

      await Promise.all(ops);
      return { synced: true, table: tbl };
    } catch {
      continue;
    }
  }

  return { synced: false };
}

export async function smartDeleteProduct(
  client: SupabaseClient,
  tableName: string,
  id: string,
  ownerUserId?: string
): Promise<{ error: { message: string } | null; mode?: 'deleted' | 'archived' }> {
  if (!isUuid(id)) {
    return { error: null, mode: 'deleted' };
  }

  await ensureSchemaForClient(client);
  const colsForScope = discoveredColumnsCache.get(tableName);
  const shouldScopeUid = Boolean(
    ownerUserId && isUuid(ownerUserId) && (!colsForScope || colsForScope.has('user_id'))
  );

  // 1. Try direct delete first (scoped by user_id when available + RLS) with transient network retry
  let firstDel: { error: { message: string; code?: string } | null } = { error: null };
  for (let retry = 0; retry < 3; retry++) {
    try {
      let delQuery = client.from(tableName).delete().eq('id', id);
      if (shouldScopeUid && ownerUserId) {
        delQuery = delQuery.eq('user_id', ownerUserId);
      }
      firstDel = await delQuery;
    } catch (thrown: any) {
      firstDel = { error: { message: thrown?.message || String(thrown || 'TypeError: Failed to fetch') } };
    }
    if (!firstDel.error || !isTransientNetworkError(firstDel.error.message)) break;
    if (retry < 2) {
      await new Promise((resolve) => setTimeout(resolve, 350 * Math.pow(2, retry)));
    }
  }
  if (!firstDel.error) {
    return { error: null, mode: 'deleted' };
  }

  const errMsg = firstDel.error.message || '';
  if (isTransientNetworkError(errMsg)) {
    return { error: { message: formatSyncErrorMessage(errMsg) } };
  }
  const isFkError =
    errMsg.toLowerCase().includes('violates foreign key constraint') ||
    (firstDel.error as any).code === '23503';

  if (!isFkError) {
    return { error: { message: errMsg } };
  }

  // 2. If soft-delete / active flags exist on products table, archive cleanly to preserve past invoices
  const cols = discoveredColumnsCache.get(tableName);
  const colTypes = discoveredColumnTypesCache.get(tableName);
  const hasSoftDeleteCols = Boolean(
    cols &&
      ['is_deleted', 'deleted', 'deleted_at', 'is_active', 'active'].some((c) => cols.has(c))
  );

  if (hasSoftDeleteCols && cols) {
    const archivePayload: Record<string, any> = {};
    if (cols.has('is_deleted')) archivePayload.is_deleted = true;
    if (cols.has('deleted')) archivePayload.deleted = true;
    if (cols.has('deleted_at')) archivePayload.deleted_at = new Date().toISOString();
    if (cols.has('is_active')) archivePayload.is_active = false;
    if (cols.has('active')) archivePayload.active = false;
    if (cols.has('is_available')) archivePayload.is_available = false;
    if (cols.has('updated_at')) archivePayload.updated_at = new Date().toISOString();
    for (const k of STOCK_QTY_KEYS) {
      if (cols.has(k) && colTypes?.get(k)?.type !== 'boolean') {
        archivePayload[k] = 0;
      }
    }
    const archRes = await client.from(tableName).update(archivePayload).eq('id', id);
    if (!archRes.error) {
      return { error: null, mode: 'archived' };
    }
  }

  // 3. Otherwise unlink referencing child items (keep historical invoice line items intact) & remove stock rows, then retry delete
  const fkTableMatch = errMsg.match(/on table "([^"]+)"/i);
  const fkTable = fkTableMatch?.[1];

  const stockChildTables = ['stocks', 'product_stocks', 'inventory', 'product_variants', 'stock_items'].filter(
    (t) => t !== tableName && (discoveredTablesListCache.size === 0 || discoveredTablesListCache.has(t))
  );
  await Promise.all(
    stockChildTables.map(async (t) => {
      try {
        await client.from(t).delete().eq('product_id', id);
      } catch {
        // ignore optional table error
      }
    })
  );

  const invoiceItemTables = Array.from(
    new Set([fkTable, 'sale_items', 'invoice_items', 'purchase_items', 'order_items'].filter(Boolean))
  ) as string[];

  for (const childTbl of invoiceItemTables) {
    if (discoveredTablesListCache.size > 0 && !discoveredTablesListCache.has(childTbl)) continue;
    await client.from(childTbl).update({ product_id: null }).eq('product_id', id);
  }

  const retryDel = await client.from(tableName).delete().eq('id', id);
  if (!retryDel.error) {
    return { error: null, mode: 'deleted' };
  }

  // 4. Final fallback: if status column supports archived/deleted state, mark archived
  if (cols?.has('status')) {
    for (const statusVal of ['deleted', 'archived', 'inactive']) {
      const stRes = await client.from(tableName).update({ status: statusVal }).eq('id', id);
      if (!stRes.error) {
        return { error: null, mode: 'archived' };
      }
    }
  }

  return {
    error: {
      message:
        'এই পণ্যটি আগের বিক্রয় ইনভয়েস (sale_items)-এ যুক্ত আছে, তাই সরাসরি মুছে ফেলা যাচ্ছে না। Supabase-এ sale_items ফরেন কি আপডেট SQL রান করুন অথবা পণ্যটির স্টক ০ করে দিন।',
    },
  };
}

function extractMissingColumnFromError(errMsg: string): string | null {
  const m1 = errMsg.match(/column\s+(?:[a-z0-9_]+\.)?([a-z0-9_]+)\s+does not exist/i);
  if (m1?.[1]) return m1[1];
  const m2 = errMsg.match(/could not find the ['"]([a-z0-9_]+)['"] column/i);
  if (m2?.[1]) return m2[1];
  return null;
}

function rememberMissingColumn(tableName: string, col: string) {
  let set = missingColumnsCache.get(tableName);
  if (!set) {
    set = new Set<string>();
    missingColumnsCache.set(tableName, set);
  }
  set.add(col);
}

async function safeQueryScopedRows(
  client: SupabaseClient,
  tableName: string,
  filters: Array<{ col: string; val: string }>,
  limit = 5
): Promise<any[]> {
  if (!tableName || missingTablesCache.has(tableName.trim().toLowerCase())) {
    return [];
  }
  const cols = discoveredColumnsCache.get(tableName);
  const missingSet = missingColumnsCache.get(tableName);
  let activeFilters = filters.filter(
    (f) => f.val && !missingSet?.has(f.col) && (!cols || cols.size === 0 || cols.has(f.col))
  );
  if (activeFilters.length === 0) return [];

  // Deduplicate exact col=val pairs
  const seenKey = new Set<string>();
  activeFilters = activeFilters.filter((f) => {
    const k = `${f.col}=${f.val}`;
    if (seenKey.has(k)) return false;
    seenKey.add(k);
    return true;
  });

  // Try combined .or(...) first, stripping any missing column reported by PostgREST
  let remaining = [...activeFilters];
  let hadTypeMismatch = false;
  while (remaining.length > 0) {
    let q = client.from(tableName).select('*');
    if (remaining.length === 1) {
      q = q.eq(remaining[0].col, remaining[0].val);
    } else {
      q = q.or(remaining.map((f) => `${f.col}.eq.${f.val}`).join(','));
    }
    const res = await q.limit(limit);
    if (!res.error) return res.data || [];

    if (isMissingTableError(res.error)) {
      rememberMissingTable(tableName);
      return [];
    }

    const missingCol = extractMissingColumnFromError(res.error.message || '');
    if (missingCol) {
      rememberMissingColumn(tableName, missingCol);
      remaining = remaining.filter((f) => f.col.toLowerCase() !== missingCol.toLowerCase());
      continue;
    }

    const errLow = (res.error.message || '').toLowerCase();
    if (
      remaining.length > 1 &&
      (errLow.includes('invalid input syntax') ||
        errLow.includes('operator does not exist') ||
        errLow.includes('uuid'))
    ) {
      hadTypeMismatch = true;
      break;
    }
    break;
  }

  // Fallback: if a combined .or(...) failed (e.g. `id` is bigint while `user_id`/`owner_id` is uuid),
  // probe each remaining column individually in parallel so one mismatched column never hides the row.
  if (hadTypeMismatch && remaining.length > 1) {
    const singleResults = await Promise.all(
      remaining.map(async (f) => {
        const res = await client.from(tableName).select('*').eq(f.col, f.val).limit(limit);
        if (res.error) {
          if (isMissingTableError(res.error)) rememberMissingTable(tableName);
          const mc = extractMissingColumnFromError(res.error.message || '');
          if (mc) rememberMissingColumn(tableName, mc);
          return [] as any[];
        }
        return res.data || [];
      })
    );
    const merged: any[] = [];
    const seenIds = new Set<string>();
    for (const list of singleResults) {
      for (const row of list) {
        const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
        if (rid && seenIds.has(rid)) continue;
        if (rid) seenIds.add(rid);
        merged.push(row);
      }
    }
    return merged.slice(0, limit);
  }

  return [];
}

async function safeSelectAll(
  client: SupabaseClient,
  tableName: string,
  ownerUserId?: string | null,
  businessId?: string | null,
  allowUnscopedForLogin = false,
  timeoutMs = 15000,
  firstPageSize = 1000,
  skipAltProbe = false
) {
  const cols = discoveredColumnsCache.get(tableName);
  const missingSet = missingColumnsCache.get(tableName);
  const canUseCol = (col: string) => {
    if (missingSet?.has(col)) return false;
    if (cols && cols.size > 0) return cols.has(col);
    return true;
  };

  // Fail closed: never run an unscoped SELECT * on tenant data tables unless explicitly needed for login lookup
  if (!allowUnscopedForLogin && (!ownerUserId || !isUuid(ownerUserId))) {
    return { data: [] as any[], error: null };
  }

  // Skip immediately if we already learned this table does not exist in Supabase
  if (missingTablesCache.has(tableName.trim().toLowerCase())) {
    return { data: [] as any[], error: { message: 'table missing (cached)', code: 'PGRST205' } };
  }

  const tenantCandidates: Array<{ col: string; val: string }> = [];
  if (ownerUserId && isUuid(ownerUserId)) {
    const uid = ownerUserId.trim();
    if (canUseCol('user_id')) tenantCandidates.push({ col: 'user_id', val: uid });
    if (canUseCol('owner_id') && (cols?.has('owner_id') || tableName === 'businesses' || tableName === 'shops' || tableName === 'shop_settings')) {
      tenantCandidates.push({ col: 'owner_id', val: uid });
    }
    if (canUseCol('created_by') && cols?.has('created_by')) {
      tenantCandidates.push({ col: 'created_by', val: uid });
    }
    if (canUseCol('uid') && cols?.has('uid')) {
      tenantCandidates.push({ col: 'uid', val: uid });
    }
    if (canUseCol('merchant_id') && cols?.has('merchant_id')) {
      tenantCandidates.push({ col: 'merchant_id', val: uid });
    }
    if (canUseCol('auth_id') && cols?.has('auth_id')) {
      tenantCandidates.push({ col: 'auth_id', val: uid });
    }
    if (canUseCol('auth_user_id') && cols?.has('auth_user_id')) {
      tenantCandidates.push({ col: 'auth_user_id', val: uid });
    }
    if (canUseCol('business_id') && businessId && isUuid(businessId)) {
      tenantCandidates.push({ col: 'business_id', val: businessId.trim() });
    }
    if (canUseCol('shop_id')) {
      if (resolvedTenantIdsCache.shop_id && isUuid(resolvedTenantIdsCache.shop_id)) {
        tenantCandidates.push({ col: 'shop_id', val: resolvedTenantIdsCache.shop_id });
      } else if (businessId && isUuid(businessId)) {
        tenantCandidates.push({ col: 'shop_id', val: businessId.trim() });
      }
    }
    if (canUseCol('store_id') && resolvedTenantIdsCache.store_id && isUuid(resolvedTenantIdsCache.store_id)) {
      tenantCandidates.push({ col: 'store_id', val: resolvedTenantIdsCache.store_id });
    }
  }

  // Deduplicate filter clauses
  const seen = new Set<string>();
  const allTenantFilters = tenantCandidates.filter((f) => {
    const key = `${f.col}=${f.val}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (!allowUnscopedForLogin && allTenantFilters.length === 0) {
    return { data: [] as any[], error: null };
  }

  // Prefer single-column indexed `user_id` (or primary owner column) FIRST instead of multi-column `.or(...)`,
  // because Postgres OR across unindexed columns defeats B-tree indexes and causes statement timeouts.
  const primaryFilter =
    allTenantFilters.find((f) => f.col === 'user_id') ||
    allTenantFilters.find((f) => f.col === 'owner_id') ||
    allTenantFilters[0];
  let activeFilters: Array<{ col: string; val: string }> =
    !allowUnscopedForLogin && allTenantFilters.length > 1 && primaryFilter
      ? [primaryFilter]
      : allTenantFilters;
  const deferredTenantFilters: Array<{ col: string; val: string }> =
    !allowUnscopedForLogin && allTenantFilters.length > 1 && primaryFilter
      ? allTenantFilters.filter((f) => f !== primaryFilter)
      : [];

  const runAttempt = async (
    filters: Array<{ col: string; val: string }>,
    withOrder: boolean,
    fromIdx = 0,
    toIdx = 999,
    reqTimeoutMs = timeoutMs
  ): Promise<{ data: any[] | null; error: any }> => {
    if (!allowUnscopedForLogin && filters.length === 0) {
      return { data: [] as any[], error: null };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), reqTimeoutMs);
    try {
      let q = client.from(tableName).select('*');
      if (filters.length === 1) {
        q = q.eq(filters[0].col, filters[0].val);
      } else if (filters.length > 1) {
        q = q.or(filters.map((f) => `${f.col}.eq.${f.val}`).join(','));
      }
      if (withOrder) {
        q = q.order('created_at', { ascending: false });
      }
      const res = await q.range(fromIdx, toIdx).abortSignal(controller.signal);
      if (res.error && controller.signal.aborted) {
        return { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } };
      }
      return res;
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (controller.signal.aborted || /abort|timeout/i.test(msg)) {
        return { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } };
      }
      return { data: [] as any[], error: { message: msg || 'TypeError: Failed to fetch' } };
    } finally {
      clearTimeout(timer);
    }
  };

  const fetchRemainingPages = async (
    filters: Array<{ col: string; val: string }>,
    withOrder: boolean,
    firstPage: any[],
    pageSize = firstPageSize
  ): Promise<any[]> => {
    if (firstPage.length < pageSize) return firstPage;
    const all = [...firstPage];
    const maxPages = Math.max(2, Math.ceil(5000 / pageSize));
    for (let page = 1; page < maxPages; page++) {
      const start = page * pageSize;
      const nextRes = await runAttempt(filters, withOrder, start, start + pageSize - 1, 10000);
      if (nextRes.error || !nextRes.data || nextRes.data.length === 0) break;
      all.push(...nextRes.data);
      if (nextRes.data.length < pageSize) break;
    }
    return all;
  };

    const mergeUniqueRows = (baseRows: any[], extraRows: any[]): any[] => {
      if (!extraRows || extraRows.length === 0) return baseRows;
      if (!baseRows || baseRows.length === 0) return extraRows;
      const merged: any[] = [];
      const seenIds = new Set<string>();
      for (const row of baseRows) {
        const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
        if (rid) {
          if (seenIds.has(rid)) continue;
          seenIds.add(rid);
        }
        merged.push(row);
      }
      for (const row of extraRows) {
        const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
        if (rid) {
          if (seenIds.has(rid)) continue;
          seenIds.add(rid);
        }
        merged.push(row);
      }
      return merged;
    };

    const buildFallbackTenantCandidates = (
      excludeKeys: Set<string>,
      knownCols?: Set<string>
    ) => {
      const out: Array<{ col: string; val: string }> = [];
      if (!ownerUserId || !isUuid(ownerUserId)) return out;
      const uid = ownerUserId.trim();
      const colSet = knownCols && knownCols.size > 0 ? knownCols : cols;
      const pushIf = (col: string, val?: string | null) => {
        if (!val || !isUuid(val)) return;
        const cleanVal = val.trim();
        const k = `${col}=${cleanVal}`;
        if (excludeKeys.has(k) || missingColumnsCache.get(tableName)?.has(col)) return;
        if (colSet && colSet.size > 0 && !colSet.has(col)) return;
        excludeKeys.add(k);
        out.push({ col, val: cleanVal });
      };
      // Prioritize verified tenant IDs (business_id, shop_id, store_id) and deferred candidates first
      if (businessId && isUuid(businessId)) pushIf('business_id', businessId);
      if (resolvedTenantIdsCache.shop_id && isUuid(resolvedTenantIdsCache.shop_id)) {
        pushIf('shop_id', resolvedTenantIdsCache.shop_id);
      } else if (businessId && isUuid(businessId)) {
        pushIf('shop_id', businessId);
      }
      if (resolvedTenantIdsCache.store_id && isUuid(resolvedTenantIdsCache.store_id)) {
        pushIf('store_id', resolvedTenantIdsCache.store_id);
      }
      for (const df of deferredTenantFilters) {
        pushIf(df.col, df.val);
      }
      [
        'owner_id',
        'created_by',
        'uid',
        'merchant_id',
        'auth_id',
        'auth_user_id',
        'profile_id',
        'account_id',
        'seller_id',
      ].forEach((c) => pushIf(c, uid));
      return out;
    };

    const probeAlternateStrictColumns = async (
      triedFilters: Array<{ col: string; val: string }>,
      knownCols?: Set<string>,
      maxProbes = 4
    ) => {
      const exclude = new Set(triedFilters.map((f) => `${f.col}=${f.val}`));
      const extras = buildFallbackTenantCandidates(exclude, knownCols).slice(0, maxProbes);
      if (extras.length === 0) return null;
      // Fast lightweight limit(1) probe per single indexed column (never uses slow OR scans)
      const matchedFilters = await withTimeoutFallback(
        Promise.all(
          extras.map(async (f) => {
            const probeRes = await runAttempt([f], false, 0, 0, 3500);
            if (probeRes.error) {
              if (isMissingTableError(probeRes.error)) rememberMissingTable(tableName);
              const mc = extractMissingColumnFromError(probeRes.error.message || '');
              if (mc) rememberMissingColumn(tableName, mc);
              return null;
            }
            return probeRes.data && probeRes.data.length > 0 ? f : null;
          })
        ),
        4000,
        [] as Array<{ col: string; val: string } | null>
      );
      const winners = matchedFilters.filter((x): x is { col: string; val: string } => Boolean(x));
      if (winners.length === 0) return null;
      const found = await Promise.all(
        winners.map((f) => runAttempt([f], false, 0, Math.max(1, firstPageSize) - 1, 10000))
      );
      let merged: any[] = [];
      for (let wi = 0; wi < found.length; wi++) {
        const batch = found[wi];
        if (batch.error || !batch.data) continue;
        const rows = await fetchRemainingPages([winners[wi]], false, batch.data, firstPageSize);
        merged = mergeUniqueRows(merged, rows);
      }
      return merged.length > 0 ? { data: merged, error: null } : null;
    };

    // Client-side code sorts all fetched tables; skipping server-side ORDER BY avoids slow unindexed
    // sorts on large tables (e.g. products with images) and extra failed round-trips when created_at is absent.
    let withOrder = false;
    let retriedNetwork = false;
    const firstEndIdx = Math.max(1, firstPageSize) - 1;
    for (let attempt = 0; attempt < 8; attempt++) {
      const res = await runAttempt(activeFilters, withOrder, 0, firstEndIdx, timeoutMs);
      if (!res.error) {
        const firstRows = res.data || [];
        let effectiveCols = cols;
        if (firstRows.length > 0 && firstRows[0] && typeof firstRows[0] === 'object') {
          const learned = new Set(Object.keys(firstRows[0]));
          const cached = discoveredColumnsCache.get(tableName);
          if (!cached || cached.size === 0) {
            discoveredColumnsCache.set(tableName, learned);
            effectiveCols = learned;
          } else {
            learned.forEach((k) => cached.add(k));
            effectiveCols = cached;
          }
        }
        const primaryRows =
          firstRows.length >= firstPageSize
            ? await fetchRemainingPages(activeFilters, withOrder, firstRows, firstPageSize)
            : firstRows;

        // Avoid flooding Supabase with 6 speculative probes per table!
        // - If primaryRows ALREADY loaded: only merge distinct `business_id`/`shop_id` when known to exist.
        // - If primaryRows is empty: probe at most 2-3 verified alternate columns (`business_id`, `owner_id`, `shop_id`).
        if (!allowUnscopedForLogin && !skipAltProbe) {
          const excludeKeys = new Set(activeFilters.map((f) => `${f.col}=${f.val}`));
          const knownCols = effectiveCols && effectiveCols.size > 0 ? effectiveCols : undefined;
          let probeCandidates: Array<{ col: string; val: string }> = [];
          if (primaryRows.length > 0) {
            const tenantOnly = buildFallbackTenantCandidates(excludeKeys, knownCols).filter(
              (f) =>
                (f.col === 'business_id' || f.col === 'shop_id' || f.col === 'store_id') &&
                f.val !== ownerUserId?.trim() &&
                Boolean(knownCols?.has(f.col))
            );
            probeCandidates = tenantOnly.slice(0, 2);
          } else {
            const allFb = buildFallbackTenantCandidates(excludeKeys, knownCols);
            probeCandidates = knownCols
              ? allFb.slice(0, 3)
              : allFb.filter((f) => f.col === 'business_id' || f.col === 'owner_id').slice(0, 2);
          }

          if (probeCandidates.length > 0) {
            const matched = await withTimeoutFallback(
              Promise.all(
                probeCandidates.map(async (f) => {
                  const probeRes = await runAttempt([f], false, 0, 0, 3000);
                  if (probeRes.error) {
                    if (isMissingTableError(probeRes.error)) rememberMissingTable(tableName);
                    const mc = extractMissingColumnFromError(probeRes.error.message || '');
                    if (mc) rememberMissingColumn(tableName, mc);
                    return null;
                  }
                  return probeRes.data && probeRes.data.length > 0 ? f : null;
                })
              ),
              3500,
              [] as Array<{ col: string; val: string } | null>
            );
            const winners = matched.filter((x): x is { col: string; val: string } => Boolean(x));
            if (winners.length > 0) {
              const found = await Promise.all(
                winners.map((f) => runAttempt([f], false, 0, Math.max(1, firstPageSize) - 1, timeoutMs))
              );
              let merged = primaryRows;
              for (let wi = 0; wi < found.length; wi++) {
                const batch = found[wi];
                if (batch.error || !batch.data) continue;
                const rows = await fetchRemainingPages([winners[wi]], false, batch.data, firstPageSize);
                merged = mergeUniqueRows(merged, rows);
              }
              return { data: merged, error: null };
            }
          }
        }
        return { data: primaryRows, error: null };
      }

      if (res.error.code === 'TIMEOUT') {
        return res;
      }

      if (isMissingTableError(res.error)) {
        rememberMissingTable(tableName);
        return res;
      }

      const msg = (res.error.message || '').toLowerCase();
      // Retry once on transient network/socket failure ("TypeError: Failed to fetch")
      if (!retriedNetwork && (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed'))) {
        retriedNetwork = true;
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      if (withOrder && (msg.includes('created_at') || res.error.code === '42703')) {
        withOrder = false;
        continue;
      }

      const missingCol = extractMissingColumnFromError(res.error.message || '');
      if (missingCol) {
        rememberMissingColumn(tableName, missingCol);
        const nextFilters = activeFilters.filter(
          (f) => f.col.toLowerCase() !== missingCol.toLowerCase()
        );
        if (nextFilters.length !== activeFilters.length) {
          activeFilters = nextFilters;
          if (!allowUnscopedForLogin && activeFilters.length === 0) {
            const fbFound = await probeAlternateStrictColumns([]);
            if (fbFound) return fbFound;
            return { data: [] as any[], error: null };
          }
          continue;
        }
        return res;
      }

      // If a combined .or(...) hit a column type mismatch, probe each filter individually
      if (
        !allowUnscopedForLogin &&
        activeFilters.length > 1 &&
        (msg.includes('invalid input syntax') || msg.includes('operator does not exist'))
      ) {
        const singleRes = await Promise.all(
          activeFilters.map(async (f) => {
            const r = await runAttempt([f], false);
            if (r.error) {
              const mc = extractMissingColumnFromError(r.error.message || '');
              if (mc) rememberMissingColumn(tableName, mc);
              return null;
            }
            return r.data && r.data.length > 0 ? r : null;
          })
        );
        const found = singleRes.filter((x): x is { data: any[]; error: null } => Boolean(x));
        if (found.length > 0) {
          const merged: any[] = [];
          const seenIds = new Set<string>();
          for (const batch of found) {
            for (const row of batch.data) {
              const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
              if (rid && seenIds.has(rid)) continue;
              if (rid) seenIds.add(rid);
              merged.push(row);
            }
          }
          return { data: merged, error: null };
        }
        const altFound = await probeAlternateStrictColumns(activeFilters);
        if (altFound) return altFound;
        return { data: [] as any[], error: null };
      }

      return res;
    }

    return await runAttempt(activeFilters, false);
  }

export function normalizePhoneVariants(rawPhone: string): string[] {
  const ascii = toAsciiDigits(rawPhone);
  const digits = ascii.replace(/\D/g, '');
  const variants = new Set<string>();
  const trimmed = ascii.trim();
  if (trimmed) variants.add(trimmed);
  if (digits) variants.add(digits);
  if (digits.startsWith('880') && digits.length === 13) {
    variants.add(`0${digits.slice(3)}`);
    variants.add(digits.slice(3));
    variants.add(`+${digits}`);
  } else if (digits.startsWith('01') && digits.length === 11) {
    variants.add(digits.slice(1));
    variants.add(`+88${digits}`);
    variants.add(`88${digits}`);
  } else if (digits.startsWith('1') && digits.length === 10) {
    variants.add(`0${digits}`);
    variants.add(`880${digits}`);
    variants.add(`+880${digits}`);
  }
  return Array.from(variants);
}

function getPhoneDigitForms(rawPhone: string): {
  local11: string;
  intl13: string;
  noZero10: string;
} {
  const digits = toAsciiDigits(rawPhone).replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length >= 13) {
    const noZero10 = digits.slice(3, 13);
    return { local11: `0${noZero10}`, intl13: `880${noZero10}`, noZero10 };
  }
  if (digits.startsWith('01') && digits.length >= 11) {
    const noZero10 = digits.slice(1, 11);
    return { local11: `0${noZero10}`, intl13: `880${noZero10}`, noZero10 };
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return { local11: `0${digits}`, intl13: `880${digits}`, noZero10: digits };
  }
  return { local11: digits, intl13: digits, noZero10: digits };
}

function phonesMatch(inputPhone: string, candidatePhone: unknown): boolean {
  if (candidatePhone === null || candidatePhone === undefined) return false;
  const candStr = toAsciiDigits(String(candidatePhone)).trim();
  if (!candStr) return false;

  const inputTrim = toAsciiDigits(inputPhone).trim();
  if (inputTrim && candStr === inputTrim) return true;

  const inDigits = inputTrim.replace(/\D/g, '');
  const candDigits = candStr.replace(/\D/g, '');
  if (!inDigits || !candDigits) return false;
  if (inDigits === candDigits) return true;

  // Bangladesh 10-digit subscriber number match (handles 01..., 8801..., +8801..., 1...)
  if (inDigits.length >= 10 && candDigits.length >= 10) {
    const inTail = inDigits.slice(-10);
    const candTail = candDigits.slice(-10);
    if (inTail.startsWith('1') && inTail === candTail) return true;
  }
  return false;
}

const PHONE_COLUMN_KEYS = [
  'phone',
  'mobile',
  'phone_number',
  'owner_phone',
  'shop_phone',
  'contact',
  'contact_no',
  'contact_number',
  'phone_no',
  'mobile_no',
  'mobile_number',
  'user_phone',
  'login_phone',
  'account_phone',
  'owner_mobile',
  'shop_mobile',
  'cell',
  'telephone',
  'whatsapp',
  'tel',
  'username',
];

const EMAIL_COLUMN_KEYS = [
  'email',
  'user_email',
  'auth_email',
  'login_email',
  'owner_email',
  'mail',
];

const PASSWORD_COLUMN_KEYS = [
  'password',
  'pass',
  'pass_word',
  'pwd',
  'pin',
  'pin_code',
  'passcode',
  'user_password',
  'login_password',
  'app_password',
  'password_hash',
  'password_digest',
  'hashed_password',
  'pass_hash',
  'pin_hash',
  'hash',
  'secret',
];

function extractRowPhones(row: Record<string, any>): string[] {
  const found: string[] = [];
  const sources = [row, row.raw_user_meta_data, row.user_metadata, row.metadata].filter(
    (s) => s && typeof s === 'object'
  );
  for (const src of sources) {
    for (const key of PHONE_COLUMN_KEYS) {
      const val = src[key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        found.push(String(val).trim());
      }
    }
  }
  return found;
}

function extractRowEmail(row: Record<string, any>): string | null {
  const sources = [row, row.raw_user_meta_data, row.user_metadata, row.metadata].filter(
    (s) => s && typeof s === 'object'
  );
  for (const src of sources) {
    for (const key of EMAIL_COLUMN_KEYS) {
      const val = src[key];
      if (typeof val === 'string' && val.includes('@')) {
        return val.trim();
      }
    }
  }
  return null;
}

async function sha256Hex(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // ignore if crypto.subtle unavailable
  }
  return '';
}

async function verifyPasswordAgainstRow(
  row: Record<string, any>,
  password: string
): Promise<{ hasPasswordField: boolean; matched: boolean }> {
  let hasPasswordField = false;
  const trimmedPass = password.trim();
  const hashedPass = await sha256Hex(password);
  const hashedTrimmed = trimmedPass !== password ? await sha256Hex(trimmedPass) : hashedPass;
  let b64 = '';
  try {
    b64 = btoa(password);
  } catch {
    b64 = '';
  }

  for (const key of PASSWORD_COLUMN_KEYS) {
    const val = row[key];
    if (val !== undefined && val !== null && String(val) !== '') {
      hasPasswordField = true;
      const stored = String(val);
      if (
        stored === password ||
        stored === trimmedPass ||
        (hashedPass && stored.toLowerCase() === hashedPass) ||
        (hashedTrimmed && stored.toLowerCase() === hashedTrimmed) ||
        (b64 && stored === b64)
      ) {
        return { hasPasswordField: true, matched: true };
      }
    }
  }
  return { hasPasswordField, matched: false };
}

export async function hydrateProfileAfterAuth(
  client: SupabaseClient,
  user: any,
  mapping: SupabaseTableMapping,
  fallbackPhone: string
): Promise<{
  session: ActiveSession;
  shopSettings?: Partial<ShopSettings>;
}> {
  const meta = user.user_metadata || {};
  let displayName = String(meta.owner_name || meta.name || meta.full_name || '').trim() || 'Owner';
  let shopName = extractRealShopNameFromRow(meta, 'shop_settings');
  let ownerPhone = String(user.phone || meta.phone || meta.owner_phone || fallbackPhone || '').trim();
  let shopPhone = extractShopPhoneFromRow(meta) || '';
  let address = extractShopAddressFromRow(meta);
  let logoUrl = extractShopLogoFromRow(meta, 'shop_settings');
  let businessId: string | undefined = isUuid(meta.business_id)
    ? String(meta.business_id).trim()
    : undefined;

  // Query only core shop/business/profile tables that are not cached missing (avoids 70+ dead login calls)
  const rawLookupTables = Array.from(
    new Set([
      mapping.shopSettings,
      'shop_settings',
      'businesses',
      'shops',
      'profiles',
      'users',
    ])
  ).filter((t) => Boolean(t) && canQueryTable(t));

  const profileRows = await Promise.all(
    rawLookupTables.map(async (tbl) => {
      try {
        const rows = await safeQueryScopedRows(
          client,
          tbl,
          [
            { col: 'user_id', val: user.id },
            { col: 'owner_id', val: user.id },
            { col: 'id', val: user.id },
          ],
          5
        );
        return { tbl, row: rows.length > 0 ? rows[0] : null };
      } catch {
        return { tbl, row: null };
      }
    })
  );

  for (const { tbl, row } of profileRows) {
    if (!row) continue;
    captureTenantIdsFromRow(row, tbl, user.id);

    const isShopTable = SHOP_ENTITY_TABLES.has(tbl.trim().toLowerCase());
    // Never confuse a shop/business row's `name` with the owner's personal ID name
    const rowOwnerName = isShopTable
      ? String(row.owner_name || row.full_name || '').trim()
      : String(row.owner_name || row.full_name || row.name || '').trim();
    if (rowOwnerName && (displayName === 'Owner' || !isShopTable)) {
      displayName = rowOwnerName;
    }

    const rowShopName = extractRealShopNameFromRow(row, tbl);
    if (rowShopName && (!shopName || isPlaceholderShopLabel(shopName))) {
      shopName = rowShopName;
    }

    const rowLogoUrl = extractShopLogoFromRow(row, tbl);
    if (rowLogoUrl && !logoUrl) {
      logoUrl = rowLogoUrl;
    }

    const rowAddress = extractShopAddressFromRow(row);
    if (rowAddress && !address) {
      address = rowAddress;
    }

    const rowShopPhone = extractShopPhoneFromRow(row);
    if (isShopTable) {
      if (rowShopPhone && !shopPhone) shopPhone = rowShopPhone;
    } else {
      const rowOwnerPhone = String(row.phone || row.mobile || row.owner_phone || '').trim();
      if (rowOwnerPhone && !ownerPhone) ownerPhone = rowOwnerPhone;
      if (rowShopPhone && !shopPhone) shopPhone = rowShopPhone;
    }

    const foundBiz = extractBusinessIdFromRow(row, tbl);
    if (foundBiz && !businessId) {
      businessId = foundBiz;
      setResolvedBusinessId(foundBiz);
    }
  }

  // Note: avoid blocking login with resolveBusinessIdFromClient's 40+ speculative probes;
  // fetchAllSupabaseData scans all 7 primary owned tables immediately and captures business_id.

  const finalShopName = shopName && !isPlaceholderShopLabel(shopName) ? shopName : '';
  const finalShopPhone = shopPhone || ownerPhone;
  const hasShopInfo = Boolean(finalShopName || address || logoUrl || finalShopPhone);

  return {
    session: {
      role: 'owner',
      userId: user.id,
      businessId,
      displayName: String(displayName || 'Owner'),
      shopName: finalShopName || undefined,
      shopPhone: finalShopPhone || undefined,
      ownerPhone: ownerPhone || finalShopPhone || undefined,
      phone: ownerPhone || finalShopPhone || undefined,
    },
    shopSettings: hasShopInfo
      ? {
          ...(finalShopName ? { shopName: finalShopName } : {}),
          ...(finalShopPhone ? { phone: finalShopPhone } : {}),
          ...(address ? { address } : {}),
          ...(logoUrl ? { logoUrl } : {}),
        }
      : undefined,
  };
}

async function hydrateSalesmanParentShop(
  client: SupabaseClient,
  mapping: SupabaseTableMapping,
  ownerUserId: string | undefined,
  initialBusinessId: string | undefined,
  salesmanRow: Record<string, any>
): Promise<{
  shopName?: string;
  shopPhone?: string;
  ownerPhone?: string;
  businessId?: string;
  shopSettings?: Partial<ShopSettings>;
}> {
  let shopName = extractRealShopNameFromRow(salesmanRow, 'shop_settings');
  let shopPhone = String(
    salesmanRow.shop_phone || salesmanRow.business_phone || salesmanRow.store_phone || ''
  ).trim();
  let ownerPhone = String(
    salesmanRow.owner_phone || salesmanRow.creator_phone || salesmanRow.created_by_phone || ''
  ).trim();
  let address = extractShopAddressFromRow(salesmanRow);
  let logoUrl = extractShopLogoFromRow(salesmanRow, 'shop_settings');
  let businessId: string | undefined = isUuid(initialBusinessId)
    ? String(initialBusinessId).trim()
    : extractBusinessIdFromRow(salesmanRow, 'salesmen') || undefined;

  const lookupTables = Array.from(
    new Set([
      mapping.shopSettings,
      'shop_settings',
      'businesses',
      'shops',
      'profiles',
      'users',
    ])
  ).filter((t) => Boolean(t) && canQueryTable(t));

  const scopePairs: Array<{ col: string; val: string }> = [];
  if (ownerUserId) {
    scopePairs.push(
      { col: 'user_id', val: ownerUserId },
      { col: 'owner_id', val: ownerUserId },
      { col: 'id', val: ownerUserId }
    );
  }
  if (businessId) {
    scopePairs.push({ col: 'business_id', val: businessId }, { col: 'id', val: businessId });
  }

  if (scopePairs.length > 0 && lookupTables.length > 0) {
    const parentRows = await Promise.all(
      lookupTables.map(async (tbl) => {
        try {
          const rows = await safeQueryScopedRows(client, tbl, scopePairs, 5);
          return { tbl, row: rows.length > 0 ? rows[0] : null };
        } catch {
          return { tbl, row: null };
        }
      })
    );

    for (const { tbl, row } of parentRows) {
      if (!row) continue;
      if (ownerUserId) captureTenantIdsFromRow(row, tbl, ownerUserId);
      const isShopTable = SHOP_ENTITY_TABLES.has(tbl.trim().toLowerCase());

      const rowShopName = extractRealShopNameFromRow(row, tbl);
      if (rowShopName && (!shopName || isPlaceholderShopLabel(shopName))) {
        shopName = rowShopName;
      }
      const rowLogo = extractShopLogoFromRow(row, tbl);
      if (rowLogo && !logoUrl) logoUrl = rowLogo;
      const rowAddress = extractShopAddressFromRow(row);
      if (rowAddress && !address) address = rowAddress;
      const rowShopPhone = extractShopPhoneFromRow(row);
      if (isShopTable) {
        if (rowShopPhone && !shopPhone) shopPhone = rowShopPhone;
      } else {
        const rowOwnerPhone = String(row.phone || row.mobile || row.owner_phone || '').trim();
        if (rowOwnerPhone && !ownerPhone) ownerPhone = rowOwnerPhone;
        if (rowShopPhone && !shopPhone) shopPhone = rowShopPhone;
      }
      const foundBiz = extractBusinessIdFromRow(row, tbl);
      if (foundBiz && !businessId) {
        businessId = foundBiz;
        setResolvedBusinessId(foundBiz);
      }
    }
  }

  const finalShopName = shopName && !isPlaceholderShopLabel(shopName) ? shopName : '';
  const finalShopPhone = shopPhone || ownerPhone;
  const hasShopInfo = Boolean(finalShopName || address || logoUrl || finalShopPhone);

  return {
    shopName: finalShopName || undefined,
    shopPhone: finalShopPhone || undefined,
    ownerPhone: ownerPhone || finalShopPhone || undefined,
    businessId,
    shopSettings: hasShopInfo
      ? {
          ...(finalShopName ? { shopName: finalShopName } : {}),
          ...(finalShopPhone ? { phone: finalShopPhone } : {}),
          ...(address ? { address } : {}),
          ...(logoUrl ? { logoUrl } : {}),
        }
      : undefined,
  };
}

export interface LoginDiagnostics {
  discoveredTables: string[];
  readableUserTables: string[];
  phoneAuthEnabled?: boolean;
  hasLookupRpc: boolean;
  rpcError?: string;
  rpcRowCount?: number;
}

export async function loginWithSupabase(
  config: SupabaseConfig,
  rawIdentifier: string,
  password: string
): Promise<{
  ok: boolean;
  session?: ActiveSession;
  shopSettings?: Partial<ShopSettings>;
  error?: string;
  needsLoginFixSql?: boolean;
  diagnostics?: LoginDiagnostics;
}> {
  // Always wait for any in-flight sign-out to finish before beginning a new login,
  // and bump authEpoch so any trailing sign-out cleanup can never wipe this new session.
  await waitForPendingSignOut();
  const loginEpoch = ++authEpoch;

  const client = getSupabaseClient(config);
  if (!client) {
    return { ok: false, error: 'Secrets-এ SUPABASE_URL এবং SUPABASE_ANON_KEY সেট করা হয়নি।' };
  }

  // Always clear previous user's cached tenant IDs before signing in
  // (keep project-level table/column schema caches so re-login loads fast without re-probing missing tables)
  clearSupabaseTenantCache();

  const ensureActiveAuthSession = async (authData: { user?: any; session?: any } | null | undefined) => {
    const user = authData?.user;
    const sess = authData?.session;
    if (!user?.id) return;
    if (loginEpoch !== authEpoch) return;
    if (sess?.access_token && sess?.refresh_token) {
      try {
        const cur = await withTimeoutFallback<any>(client.auth.getSession(), 1500, {
          data: { session: null },
        });
        if (cur?.data?.session?.user?.id !== user.id || !cur?.data?.session?.access_token) {
          await withTimeoutFallback(
            client.auth.setSession({
              access_token: sess.access_token,
              refresh_token: sess.refresh_token,
            }),
            2500,
            undefined
          );
        }
      } catch {
        // ignore setSession fallback errors
      }
      // Warm authenticated schema discovery in the background (never blocks login)
      void ensureSchemaDiscovered(config, sess.access_token);
    }
  };

  const identifier = rawIdentifier.trim();
  const m = config.tableMapping || DEFAULT_TABLE_MAPPING;

  // 0. Direct Email sign-in if an email was entered
  if (identifier.includes('@')) {
    const emailAuth = await client.auth.signInWithPassword({ email: identifier, password });
    if (!emailAuth.error && emailAuth.data?.user) {
      await ensureActiveAuthSession(emailAuth.data);
      const hydrated = await hydrateProfileAfterAuth(client, emailAuth.data.user, m, '');
      return { ok: true, ...hydrated };
    }
    return {
      ok: false,
      error:
        emailAuth.error?.message?.toLowerCase().includes('invalid')
          ? 'ইমেইল বা পাসওয়ার্ড সঠিক নয়। অনুগ্রহ করে সঠিক পাসওয়ার্ড দিন।'
          : emailAuth.error?.message || 'ইমেইল দিয়ে লগইন করা যায়নি।',
    };
  }

  const variants = normalizePhoneVariants(identifier);
  const { local11, intl13, noZero10 } = getPhoneDigitForms(identifier);
  let wrongPasswordForFoundAccount = false;
  let matchedTableName = '';

  const isMissingRpcError = (err: any) => {
    if (!err) return false;
    const msg = String(err.message || '').toLowerCase();
    const code = String(err.code || '').toUpperCase();
    return (
      code === 'PGRST202' ||
      code === '42883' ||
      msg.includes('could not find the function') ||
      msg.includes('does not exist')
    );
  };

  // Wave 1: Run schema check (only if not yet loaded), salesman RPC, phone lookup RPC,
  // AND direct Supabase Phone Auth IN PARALLEL for instant 1-roundtrip login.
  const lookupPhone = local11 || identifier;
  const schemaSig = `${normalizeSupabaseUrl(config.projectUrl)}::${normalizeSupabaseKey(config.publishableKey)}`;
  const shouldInspect = !anonSchemaCheckedForProject.has(schemaSig) && !schemaLoadedForProject.has(schemaSig);
  let discoveredTables: DiscoveredTable[] = [];
  let discoveredRpcs: string[] = [];
  let phoneAuthEnabled: boolean | undefined;

  const phoneAuthVariants = variants.slice(0, 2);

  const [inspectSettled, smRpcSettled, phoneRpcSettled, directPhoneSettled] = await Promise.all([
    shouldInspect
      ? Promise.race([
          inspectSupabaseSchema(config.projectUrl, config.publishableKey),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1800)),
        ])
      : Promise.resolve(null),
    m.salesmen?.toLowerCase() !== 'users'
      ? Promise.resolve(
          client.rpc('hisabnexa_salesman_login', {
            p_phone: lookupPhone,
            p_password: password,
          })
        ).catch((err) => ({ data: null, error: err }))
      : Promise.resolve(null),
    Promise.resolve(
      client.rpc('hisabnexa_phone_login_lookup', {
        p_phone: lookupPhone,
      })
    ).catch((err) => ({ data: null, error: err })),
    Promise.allSettled(
      phoneAuthVariants.map((pv) => client.auth.signInWithPassword({ phone: pv, password }))
    ),
  ]);

  if (inspectSettled && inspectSettled.ok) {
    discoveredTables = inspectSettled.tables;
    discoveredRpcs = inspectSettled.rpcs;
    phoneAuthEnabled = inspectSettled.phoneAuthEnabled;
  }

  // 1a. Check direct Supabase Phone Auth result immediately (0 extra roundtrips!)
  for (const att of directPhoneSettled) {
    if (att.status === 'fulfilled' && !att.value.error && att.value.data?.user) {
      await ensureActiveAuthSession(att.value.data);
      const hydrated = await hydrateProfileAfterAuth(client, att.value.data.user, m, identifier);
      return { ok: true, ...hydrated };
    }
  }

  // 1b. Check Salesman Login RPC result immediately
  if (smRpcSettled && !smRpcSettled.error && Array.isArray(smRpcSettled.data) && smRpcSettled.data.length > 0) {
    const r = smRpcSettled.data[0];
    const normalized = normalizeSalesmanRow(r);
    if (!normalized.active) {
      return { ok: false, error: 'এই সেলসম্যান অ্যাকাউন্টটি ব্লক করা হয়েছে।' };
    }
    const ownerUid = r.user_id || r.owner_id || r.shop_id || r.created_by || undefined;
    const rpcToken = typeof r.session_token === 'string' && r.session_token.trim() ? r.session_token.trim() : null;
    if (rpcToken) {
      setPersistedSalesmanToken(rpcToken);
    }
    const rpcShopName = String(r.shop_name || '').trim();
    const rpcShopPhone = String(r.shop_phone || '').trim();
    const rpcOwnerPhone = String(r.owner_phone || '').trim();
    const rpcShopAddr = String(r.shop_address || '').trim();
    const rpcShopLogo = String(r.shop_logo_url || '').trim();
    const hasRpcShop = Boolean(
      (rpcShopName && !isPlaceholderShopLabel(rpcShopName)) || rpcShopPhone || rpcOwnerPhone
    );
    const parentInfo = hasRpcShop
      ? {
          shopName: rpcShopName && !isPlaceholderShopLabel(rpcShopName) ? rpcShopName : undefined,
          shopPhone: rpcShopPhone || rpcOwnerPhone || undefined,
          ownerPhone: rpcOwnerPhone || rpcShopPhone || undefined,
          businessId: r.business_id || undefined,
          shopSettings: {
            ...(rpcShopName && !isPlaceholderShopLabel(rpcShopName) ? { shopName: rpcShopName } : {}),
            ...(rpcShopPhone || rpcOwnerPhone ? { phone: rpcShopPhone || rpcOwnerPhone } : {}),
            ...(rpcShopAddr ? { address: rpcShopAddr } : {}),
            ...(rpcShopLogo ? { logoUrl: rpcShopLogo } : {}),
            ...(rpcShopName && !isPlaceholderShopLabel(rpcShopName)
              ? { logoText: rpcShopName.charAt(0).toUpperCase() }
              : {}),
          },
        }
      : await hydrateSalesmanParentShop(client, m, ownerUid, r.business_id, r);
    return {
      ok: true,
      session: {
        role: 'salesman',
        salesmanId: normalized.id,
        userId: ownerUid,
        businessId: parentInfo.businessId || r.business_id || undefined,
        displayName: normalized.name,
        shopName: parentInfo.shopName,
        shopPhone: parentInfo.shopPhone,
        ownerPhone: parentInfo.ownerPhone,
        phone: normalized.phone || identifier,
        permissions: normalized.permissions,
      },
      shopSettings: parentInfo.shopSettings,
    };
  }

  // 1c. Check Owner Phone Lookup RPC result immediately (1 roundtrip login!)
  let phoneRpcRes: any = phoneRpcSettled;
  const phoneRpcErrMsg = String(phoneRpcRes?.error?.message || '').toLowerCase();
  if (
    phoneRpcRes?.error &&
    (phoneRpcErrMsg.includes('failed to fetch') ||
      phoneRpcErrMsg.includes('networkerror') ||
      phoneRpcErrMsg.includes('load failed'))
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    phoneRpcRes = await Promise.resolve(
      client.rpc('hisabnexa_phone_login_lookup', { p_phone: lookupPhone })
    ).catch((err) => ({ data: null, error: err }));
  }
  if (phoneRpcRes?.error && isMissingRpcError(phoneRpcRes.error)) {
    const retryPhoneParam = await Promise.resolve(
      client.rpc('hisabnexa_phone_login_lookup', { phone: lookupPhone })
    ).catch((err) => ({ data: null, error: err }));
    if (!isMissingRpcError(retryPhoneParam.error)) {
      phoneRpcRes = retryPhoneParam;
    }
  }

  const hasLookupRpc =
    discoveredRpcs.includes('hisabnexa_phone_login_lookup') ||
    (phoneRpcRes != null && !isMissingRpcError(phoneRpcRes.error));
  const rpcError = phoneRpcRes?.error?.message ? String(phoneRpcRes.error.message) : undefined;
  const rpcRowCount =
    phoneRpcRes && !phoneRpcRes.error
      ? Array.isArray(phoneRpcRes.data)
        ? phoneRpcRes.data.length
        : phoneRpcRes.data
        ? 1
        : 0
      : undefined;

  if (phoneRpcRes && !phoneRpcRes.error && phoneRpcRes.data) {
    const row = Array.isArray(phoneRpcRes.data) ? phoneRpcRes.data[0] : phoneRpcRes.data;
    const foundEmail =
      typeof row === 'string' && row.includes('@')
        ? row.trim()
        : row && typeof row === 'object'
        ? extractRowEmail(row)
        : '';
    if (foundEmail) {
      const emailAuth = await client.auth.signInWithPassword({
        email: foundEmail,
        password,
      });
      if (!emailAuth.error && emailAuth.data?.user) {
        await ensureActiveAuthSession(emailAuth.data);
        const objRow = row && typeof row === 'object' ? row : {};
        const hydrated = await hydrateProfileAfterAuth(
          client,
          emailAuth.data.user,
          m,
          String(objRow.phone || identifier)
        );
        const rpcShopName =
          extractRealShopNameFromRow(objRow) || hydrated.session.shopName || '';
        const rpcLogo = extractShopLogoFromRow(objRow) || hydrated.shopSettings?.logoUrl || '';
        const rpcAddress =
          extractShopAddressFromRow(objRow) || hydrated.shopSettings?.address || '';
        return {
          ok: true,
          session: {
            ...hydrated.session,
            displayName: objRow.owner_name || hydrated.session.displayName,
            shopName: rpcShopName || undefined,
          },
          shopSettings: {
            ...(hydrated.shopSettings || {}),
            ...(rpcShopName ? { shopName: rpcShopName } : {}),
            phone: String(hydrated.shopSettings?.phone || objRow.phone || identifier),
            ...(rpcAddress ? { address: rpcAddress } : {}),
            ...(rpcLogo ? { logoUrl: rpcLogo } : {}),
          },
        };
      }
      const errLower = emailAuth.error?.message?.toLowerCase() || '';
      if (errLower.includes('invalid')) {
        return {
          ok: false,
          error: 'পাসওয়ার্ডটি সঠিক নয়। মোবাইল অ্যাপের সঠিক পাসওয়ার্ড দিয়ে আবার চেষ্টা করুন।',
        };
      }
      if (errLower.includes('not confirmed')) {
        return {
          ok: false,
          error: 'এই অ্যাকাউন্টটি এখনও ভেরিফাই/কনফার্ম করা হয়নি। Supabase Auth-এ অ্যাকাউন্টটি Confirm করে আবার চেষ্টা করুন।',
        };
      }
      if (emailAuth.error?.message) {
        return { ok: false, error: emailAuth.error.message };
      }
    }
  }

  // Wave 2: Only if Wave 1 didn't sign in — run salesman table check,
  // cached-safe user/shop table lookup, remaining phone variants, AND
  // top phone-to-email conventions ALL IN PARALLEL (no slow sequential waterfall!).
  const discoveredNames = new Set(discoveredTables.map((t) => t.name.toLowerCase()));
  const excludedTables = new Set([
    'products',
    'sales',
    'invoices',
    'customers',
    'sale_items',
    'invoice_items',
    'web_qr_sessions',
    m.products.toLowerCase(),
    m.sales.toLowerCase(),
    m.customers.toLowerCase(),
  ]);

  const dynamicAuthTables = discoveredTables
    .filter((t) => {
      const lower = t.name.toLowerCase();
      if (excludedTables.has(lower)) return false;
      const hasPhoneOrAuthCol = t.columns.some((c) =>
        ['phone', 'mobile', 'email', 'password', 'pin', 'owner', 'shop', 'user'].some((k) =>
          c.toLowerCase().includes(k)
        )
      );
      const hasUserTableName = [
        'profile',
        'user',
        'owner',
        'shop',
        'store',
        'merchant',
        'account',
        'auth',
        'setting',
        'business',
      ].some((k) => lower.includes(k));
      return hasPhoneOrAuthCol || hasUserTableName;
    })
    .map((t) => t.name);

  const candidateTables = Array.from(
    new Set([
      'profiles',
      'user_profiles',
      'users',
      'owners',
      'shops',
      'businesses',
      m.shopSettings,
      ...dynamicAuthTables,
    ])
  ).filter(
    (tbl) =>
      Boolean(tbl) &&
      canQueryTable(tbl) &&
      (discoveredNames.size === 0 || discoveredNames.has(tbl.toLowerCase()))
  );

  const emailCandidates = local11
    ? Array.from(
        new Set([
          `${local11}@hisabnexa.app`,
          `${intl13}@hisabnexa.app`,
          `${noZero10}@hisabnexa.app`,
          `${local11}@hisabnexa.com`,
          `${intl13}@hisabnexa.com`,
          `${local11}@hisab.app`,
          `${local11}@gmail.com`,
          `${intl13}@gmail.com`,
          `user_${local11}@hisabnexa.app`,
        ])
      )
    : [];

  const remainingPhoneVariants =
    phoneAuthEnabled !== false ? variants.slice(2, 4) : [];

  const canCheckSalesmanTable =
    Boolean(m.salesmen) &&
    m.salesmen.toLowerCase() !== 'users' &&
    canQueryTable(m.salesmen) &&
    (discoveredNames.size === 0 || discoveredNames.has(m.salesmen.toLowerCase()));

  const [smRes, tableResults, extraPhoneSettled, emailAttemptsSettled] = await Promise.all([
    canCheckSalesmanTable
      ? safeSelectAll(client, m.salesmen, null, null, true)
      : Promise.resolve({ data: null, error: null }),
    Promise.all(
      candidateTables.map(async (tbl) => {
        const res = await client.from(tbl).select('*').limit(500);
        if (res.error && isMissingTableError(res.error)) {
          rememberMissingTable(tbl);
        }
        return { tbl, res };
      })
    ),
    Promise.allSettled(
      remainingPhoneVariants.map((pv) => client.auth.signInWithPassword({ phone: pv, password }))
    ),
    Promise.allSettled(
      emailCandidates.map((email) => client.auth.signInWithPassword({ email, password }))
    ),
  ]);

  // 2a. Remaining phone auth attempts
  for (const att of extraPhoneSettled) {
    if (att.status === 'fulfilled' && !att.value.error && att.value.data?.user) {
      await ensureActiveAuthSession(att.value.data);
      const hydrated = await hydrateProfileAfterAuth(client, att.value.data.user, m, identifier);
      return { ok: true, ...hydrated };
    }
  }

  // 2b. Phone-to-email convention attempts
  for (const att of emailAttemptsSettled) {
    if (att.status === 'fulfilled' && !att.value.error && att.value.data?.user) {
      await ensureActiveAuthSession(att.value.data);
      const hydrated = await hydrateProfileAfterAuth(client, att.value.data.user, m, identifier);
      return { ok: true, ...hydrated };
    }
  }

  // 2c. Salesman table fallback
  if (!smRes.error && smRes.data) {
    for (const r of smRes.data) {
      const rowPhones = extractRowPhones(r);
      if (!rowPhones.some((rp) => phonesMatch(identifier, rp))) continue;
      const rowRole = String(r.role || '').toLowerCase();
      if (rowRole === 'owner' || rowRole === 'admin') continue;

      const passCheck = await verifyPasswordAgainstRow(r, password);
      if (passCheck.matched) {
        const normalized = normalizeSalesmanRow(r);
        if (!normalized.active) {
          return { ok: false, error: 'এই সেলসম্যান অ্যাকাউন্টটি ব্লক করা হয়েছে।' };
        }
        const ownerUid = r.user_id || r.owner_id || r.shop_id || r.created_by || undefined;
        const parentInfo = await hydrateSalesmanParentShop(client, m, ownerUid, r.business_id, r);
        return {
          ok: true,
          session: {
            role: 'salesman',
            salesmanId: normalized.id,
            userId: ownerUid,
            businessId: parentInfo.businessId || r.business_id || undefined,
            displayName: normalized.name,
            shopName: parentInfo.shopName,
            shopPhone: parentInfo.shopPhone,
            ownerPhone: parentInfo.ownerPhone,
            phone: normalized.phone || identifier,
            permissions: normalized.permissions,
          },
          shopSettings: parentInfo.shopSettings,
        };
      } else if (passCheck.hasPasswordField) {
        wrongPasswordForFoundAccount = true;
      }
    }
  }

  // 2d. User/shop table matches
  const readableUserTables: string[] = [];
  for (const { tbl, res } of tableResults) {
    if (res.error) continue;
    const rows = res.data || [];
    readableUserTables.push(`${tbl} (${rows.length})`);

    let phoneRow = rows.find((r: any) =>
      extractRowPhones(r).some((rp) => phonesMatch(identifier, rp))
    );

    if (!phoneRow && rows.length >= 500 && noZero10.length >= 8) {
      const tableMeta = discoveredTables.find((t) => t.name === tbl);
      const phoneCol =
        tableMeta?.columns.find((c) => PHONE_COLUMN_KEYS.includes(c.toLowerCase())) || 'phone';
      const targeted = await client
        .from(tbl)
        .select('*')
        .ilike(phoneCol, `%${noZero10.slice(-9)}%`)
        .limit(10);
      if (!targeted.error && targeted.data && targeted.data.length > 0) {
        phoneRow = targeted.data.find((r: any) =>
          extractRowPhones(r).some((rp) => phonesMatch(identifier, rp))
        );
      }
    }

    if (phoneRow) {
      matchedTableName = tbl;

      const foundEmail = extractRowEmail(phoneRow);
      if (foundEmail) {
        const emailAuth = await client.auth.signInWithPassword({
          email: foundEmail,
          password,
        });
        if (!emailAuth.error && emailAuth.data?.user) {
          await ensureActiveAuthSession(emailAuth.data);
          const hydrated = await hydrateProfileAfterAuth(
            client,
            emailAuth.data.user,
            m,
            String(extractRowPhones(phoneRow)[0] || identifier)
          );
          const tblShopName =
            extractRealShopNameFromRow(phoneRow) || hydrated.session.shopName || '';
          const tblLogo = extractShopLogoFromRow(phoneRow) || hydrated.shopSettings?.logoUrl || '';
          const tblAddress =
            extractShopAddressFromRow(phoneRow) || hydrated.shopSettings?.address || '';
          return {
            ok: true,
            session: {
              ...hydrated.session,
              displayName:
                phoneRow.owner_name ||
                phoneRow.name ||
                phoneRow.full_name ||
                hydrated.session.displayName,
              shopName: tblShopName || undefined,
            },
            shopSettings: {
              ...(hydrated.shopSettings || {}),
              ...(tblShopName ? { shopName: tblShopName } : {}),
              phone: String(
                hydrated.shopSettings?.phone || extractRowPhones(phoneRow)[0] || identifier
              ),
              ...(tblAddress ? { address: tblAddress } : {}),
              ...(tblLogo ? { logoUrl: tblLogo } : {}),
            },
          };
        }
        if (emailAuth.error?.message?.toLowerCase().includes('invalid')) {
          wrongPasswordForFoundAccount = true;
        }
      }

      const passCheck = await verifyPasswordAgainstRow(phoneRow, password);
      if (passCheck.matched) {
        const rowRole =
          String(phoneRow.role || '').toLowerCase() === 'salesman' ? 'salesman' : 'owner';
        const resolvedUid = String(
          phoneRow.user_id ?? phoneRow.owner_id ?? phoneRow.auth_id ?? phoneRow.id ?? ''
        );
        captureTenantIdsFromRow(phoneRow, tbl, resolvedUid || undefined);
        const bizId = extractBusinessIdFromRow(phoneRow, tbl) || resolvedBusinessIdCache || undefined;
        if (bizId) setResolvedBusinessId(bizId);
        return {
          ok: true,
          session: {
            role: rowRole,
            userId: resolvedUid || undefined,
            businessId: bizId,
            salesmanId: rowRole === 'salesman' ? String(phoneRow.id) : undefined,
            displayName: String(
              phoneRow.owner_name ?? phoneRow.name ?? phoneRow.full_name ?? 'Owner'
            ),
            shopName: String(phoneRow.shop_name ?? phoneRow.store_name ?? 'Shop'),
            phone: String(extractRowPhones(phoneRow)[0] ?? identifier),
          },
          shopSettings: {
            shopName: String(phoneRow.shop_name ?? phoneRow.store_name ?? 'Shop'),
            phone: String(extractRowPhones(phoneRow)[0] ?? identifier),
            address: String(phoneRow.address ?? ''),
          },
        };
      } else if (passCheck.hasPasswordField) {
        wrongPasswordForFoundAccount = true;
      }
    }
  }

  const diagnostics: LoginDiagnostics = {
    discoveredTables: discoveredTables.map((t) => t.name),
    readableUserTables,
    phoneAuthEnabled,
    hasLookupRpc,
    rpcError,
    rpcRowCount,
  };

  if (wrongPasswordForFoundAccount) {
    return {
      ok: false,
      error: 'পাসওয়ার্ডটি সঠিক নয়। মোবাইল অ্যাপের সঠিক পাসওয়ার্ড দিয়ে আবার চেষ্টা করুন।',
      diagnostics,
    };
  }

  if (matchedTableName) {
    return {
      ok: false,
      error:
        'আপনার ফোন নাম্বারটি ডাটাবেজে পাওয়া গেছে, কিন্তু লগইন যাচাইয়ের জন্য লুকআপ ফাংশনটি সেটআপ করা নেই। নিচের "ফোন লগইন সেটআপ (SQL)" বাটনে ক্লিক করে ১ বার SQL রান করুন।',
      needsLoginFixSql: !hasLookupRpc,
      diagnostics,
    };
  }

  if (rpcError && !isMissingRpcError(phoneRpcRes?.error)) {
    return {
      ok: false,
      error: `লগইন লুকআপ ফাংশনে ত্রুটি হয়েছে: ${rpcError}। নিচের "ফোন লগইন সেটআপ (SQL)" বাটনের আপডেট করা SQL-টি আবার Run করুন।`,
      needsLoginFixSql: true,
      diagnostics,
    };
  }

  return {
    ok: false,
    error: hasLookupRpc
      ? 'এই ফোন নাম্বারটি ডাটাবেজে পাওয়া যায়নি। মোবাইল অ্যাপে ব্যবহৃত সঠিক ফোন নাম্বার অথবা ইমেইল আইডি ও পাসওয়ার্ড দিয়ে লগইন করুন।'
      : 'অ্যাপের ফোন নাম্বার দিয়ে লগইন সম্পন্ন করতে সুপারবেজে ফোন লগইন লুকআপ ফাংশন সক্রিয় থাকা প্রয়োজন (কারণ অ্যাপের ইউজার টেবিল RLS দ্বারা সুরক্ষিত)। নিচের "ফোন লগইন সেটআপ (SQL)" বাটনের SQL-টি সুপারবেজে ১ বার Run করলেই ফোন নাম্বার ও পাসওয়ার্ড দিয়ে সাথে সাথে লগইন হবে।',
    needsLoginFixSql: !hasLookupRpc,
    diagnostics,
  };
}

// --- QR Code Web Login Session Helpers ---

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isApprovedQrStatus(rawStatus: unknown, row: Record<string, any>): boolean {
  const status = String(rawStatus || '').trim().toLowerCase();
  if (
    status === 'approved' ||
    status === 'authenticated' ||
    status === 'confirmed' ||
    status === 'authorized' ||
    status === 'active' ||
    status === 'completed' ||
    status === 'complete' ||
    status === 'done' ||
    status === 'verified' ||
    status === 'success' ||
    status === 'logged_in' ||
    status === 'connected' ||
    status === 'accepted'
  ) {
    return true;
  }
  if (
    status === 'pending' ||
    status === 'waiting' ||
    status === 'expired' ||
    status === 'rejected' ||
    status === 'cancelled' ||
    status === 'canceled'
  ) {
    return false;
  }
  return Boolean(
    row.user_id ||
      row.userId ||
      row.owner_id ||
      row.auth_user_id ||
      row.access_token ||
      row.accessToken ||
      row.phone ||
      row.mobile
  );
}

export interface ParsedQrApproval {
  session: ActiveSession;
  shopSettings?: Partial<ShopSettings>;
  accessToken?: string | null;
  refreshToken?: string | null;
}

export function extractQrApprovalPayload(raw: any): ParsedQrApproval | null {
  if (!raw || typeof raw !== 'object') return null;
  const nestedSession =
    raw.session && typeof raw.session === 'object' ? (raw.session as Record<string, any>) : null;
  const nestedUser =
    raw.user && typeof raw.user === 'object' ? (raw.user as Record<string, any>) : null;
  const nestedShop =
    raw.shopSettings && typeof raw.shopSettings === 'object'
      ? (raw.shopSettings as Record<string, any>)
      : raw.shop_settings && typeof raw.shop_settings === 'object'
      ? (raw.shop_settings as Record<string, any>)
      : null;

  const userIdRaw =
    nestedSession?.userId ??
    nestedSession?.user_id ??
    nestedUser?.id ??
    raw.user_id ??
    raw.userId ??
    raw.owner_id ??
    raw.ownerId ??
    raw.auth_user_id ??
    raw.uid;

  const businessIdRaw =
    nestedSession?.businessId ??
    nestedSession?.business_id ??
    nestedUser?.user_metadata?.business_id ??
    raw.business_id ??
    raw.businessId ??
    raw.shop_id ??
    raw.shopId;

  const phoneRaw =
    nestedSession?.phone ??
    nestedShop?.phone ??
    nestedUser?.phone ??
    nestedUser?.user_metadata?.phone ??
    raw.phone ??
    raw.mobile ??
    raw.owner_phone ??
    raw.user_phone;

  const shopNameRaw =
    nestedSession?.shopName ??
    nestedSession?.shop_name ??
    nestedShop?.shopName ??
    nestedShop?.shop_name ??
    nestedUser?.user_metadata?.shop_name ??
    raw.shop_name ??
    raw.shopName ??
    raw.store_name ??
    raw.business_name;

  const displayNameRaw =
    nestedSession?.displayName ??
    nestedSession?.owner_name ??
    nestedUser?.user_metadata?.owner_name ??
    nestedUser?.user_metadata?.name ??
    nestedUser?.user_metadata?.full_name ??
    raw.owner_name ??
    raw.ownerName ??
    raw.display_name ??
    raw.displayName ??
    raw.name;

  const accessToken =
    raw.access_token ??
    raw.accessToken ??
    nestedSession?.access_token ??
    nestedSession?.accessToken ??
    raw.tokens?.access_token ??
    raw.tokens?.accessToken ??
    null;

  const refreshToken =
    raw.refresh_token ??
    raw.refreshToken ??
    nestedSession?.refresh_token ??
    nestedSession?.refreshToken ??
    raw.tokens?.refresh_token ??
    raw.tokens?.refreshToken ??
    null;

  if (!userIdRaw && !accessToken && !phoneRaw) {
    return null;
  }

  const userId = userIdRaw ? String(userIdRaw).trim() : undefined;
  const businessId =
    businessIdRaw && isUuid(String(businessIdRaw)) ? String(businessIdRaw).trim() : undefined;
  const phone = phoneRaw ? String(phoneRaw).trim() : undefined;
  const shopName = shopNameRaw ? String(shopNameRaw).trim() : undefined;
  const displayName = displayNameRaw ? String(displayNameRaw).trim() : 'Owner';

  return {
    session: {
      role: 'owner',
      userId,
      businessId,
      displayName,
      shopName,
      phone,
    },
    shopSettings:
      shopName || phone
        ? {
            ...(shopName ? { shopName } : {}),
            ...(phone ? { phone } : {}),
          }
        : undefined,
    accessToken: accessToken ? String(accessToken).trim() : null,
    refreshToken: refreshToken ? String(refreshToken).trim() : null,
  };
}

export async function createQrLoginSession(
  config: SupabaseConfig,
  qrToken: string
): Promise<{ ok: boolean; tableReady: boolean; error?: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, tableReady: false, error: 'Supabase not connected.' };

  // Check first so we NEVER overwrite an already-approved session back to 'pending'
  try {
    const existing = await client
      .from('web_qr_sessions')
      .select('id, status')
      .eq('id', qrToken)
      .maybeSingle();
    if (!existing.error && existing.data) {
      return { ok: true, tableReady: true };
    }
  } catch {
    // continue to insert
  }

  // Use INSERT (not UPSERT) because anon role only needs INSERT permission under strict RLS
  const insertRes = await client.from('web_qr_sessions').insert({
    id: qrToken,
    status: 'pending',
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  });

  if (!insertRes.error) {
    return { ok: true, tableReady: true };
  }

  // Duplicate key means the row was already created (safe to keep waiting/polling)
  const code = String((insertRes.error as any).code || '');
  const msg = String(insertRes.error.message || '').toLowerCase();
  if (code === '23505' || msg.includes('duplicate')) {
    return { ok: true, tableReady: true };
  }

  // Fallback for schemas missing optional created_at / expires_at columns
  if (msg.includes('expires_at') || msg.includes('created_at')) {
    const minimal = await client.from('web_qr_sessions').insert({
      id: qrToken,
      status: 'pending',
    });
    if (!minimal.error || String((minimal.error as any).code || '') === '23505') {
      return { ok: true, tableReady: true };
    }
    return { ok: false, tableReady: false, error: minimal.error.message };
  }

  return { ok: false, tableReady: false, error: insertRes.error.message };
}

export async function approveQrLoginSession(
  config: SupabaseConfig,
  qrToken: string,
  session: ActiveSession,
  shopSettings?: Partial<ShopSettings>
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, error: 'Supabase not connected.' };

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  try {
    const authSess = await client.auth.getSession();
    if (authSess.data?.session) {
      accessToken = authSess.data.session.access_token;
      refreshToken = authSess.data.session.refresh_token;
    }
  } catch {
    // ignore if non-Supabase Auth session
  }

  const basePayload: Record<string, any> = {
    id: qrToken,
    status: 'approved',
    user_id: session.userId || null,
    phone: session.phone || shopSettings?.phone || null,
    owner_name: session.displayName || 'Owner',
    shop_name: session.shopName || shopSettings?.shopName || 'Shop',
    access_token: accessToken,
    refresh_token: refreshToken,
  };

  let error: { message: string } | null = null;
  const payloadWithBiz = session.businessId
    ? { ...basePayload, business_id: session.businessId }
    : basePayload;

  const tryWrite = async (payload: Record<string, any>) => {
    const up = await client.from('web_qr_sessions').upsert(payload);
    if (!up.error) return null;
    // Fallback to UPDATE if RLS allows updating pending row without insert-conflict
    const updateBody = { ...payload };
    delete updateBody.id;
    const upd = await client.from('web_qr_sessions').update(updateBody).eq('id', qrToken);
    return upd.error ? up.error : null;
  };

  error = await tryWrite(payloadWithBiz);
  if (error && session.businessId && error.message?.toLowerCase().includes('business_id')) {
    error = await tryWrite(basePayload);
  }

  // Send instant Realtime Broadcast with BOTH nested session & flat fields
  try {
    const channel = client.channel(`qr-login-${qrToken}`, {
      config: { broadcast: { ack: false } },
    });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 800);
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await channel.send({
      type: 'broadcast',
      event: 'qr-approved',
      payload: {
        status: 'approved',
        user_id: session.userId || null,
        business_id: session.businessId || null,
        phone: session.phone || shopSettings?.phone || '',
        owner_name: session.displayName || 'Owner',
        shop_name: session.shopName || shopSettings?.shopName || 'Shop',
        access_token: accessToken,
        refresh_token: refreshToken,
        session,
        shopSettings: shopSettings
          ? {
              shopName: shopSettings.shopName || session.shopName || 'Shop',
              phone: shopSettings.phone || session.phone || '',
            }
          : undefined,
        accessToken,
        refreshToken,
      },
    });
    setTimeout(() => {
      client.removeChannel(channel);
    }, 500);
  } catch {
    // fallback polling still catches DB row update
  }

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function establishQrAuthSession(
  config: SupabaseConfig,
  parsed: ParsedQrApproval
): Promise<{
  ok: boolean;
  session: ActiveSession;
  shopSettings?: Partial<ShopSettings>;
  authEstablished: boolean;
  error?: string;
}> {
  const client = getSupabaseClient(config);
  if (!client) {
    return {
      ok: false,
      session: parsed.session,
      shopSettings: parsed.shopSettings,
      authEstablished: false,
      error: 'Supabase not connected.',
    };
  }

  let authUser: any = null;
  let authEstablished = false;
  let authErrorMsg: string | undefined;

  if (parsed.accessToken && parsed.refreshToken) {
    try {
      const res = await withTimeout(
        client.auth.setSession({
          access_token: parsed.accessToken,
          refresh_token: parsed.refreshToken,
        }),
        7000,
        'setSession'
      );
      if (res?.data?.user) {
        authUser = res.data.user;
        authEstablished = true;
      } else if (res?.error) {
        authErrorMsg = res.error.message;
      }
    } catch (err: any) {
      authErrorMsg = err?.message || 'Could not restore auth session.';
    }
  }

  // If setSession did not yield a user, check if a live session is already present
  if (!authUser) {
    try {
      const cur = await withTimeout(client.auth.getSession(), 4000, 'getSession');
      if (cur?.data?.session?.user) {
        authUser = cur.data.session.user;
        authEstablished = true;
      }
    } catch {
      // ignore
    }
  }

  // If we have an authenticated Supabase user, hydrate the exact real profile/shop/businessId
  if (authUser) {
    try {
      const hydrated = await withTimeout(
        hydrateProfileAfterAuth(
          client,
          authUser,
          config.tableMapping || DEFAULT_TABLE_MAPPING,
          parsed.session.phone || authUser.phone || ''
        ),
        7000,
        'hydrateProfileAfterAuth'
      );
      const mergedSession: ActiveSession = {
        ...hydrated.session,
        userId: hydrated.session.userId || authUser.id || parsed.session.userId,
        businessId: hydrated.session.businessId || parsed.session.businessId,
        phone: hydrated.session.phone || parsed.session.phone,
        shopName: hydrated.session.shopName || parsed.session.shopName,
        displayName:
          hydrated.session.displayName && hydrated.session.displayName !== 'Owner'
            ? hydrated.session.displayName
            : parsed.session.displayName || 'Owner',
      };
      const mergedShopName =
        (hydrated.shopSettings?.shopName && !isPlaceholderShopLabel(hydrated.shopSettings.shopName)
          ? hydrated.shopSettings.shopName
          : '') ||
        (parsed.shopSettings?.shopName && !isPlaceholderShopLabel(parsed.shopSettings.shopName)
          ? parsed.shopSettings.shopName
          : '');
      const mergedLogo = hydrated.shopSettings?.logoUrl || parsed.shopSettings?.logoUrl || '';
      const mergedAddress = hydrated.shopSettings?.address || parsed.shopSettings?.address || '';
      const mergedPhone = hydrated.shopSettings?.phone || parsed.shopSettings?.phone || '';
      return {
        ok: true,
        session: {
          ...mergedSession,
          shopName: mergedShopName || mergedSession.shopName,
        },
        shopSettings: {
          ...(parsed.shopSettings || {}),
          ...(hydrated.shopSettings || {}),
          ...(mergedShopName ? { shopName: mergedShopName } : {}),
          ...(mergedLogo ? { logoUrl: mergedLogo } : {}),
          ...(mergedAddress ? { address: mergedAddress } : {}),
          ...(mergedPhone ? { phone: mergedPhone } : {}),
        },
        authEstablished: true,
      };
    } catch {
      return {
        ok: true,
        session: {
          ...parsed.session,
          userId: authUser.id || parsed.session.userId,
          phone: parsed.session.phone || authUser.phone || undefined,
        },
        shopSettings: parsed.shopSettings,
        authEstablished: true,
      };
    }
  }

  // No Supabase Auth user could be established
  if (parsed.session.userId) {
    return {
      ok: true,
      session: parsed.session,
      shopSettings: parsed.shopSettings,
      authEstablished: false,
      error: authErrorMsg,
    };
  }

  return {
    ok: false,
    session: parsed.session,
    shopSettings: parsed.shopSettings,
    authEstablished: false,
    error: authErrorMsg || 'QR session approved without valid account tokens or user ID.',
  };
}

export async function checkQrLoginSession(
  config: SupabaseConfig,
  qrToken: string
): Promise<{
  approved: boolean;
  expired?: boolean;
  session?: ActiveSession;
  shopSettings?: Partial<ShopSettings>;
  accessToken?: string | null;
  refreshToken?: string | null;
  error?: string;
}> {
  const client = getSupabaseClient(config);
  if (!client) return { approved: false };

  const { data, error } = await client
    .from('web_qr_sessions')
    .select('*')
    .eq('id', qrToken)
    .maybeSingle();

  if (error) {
    return { approved: false, error: error.message };
  }
  if (!data) {
    return { approved: false };
  }

  const rawStatus = String(data.status || '').trim().toLowerCase();
  if (rawStatus === 'expired') {
    return { approved: false, expired: true };
  }

  if (!isApprovedQrStatus(rawStatus, data)) {
    return { approved: false };
  }

  const parsed = extractQrApprovalPayload(data);
  if (!parsed) {
    return {
      approved: true,
      error: 'Approved row is missing user_id and auth tokens.',
    };
  }

  return {
    approved: true,
    session: parsed.session,
    shopSettings: parsed.shopSettings,
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
  };
}

export async function signOutSupabase(config: SupabaseConfig) {
  const myEpoch = ++authEpoch;
  const tokenToRevoke = activeSalesmanSessionToken;
  clearSupabaseTenantCache();
  clearAllSupabaseAuthStorage();

  const oldClient = cachedClient || getSupabaseClient(config);
  resetSupabaseClient();

  const runSignOut = async () => {
    if (oldClient && tokenToRevoke) {
      try {
        await Promise.race([
          oldClient.rpc('hisabnexa_salesman_logout', { p_token: tokenToRevoke }),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
      } catch {
        // ignore logout RPC errors
      }
    }
    if (oldClient) {
      try {
        await Promise.race([
          oldClient.auth.signOut({ scope: 'local' }),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // ignore network/iframe errors during logout — local tokens are already cleared
      }
    }
    // Only wipe storage if no newer login started while signOut was resolving
    if (authEpoch === myEpoch) {
      clearAllSupabaseAuthStorage();
    }
  };

  const p = runSignOut().finally(() => {
    if (pendingSignOutPromise === p) {
      pendingSignOutPromise = null;
    }
  });
  pendingSignOutPromise = p;
  await p;
}

// Deduplicate concurrent full fetches so login + mount + realtime don't spam parallel queries
const inFlightFetchMap = new Map<string, Promise<any>>();

function isOptionalTableError(err: { message?: string } | null | undefined): boolean {
  if (!err?.message) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('permission denied') ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export async function fetchAllSupabaseData(
  config: SupabaseConfig,
  userId?: string,
  businessIdOverride?: string,
  forceRefresh = false
): Promise<{
  products: Product[];
  invoices: SaleInvoice[];
  customers: Customer[];
  salesmen: Salesman[];
  expenses: Expense[];
  stockInvoices: StockInvoice[];
  cashTransactions: CashTransaction[];
  cashTables?: string[];
  cashBalanceFromDb?: number;
  shopSettings: ShopSettings | null;
  businessId?: string;
  warnings: string[];
  missingOptionalTables: string[];
  authFailed?: boolean;
  noAuthSession?: boolean;
  needsSalesmanSqlSetup?: boolean;
  salesmanPermissions?: Partial<SalesmanPermissions>;
  failedTables?: {
    products?: boolean;
    sales?: boolean;
    customers?: boolean;
    salesmen?: boolean;
    expenses?: boolean;
    stockInvoices?: boolean;
  };
}> {
  const fetchEpoch = authEpoch;
  loadMissingTablesForProject(config.projectUrl);
  // Deduplicate strictly by project + userId so quickSession -> hydrated.session never spawns duplicate parallel storms
  const dedupeKey = `${config.projectUrl}::${userId || ''}`;
  if (!forceRefresh) {
    const activePromise = inFlightFetchMap.get(dedupeKey);
    if (activePromise) return activePromise;
  }

  const execPromise = (async () => {
    const client = getSupabaseClient(config);
    if (!client) throw new Error('Supabase client is not configured.');

    // Strictly verify the actual authenticated Supabase Auth user ID (generous 10s cap for slow networks)
    let authUid: string | null = null;
    let sessAccessToken: string | undefined;
    let sessionMetaBiz: string | null = null;
    const readSessionOnce = async () => {
      const sessRes = await withTimeoutFallback<any>(
        client.auth.getSession(),
        10000,
        { data: { session: null } }
      );
      const sessObj = sessRes.data?.session;
      const sessUser = sessObj?.user;
      if (sessUser?.id && isUuid(sessUser.id)) {
        authUid = sessUser.id;
        if (typeof sessObj?.access_token === 'string' && sessObj.access_token.trim()) {
          sessAccessToken = sessObj.access_token.trim();
        }
        const metaBiz =
          sessUser.user_metadata?.business_id ??
          sessUser.user_metadata?.businessId ??
          sessUser.user_metadata?.shop_id;
        if (isUuid(metaBiz)) sessionMetaBiz = String(metaBiz).trim();
      }
    };
    try {
      await readSessionOnce();
      // Brief retry if storage flush from an immediate sign-in hasn't settled yet
      if (!authUid && userId && isUuid(userId)) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        await readSessionOnce();
      }
      if (!authUid && (!userId || !isUuid(userId))) {
        const userRes = await withTimeoutFallback<any>(
          client.auth.getUser(),
          2500,
          { data: { user: null } }
        );
        if (userRes.data?.user?.id && isUuid(userRes.data.user.id)) {
          authUid = userRes.data.user.id;
        }
      }
    } catch {
      // ignore network error; fall through to fail-closed check below
    }

    const effectiveUserId = authUid || (userId && isUuid(userId) ? userId.trim() : null);

    // Fail closed: never read any database records without a verified user ID
    if (!effectiveUserId) {
      return {
        products: [],
        invoices: [],
        customers: [],
        salesmen: [],
        expenses: [],
        stockInvoices: [],
        cashTransactions: [],
        shopSettings: null,
        warnings: ['Please sign in with your account to view your business data.'],
        missingOptionalTables: [],
        authFailed: true,
        noAuthSession: true,
      };
    }

    // Abort silently without mutating caches if auth changed mid-flight (logout or account switch)
    if (fetchEpoch !== authEpoch) {
      return {
        products: [],
        invoices: [],
        customers: [],
        salesmen: [],
        expenses: [],
        stockInvoices: [],
        cashTransactions: [],
        shopSettings: null,
        warnings: [],
        missingOptionalTables: [],
        authFailed: true,
      };
    }

    // Clear tenant caches immediately when switching accounts
    if (lastAuthenticatedUserId && lastAuthenticatedUserId !== effectiveUserId) {
      clearSupabaseTenantCache();
    }
    lastAuthenticatedUserId = effectiveUserId;

    if (businessIdOverride && isUuid(businessIdOverride)) {
      setResolvedBusinessId(businessIdOverride);
    } else if (sessionMetaBiz && !resolvedBusinessIdCache) {
      setResolvedBusinessId(sessionMetaBiz);
    }

    const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
    const expensesTable = m.expenses || 'expenses';
    const stockInvoicesTable = m.stockInvoices || 'stock_invoices';

    // Use already-known business_id immediately (zero extra blocking HTTP roundtrips before data load)
    let discoveredBusinessId: string | null = isUuid(businessIdOverride)
      ? businessIdOverride.trim()
      : resolvedBusinessIdCache || sessionMetaBiz || null;

    // Kick off authenticated schema discovery IN PARALLEL (never blocks the 7 primary table queries)
    if (sessAccessToken && !schemaHasAuthenticatedSnapshot) {
      void ensureSchemaDiscovered(config, sessAccessToken);
    }

    const bizDiscoveryTables = !discoveredBusinessId
      ? ['businesses', 'business_members', 'profiles', 'shops'].filter(
          (tbl) => tbl.toLowerCase() !== m.shopSettings.toLowerCase() && canQueryTable(tbl)
        )
      : [];

    const timeoutTableRes = { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } };
    const emptyRes: { data: any[] | null; error: any } = { data: [], error: null };
    let prodRes: { data: any[] | null; error: any } = emptyRes;
    let saleRes: { data: any[] | null; error: any } = emptyRes;
    let custRes: { data: any[] | null; error: any } = emptyRes;
    let stockInvRes: { data: any[] | null; error: any } = emptyRes;
    let smRes: { data: any[] | null; error: any } = emptyRes;
    let shopRes: { data: any[] | null; error: any } = emptyRes;
    let expRes: { data: any[] | null; error: any } = emptyRes;
    let bizDiscoveryResults: Array<{ tbl: string; rows: any[] }> = [];
    let needsSalesmanSqlSetup = false;
    let salesmanRpcPerms: Partial<SalesmanPermissions> | undefined;
    let salesmanRpcShopFallback: ShopSettings | null = null;

    let fetchedViaSalesmanRpc = false;
    if (!authUid && activeSalesmanSessionToken) {
      try {
        const smFetch = await withTimeoutFallback<any>(
          Promise.resolve(
            client.rpc('hisabnexa_salesman_fetch_data', { p_token: activeSalesmanSessionToken })
          ),
          20000,
          { data: null, error: { message: 'timeout', code: 'TIMEOUT' } }
        );
        if (!smFetch.error && smFetch.data && smFetch.data.ok === true) {
          fetchedViaSalesmanRpc = true;
          const d = smFetch.data as any;
          if (d.business_id && isUuid(d.business_id)) {
            discoveredBusinessId = String(d.business_id).trim();
            setResolvedBusinessId(discoveredBusinessId);
          }
          prodRes = { data: Array.isArray(d.products) ? d.products : [], error: null };
          saleRes = { data: Array.isArray(d.sales) ? d.sales : [], error: null };
          custRes = { data: Array.isArray(d.customers) ? d.customers : [], error: null };
          stockInvRes = { data: Array.isArray(d.stock_invoices) ? d.stock_invoices : [], error: null };
          expRes = { data: Array.isArray(d.expenses) ? d.expenses : [], error: null };
          smRes = { data: [], error: null };
          const rpcShopRows = Array.isArray(d.shop_settings) ? d.shop_settings : [];
          shopRes = { data: rpcShopRows, error: null };
          const rShopName = String(d.shop_name || '').trim();
          const rShopPhone = String(d.shop_phone || d.owner_phone || '').trim();
          const rShopAddr = String(d.shop_address || '').trim();
          const rShopLogo = String(d.shop_logo_url || '').trim();
          if (rShopName || rShopPhone || rShopAddr || rShopLogo) {
            salesmanRpcShopFallback = {
              shopName: rShopName && !isPlaceholderShopLabel(rShopName) ? rShopName : '',
              phone: rShopPhone,
              address: rShopAddr,
              brandAppName: '',
              logoText: rShopName && !isPlaceholderShopLabel(rShopName) ? rShopName.charAt(0).toUpperCase() : '',
              logoUrl: rShopLogo,
              currencySymbol: '৳',
              lowStockDefault: 5,
            };
          }
          if (d.salesman && typeof d.salesman === 'object') {
            const normSm = normalizeSalesmanRow(d.salesman);
            salesmanRpcPerms = normSm.permissions;
          }
        } else if (smFetch.error) {
          const msg = String(smFetch.error.message || '').toLowerCase();
          if (msg.includes('could not find') || msg.includes('does not exist') || smFetch.error.code === 'PGRST202') {
            needsSalesmanSqlSetup = true;
          }
        }
      } catch {
        needsSalesmanSqlSetup = true;
      }
    } else if (!authUid && !activeSalesmanSessionToken) {
      needsSalesmanSqlSetup = true;
    }

    if (!fetchedViaSalesmanRpc) {
      // Run all 7 primary tables + business_id discovery in ONE parallel wave so dashboard data
      // returns in a single round-trip latency window over HTTP/2 instead of 3 sequential waves.
      const bizDiscoveryPromise =
        bizDiscoveryTables.length > 0
          ? withTimeoutFallback(
              Promise.all(
                bizDiscoveryTables.map(async (tbl) => ({
                  tbl,
                  rows: await safeQueryScopedRows(
                    client,
                    tbl,
                    [
                      { col: 'user_id', val: effectiveUserId },
                      { col: 'owner_id', val: effectiveUserId },
                      { col: 'id', val: effectiveUserId },
                    ],
                    5
                  ),
                }))
              ),
              2500,
              [] as Array<{ tbl: string; rows: any[] }>
            )
          : Promise.resolve([] as Array<{ tbl: string; rows: any[] }>);

      [prodRes, saleRes, custRes, stockInvRes, smRes, shopRes, expRes, bizDiscoveryResults] =
        await Promise.all([
          safeSelectAll(client, m.products, effectiveUserId, discoveredBusinessId, false, 25000),
          safeSelectAll(client, m.sales, effectiveUserId, discoveredBusinessId, false, 25000),
          safeSelectAll(client, m.customers, effectiveUserId, discoveredBusinessId, false, 15000),
          safeSelectAll(client, stockInvoicesTable, effectiveUserId, discoveredBusinessId, false, 15000),
          safeSelectAll(client, m.salesmen, effectiveUserId, discoveredBusinessId, false, 12000, 1000, true),
          safeSelectAll(client, m.shopSettings, effectiveUserId, discoveredBusinessId, false, 12000, 1000, true),
          safeSelectAll(client, expensesTable, effectiveUserId, discoveredBusinessId, false, 12000),
          bizDiscoveryPromise,
        ]);
    }

    // Single clean retry with smaller batch ONLY for timed-out core tables (previous sockets are already aborted)
    if (prodRes.error?.code === 'TIMEOUT' || saleRes.error?.code === 'TIMEOUT') {
      const [retryProd, retrySale] = await Promise.all([
        prodRes.error?.code === 'TIMEOUT'
          ? withTimeoutFallback(
              safeSelectAll(client, m.products, effectiveUserId, discoveredBusinessId, false, 20000, 250, true),
              21000,
              timeoutTableRes
            )
          : Promise.resolve(prodRes),
        saleRes.error?.code === 'TIMEOUT'
          ? withTimeoutFallback(
              safeSelectAll(client, m.sales, effectiveUserId, discoveredBusinessId, false, 20000, 250, true),
              21000,
              timeoutTableRes
            )
          : Promise.resolve(saleRes),
      ]);
      prodRes = retryProd;
      saleRes = retrySale;
    }

    const coreTimedOut =
      prodRes.error?.code === 'TIMEOUT' && saleRes.error?.code === 'TIMEOUT';

    const shouldFetchBizParallel = bizDiscoveryTables.some(
      (t) => t.toLowerCase() === 'businesses'
    );

    const cacheRowsCols = (tableName: string, rows: any[] | null | undefined) => {
      if (!rows || rows.length === 0) return;
      const existingSet = discoveredColumnsCache.get(tableName);
      if (!existingSet || existingSet.size === 0) {
        discoveredColumnsCache.set(tableName, new Set(Object.keys(rows[0])));
      } else {
        Object.keys(rows[0]).forEach((k) => existingSet.add(k));
      }
      let colSamples = discoveredConstraintSamplesCache.get(tableName);
      if (!colSamples) {
        colSamples = new Map<string, string[]>();
        discoveredConstraintSamplesCache.set(tableName, colSamples);
      }
      for (const r of rows.slice(0, 30)) {
        for (const col of ['payment_method', 'payment_type', 'category', 'payment_status', 'status']) {
          const val = r?.[col];
          if (typeof val === 'string' && val.trim()) {
            const trimmed = val.trim();
            const list = colSamples.get(col) || [];
            if (!list.includes(trimmed)) {
              list.push(trimmed);
              colSamples.set(col, list);
            }
            if (col === 'payment_method' && !discoveredPaymentStyleCache.has(tableName)) {
              if (trimmed === trimmed.toLowerCase()) discoveredPaymentStyleCache.set(tableName, 'lower');
              else if (trimmed === trimmed.toUpperCase()) discoveredPaymentStyleCache.set(tableName, 'upper');
              else discoveredPaymentStyleCache.set(tableName, 'title');
            }
          }
        }
      }
    };
    cacheRowsCols(m.products, prodRes.data);
    cacheRowsCols(m.sales, saleRes.data);
    cacheRowsCols(m.customers, custRes.data);
    cacheRowsCols(m.salesmen, smRes.data);
    cacheRowsCols(m.shopSettings, shopRes.data);
    cacheRowsCols(expensesTable, expRes.data);
    cacheRowsCols(stockInvoicesTable, stockInvRes.data);

    // Capture tenant IDs strictly from rows verified to belong to effectiveUserId
    const initialBizId = discoveredBusinessId;
    const initialShopId = resolvedTenantIdsCache.shop_id || null;
    const initialStoreId = resolvedTenantIdsCache.store_id || null;
    const scanOwnedRowsForBiz = (rows: any[] | null | undefined, tblName: string | undefined) => {
      if (!rows) return;
      const tblLow = (tblName || '').toLowerCase();
      for (const r of rows) {
        const ownerCandidates = [
          r.user_id,
          r.owner_id,
          r.uid,
          r.created_by,
          r.merchant_id,
          r.auth_id,
          r.auth_user_id,
          r.profile_id,
        ].filter((v) => v !== undefined && v !== null && String(v).trim() !== '');
        const isSelfIdRow =
          ['profiles', 'user_profiles', 'users', 'app_users', 'owners', 'accounts'].includes(tblLow) &&
          r.id !== undefined &&
          String(r.id).trim().toLowerCase() === effectiveUserId.toLowerCase();
        const matchesUser =
          isSelfIdRow ||
          ownerCandidates.some(
            (v) => String(v).trim().toLowerCase() === effectiveUserId.toLowerCase()
          );
        if (!matchesUser) continue;
        captureTenantIdsFromRow(r, tblName, effectiveUserId);
        if (!discoveredBusinessId) {
          const found = extractBusinessIdFromRow(r, tblName);
          if (found) {
            discoveredBusinessId = found;
            setResolvedBusinessId(found);
          }
        }
      }
    };

    for (const entry of bizDiscoveryResults) {
      scanOwnedRowsForBiz(entry.rows, entry.tbl);
    }
    scanOwnedRowsForBiz(prodRes.data, m.products);
    scanOwnedRowsForBiz(saleRes.data, m.sales);
    scanOwnedRowsForBiz(shopRes.data, m.shopSettings);
    scanOwnedRowsForBiz(custRes.data, m.customers);
    scanOwnedRowsForBiz(smRes.data, m.salesmen);
    scanOwnedRowsForBiz(expRes.data, expensesTable);
    scanOwnedRowsForBiz(stockInvRes.data, stockInvoicesTable);

    const discoveredNewTenantId =
      (!initialBizId && Boolean(discoveredBusinessId)) ||
      (!initialShopId && Boolean(resolvedTenantIdsCache.shop_id)) ||
      (!initialStoreId && Boolean(resolvedTenantIdsCache.store_id));

    // If a new business_id / shop_id / store_id was discovered from the user's own rows after the
    // initial query, re-fetch ALL non-timed-out core tables and MERGE unique rows by id (never skip
    // tables that already returned 1+ web rows, and never discard already-loaded rows).
    if (discoveredNewTenantId && !coreTimedOut && !fetchedViaSalesmanRpc) {
      const mergeResRows = (
        prev: { data: any[] | null; error: any },
        next: { data: any[] | null; error: any },
        tblName: string
      ) => {
        if (next.error || !next.data || next.data.length === 0) return prev;
        cacheRowsCols(tblName, next.data);
        const base = !prev.error && prev.data ? prev.data : [];
        if (base.length === 0) return next;
        const merged: any[] = [];
        const seenIds = new Set<string>();
        for (const row of base) {
          const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
          if (rid) {
            if (seenIds.has(rid)) continue;
            seenIds.add(rid);
          }
          merged.push(row);
        }
        for (const row of next.data) {
          const rid = row?.id !== undefined && row?.id !== null ? String(row.id) : '';
          if (rid) {
            if (seenIds.has(rid)) continue;
            seenIds.add(rid);
          }
          merged.push(row);
        }
        return { data: merged, error: null };
      };
      const refetchTargets: Array<{
        key: 'prod' | 'sale' | 'cust' | 'sm' | 'shop' | 'exp' | 'stockInv';
        tbl: string;
      }> = [];
      const shouldRefetchForTenant = (tbl: string, prevErr: any) => {
        if (prevErr?.code === 'TIMEOUT') return false;
        const c = discoveredColumnsCache.get(tbl);
        if (!c || c.size === 0) return true;
        return c.has('business_id') || c.has('shop_id') || c.has('store_id');
      };
      if (shouldRefetchForTenant(m.products, prodRes.error)) refetchTargets.push({ key: 'prod', tbl: m.products });
      if (shouldRefetchForTenant(m.sales, saleRes.error)) refetchTargets.push({ key: 'sale', tbl: m.sales });
      if (shouldRefetchForTenant(m.customers, custRes.error)) refetchTargets.push({ key: 'cust', tbl: m.customers });
      if (shouldRefetchForTenant(stockInvoicesTable, stockInvRes.error)) refetchTargets.push({ key: 'stockInv', tbl: stockInvoicesTable });
      if (shouldRefetchForTenant(m.salesmen, smRes.error)) refetchTargets.push({ key: 'sm', tbl: m.salesmen });
      if (shouldRefetchForTenant(m.shopSettings, shopRes.error)) refetchTargets.push({ key: 'shop', tbl: m.shopSettings });
      if (shouldRefetchForTenant(expensesTable, expRes.error)) refetchTargets.push({ key: 'exp', tbl: expensesTable });

      const newTenantPairs: Array<{ col: 'business_id' | 'shop_id' | 'store_id'; val: string }> = [];
      if (!initialBizId && discoveredBusinessId && isUuid(discoveredBusinessId)) {
        newTenantPairs.push({ col: 'business_id', val: discoveredBusinessId.trim() });
      }
      if (!initialShopId && resolvedTenantIdsCache.shop_id && isUuid(resolvedTenantIdsCache.shop_id)) {
        newTenantPairs.push({ col: 'shop_id', val: resolvedTenantIdsCache.shop_id.trim() });
      }
      if (!initialStoreId && resolvedTenantIdsCache.store_id && isUuid(resolvedTenantIdsCache.store_id)) {
        newTenantPairs.push({ col: 'store_id', val: resolvedTenantIdsCache.store_id.trim() });
      }

      const fetchByNewTenantCols = async (tbl: string): Promise<{ data: any[] | null; error: any }> => {
        const colsForTbl = discoveredColumnsCache.get(tbl);
        const missingForTbl = missingColumnsCache.get(tbl);
        const applicable = newTenantPairs.filter(
          (p) =>
            !missingForTbl?.has(p.col) &&
            (!colsForTbl || colsForTbl.size === 0 || colsForTbl.has(p.col))
        );
        if (applicable.length === 0) return { data: [], error: null };
        let combined: any[] = [];
        for (const pair of applicable) {
          const r = await withTimeoutFallback<any>(
            Promise.resolve(client.from(tbl).select('*').eq(pair.col, pair.val).range(0, 999)),
            8000,
            { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } }
          );
          if (r.error) {
            const mc = extractMissingColumnFromError(r.error.message || '');
            if (mc) rememberMissingColumn(tbl, mc);
            continue;
          }
          if (Array.isArray(r.data) && r.data.length > 0) {
            combined = mergeResRows({ data: combined, error: null }, { data: r.data, error: null }, tbl).data || combined;
          }
        }
        return { data: combined, error: null };
      };

      for (let i = 0; i < refetchTargets.length; i += 4) {
        const chunk = refetchTargets.slice(i, i + 4);
        const results = await Promise.all(chunk.map((t) => fetchByNewTenantCols(t.tbl)));
        chunk.forEach((t, idx) => {
          const next = results[idx];
          if (t.key === 'prod') prodRes = mergeResRows(prodRes, next, t.tbl);
          else if (t.key === 'sale') saleRes = mergeResRows(saleRes, next, t.tbl);
          else if (t.key === 'cust') custRes = mergeResRows(custRes, next, t.tbl);
          else if (t.key === 'stockInv') stockInvRes = mergeResRows(stockInvRes, next, t.tbl);
          else if (t.key === 'sm') smRes = mergeResRows(smRes, next, t.tbl);
          else if (t.key === 'shop') shopRes = mergeResRows(shopRes, next, t.tbl);
          else if (t.key === 'exp') expRes = mergeResRows(expRes, next, t.tbl);
        });
      }
    }

    const errors: string[] = [];
    const missingOptionalTables: string[] = [];
    if (prodRes.error) errors.push(`${m.products}: ${prodRes.error.message}`);
    if (saleRes.error) errors.push(`${m.sales}: ${saleRes.error.message}`);
    if (custRes.error) errors.push(`${m.customers}: ${custRes.error.message}`);
    if (smRes.error && !isOptionalTableError(smRes.error)) {
      errors.push(`${m.salesmen}: ${smRes.error.message}`);
    }
    if (expRes.error) {
      if (isOptionalTableError(expRes.error)) missingOptionalTables.push(expensesTable);
      else errors.push(`${expensesTable}: ${expRes.error.message}`);
    }
    if (stockInvRes.error) {
      if (isOptionalTableError(stockInvRes.error)) missingOptionalTables.push(stockInvoicesTable);
      else errors.push(`${stockInvoicesTable}: ${stockInvRes.error.message}`);
    }

    // Verified tenant IDs strictly belonging to this authenticated user
    // (deliberately excludes broad company_id / tenant_id so shared IDs can never leak across accounts)
    const verifiedTenantIds = new Set<string>();
    if (effectiveUserId) verifiedTenantIds.add(effectiveUserId.toLowerCase());
    if (discoveredBusinessId) verifiedTenantIds.add(discoveredBusinessId.toLowerCase());
    if (resolvedTenantIdsCache.business_id) {
      verifiedTenantIds.add(resolvedTenantIdsCache.business_id.toLowerCase());
    }
    if (resolvedTenantIdsCache.shop_id) {
      verifiedTenantIds.add(resolvedTenantIdsCache.shop_id.toLowerCase());
    }
    if (resolvedTenantIdsCache.store_id) {
      verifiedTenantIds.add(resolvedTenantIdsCache.store_id.toLowerCase());
    }

    // STRICT FAIL-CLOSED ownership filter (defense-in-depth alongside Supabase RLS)
    // 1. If ANY owner column (user_id, owner_id, uid, created_by, merchant_id) is set on a row,
    //    it MUST match the logged-in user — never fall through to business_id/shop_id!
    // 2. Only if NO owner column is populated at all, match strictly against this user's verified
    //    business_id / shop_id / store_id.
    const filterByUser = (rows: any[], tableName?: string) => {
      if (verifiedTenantIds.size === 0) return [];
      const effLower = effectiveUserId.toLowerCase();
      const tableCols = tableName ? discoveredColumnsCache.get(tableName) : undefined;
      const filtered = rows.filter((r) => {
        if (!r || typeof r !== 'object') return false;
        const strongOwnerVals = [
          r.user_id,
          r.owner_id,
          r.uid,
          r.merchant_id,
          r.auth_id,
          r.auth_user_id,
          r.profile_id,
          r.account_id,
          r.seller_id,
        ]
          .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
          .map((v) => String(v).trim().toLowerCase());
        if (strongOwnerVals.length > 0) {
          return strongOwnerVals.includes(effLower);
        }
        const tenantVals = [
          r.business_id,
          r.businessId,
          r.shop_id,
          r.shopId,
          r.store_id,
          r.storeId,
        ]
          .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
          .map((v) => String(v).trim().toLowerCase());
        if (tenantVals.some((v) => verifiedTenantIds.has(v))) {
          return true;
        }
        if (r.created_by !== undefined && r.created_by !== null && String(r.created_by).trim() !== '') {
          return String(r.created_by).trim().toLowerCase() === effLower;
        }
        return false;
      });
      if (
        tableName &&
        rows.length > 0 &&
        filtered.length === 0 &&
        (!tableCols ||
          (!tableCols.has('user_id') &&
            !tableCols.has('owner_id') &&
            !tableCols.has('business_id') &&
            !tableCols.has('shop_id') &&
            !tableCols.has('store_id')))
      ) {
        errors.push(
          `${tableName} has records without a user_id ownership column; run the RLS migration SQL.`
        );
      }
      return filtered;
    };

    // Alternate mobile table fallback if primary table returned 0 owned rows or does not exist
    const tryAlternateTable = async <T extends { data: any[] | null; error: any }>(
      currentRes: T,
      primaryTable: string,
      alternates: string[]
    ): Promise<{ res: T; table: string }> => {
      if (currentRes.error?.code === 'TIMEOUT') {
        return { res: currentRes, table: primaryTable };
      }
      if (
        !currentRes.error &&
        currentRes.data &&
        filterByUser(currentRes.data, primaryTable).length > 0
      ) {
        return { res: currentRes, table: primaryTable };
      }
      for (const alt of alternates) {
        if (alt.toLowerCase() === primaryTable.toLowerCase()) continue;
        if (discoveredTablesListCache.size > 0 && !discoveredTablesListCache.has(alt)) continue;
        const altRes = await safeSelectAll(client, alt, effectiveUserId, discoveredBusinessId);
        if (
          !altRes.error &&
          altRes.data &&
          filterByUser(altRes.data, alt).length > 0
        ) {
          cacheRowsCols(alt, altRes.data);
          return { res: altRes as unknown as T, table: alt };
        }
      }
      return { res: currentRes, table: primaryTable };
    };

    const isPurchaseStockRow = (row: Record<string, any>, tblName: string) => {
      if (row.is_deleted === true || row.deleted === true || Boolean(row.deleted_at)) return false;
      if (row.is_active === false || row.active === false) return false;
      const statusLower = String(row.status ?? '').trim().toLowerCase();
      if (
        statusLower === 'deleted' ||
        statusLower === 'archived' ||
        statusLower === 'inactive' ||
        statusLower === 'cancelled' ||
        statusLower === 'canceled' ||
        statusLower === 'void' ||
        statusLower === 'voided' ||
        statusLower === 'rejected'
      ) {
        return false;
      }
      const tbl = tblName.trim().toLowerCase();
      const isLedgerTable =
        tbl === 'stock_transactions' ||
        tbl === 'stock_history' ||
        tbl === 'stock_logs' ||
        tbl === 'stock_movements' ||
        tbl === 'inventory_logs' ||
        tbl === 'inventory_transactions' ||
        tbl === 'stock_ledger';
      if (!isLedgerTable) return true;
      const typeStr = String(
        row.type ??
          row.transaction_type ??
          row.movement_type ??
          row.action ??
          row.direction ??
          row.entry_type ??
          ''
      )
        .trim()
        .toLowerCase();
      if (
        /(^|[_\-\s])(out|sale|sold|sell|deduct|remove|decrease|minus|delete|damage|lost|return_out|transfer_out|adjustment_out)([_\-\s]|$)/.test(
          typeStr
        )
      ) {
        return false;
      }
      const rawQty = parseNumericQty(
        row.qty ??
          row.quantity ??
          row.change_qty ??
          row.qty_change ??
          row.stock_change ??
          row.added_qty
      );
      if (rawQty !== null && rawQty < 0) return false;
      return true;
    };

    const hasPrimarySalesRows = Boolean(!saleRes.error && saleRes.data && saleRes.data.length > 0);
    const hasPrimaryStockInvRows = Boolean(!stockInvRes.error && stockInvRes.data && stockInvRes.data.length > 0);
    const extraSalesTables = (
      schemaHasAuthenticatedSnapshot || !hasPrimarySalesRows
        ? [
            'sales',
            'invoices',
            'orders',
            'sale_invoices',
            'sales_invoices',
            'pos_sales',
            'bills',
          ]
        : []
    ).filter((tbl) => tbl.toLowerCase() !== m.sales.toLowerCase() && canQueryTable(tbl));
    const primaryPurchaseTables = Array.from(
      new Set([
        stockInvoicesTable,
        'stock_invoices',
        'purchases',
        'stock_purchases',
        'purchase_invoices',
        'purchase_orders',
        'stock_entries',
      ])
    ).filter(
      (tbl) => tbl.toLowerCase() === stockInvoicesTable.toLowerCase() || canQueryTable(tbl)
    );
    const extraPrimaryTables =
      schemaHasAuthenticatedSnapshot || !hasPrimaryStockInvRows
        ? primaryPurchaseTables.filter(
            (t) => t.toLowerCase() !== stockInvoicesTable.toLowerCase()
          )
        : [];
    const ledgerPurchaseTables =
      schemaHasAuthenticatedSnapshot || !hasPrimaryStockInvRows
        ? ['stock_in', 'stock_transactions'].filter(
            (tbl) =>
              !primaryPurchaseTables.some((p) => p.toLowerCase() === tbl.toLowerCase()) &&
              canQueryTable(tbl)
          )
        : [];

    const emptyTableRes = { data: [] as any[], error: null as any };
    // Skip extra fallback/alternate table probes when core tables already timed out on a slow network
    const [altProd, altCust, altExp, extraSaleResults, extraPrimaryRes, ledgerResults] = coreTimedOut
      ? [
          { res: prodRes, table: m.products },
          { res: custRes, table: m.customers },
          { res: expRes, table: expensesTable },
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>,
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>,
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>,
        ]
      : await Promise.all([
        withTimeoutFallback(
          tryAlternateTable(prodRes, m.products, ['product', 'items', 'inventory']),
          3000,
          { res: prodRes, table: m.products }
        ),
        withTimeoutFallback(
          tryAlternateTable(custRes, m.customers, ['clients', 'parties', 'customer']),
          3000,
          { res: custRes, table: m.customers }
        ),
        withTimeoutFallback(
          tryAlternateTable(expRes, expensesTable, ['expense', 'costs']),
          3000,
          { res: expRes, table: expensesTable }
        ),
        withTimeoutFallback(
          Promise.all(
            extraSalesTables.map(async (tbl) => ({
              tbl,
              res: await withTimeoutFallback(
                safeSelectAll(client, tbl, effectiveUserId, discoveredBusinessId, false, 3500, 1000, true),
                3800,
                emptyTableRes
              ),
            }))
          ),
          4200,
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>
        ),
        withTimeoutFallback(
          Promise.all(
            extraPrimaryTables.map(async (tbl) => ({
              tbl,
              res: await withTimeoutFallback(
                safeSelectAll(client, tbl, effectiveUserId, discoveredBusinessId, false, 5000, 1000, true),
                5500,
                emptyTableRes
              ),
            }))
          ),
          6000,
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>
        ),
        withTimeoutFallback(
          Promise.all(
            ledgerPurchaseTables.map(async (tbl) => ({
              tbl,
              res: await withTimeoutFallback(
                safeSelectAll(client, tbl, effectiveUserId, discoveredBusinessId, false, 5000, 1000, true),
                5500,
                emptyTableRes
              ),
            }))
          ),
          6000,
          [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>
        ),
      ]);

    prodRes = altProd.res;
    const effectiveProductsTable = altProd.table;
    custRes = altCust.res;
    const effectiveCustomersTable = altCust.table;
    expRes = altExp.res;
    const effectiveExpensesTable = altExp.table;
    if (!expRes.error) {
      const idx = missingOptionalTables.indexOf(expensesTable);
      if (idx !== -1) missingOptionalTables.splice(idx, 1);
    }

    // Discover and fetch mobile-app cash / bank deposit / withdrawal tables (non-blocking)
    const excludedCashTables = new Set(
      [
        m.products,
        m.sales,
        m.customers,
        m.salesmen,
        m.shopSettings,
        expensesTable,
        stockInvoicesTable,
        'stock_transactions',
        'stock_entries',
        'stock_in',
        'stock_ledger',
        'stock_purchases',
        'purchases',
        'purchase_invoices',
        'purchase_orders',
        'web_qr_sessions',
      ].map((t) => String(t || '').toLowerCase())
    );
    const discoveredCashCandidates = Array.from(discoveredTablesListCache).filter((tbl) => {
      const low = tbl.toLowerCase();
      if (excludedCashTables.has(low)) return false;
      return /(cash|deposit|withdraw|bank_transfer|money_transfer|cashbook|cash_book)/.test(low);
    });
    const cashCandidateTables = Array.from(
      new Set(
        schemaHasAuthenticatedSnapshot && discoveredCashCandidates.length > 0
          ? discoveredCashCandidates
          : ['cash_transactions', 'cash_accounts', 'cash_deposits', 'cash_withdrawals']
      )
    ).filter((tbl) => !excludedCashTables.has(tbl.toLowerCase()) && canQueryTable(tbl));

    const cashTableResults =
      !coreTimedOut && cashCandidateTables.length > 0
        ? await withTimeoutFallback(
            Promise.all(
              cashCandidateTables.map(async (tbl) => ({
                tbl,
                res: await withTimeoutFallback(
                  safeSelectAll(client, tbl, effectiveUserId, discoveredBusinessId, false, 4500, 1000, true),
                  5000,
                  emptyTableRes
                ),
              }))
            ),
            6000,
            [] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>
          )
        : ([] as Array<{ tbl: string; res: { data: any[] | null; error: any } }>);

    const activeCashTables: string[] = [];
    const fetchedCashTransactions: CashTransaction[] = [];
    let cashBalanceFromDb: number | undefined;
    for (const { tbl, res } of cashTableResults) {
      if (res.error || !res.data || res.data.length === 0) continue;
      activeCashTables.push(tbl);
      cacheRowsCols(tbl, res.data);
      const ownedRows = filterByUser(res.data, tbl);
      const isAccountBalanceTable = /(cash_account|cash_box)/.test(tbl.toLowerCase());
      ownedRows.forEach((r) => {
        if (isAccountBalanceTable && cashBalanceFromDb === undefined) {
          const bal = extractDbCashBalanceFromRow(r);
          if (bal !== undefined) cashBalanceFromDb = bal;
        }
        const tx = normalizeCashTransactionRow(r, tbl);
        if (tx) fetchedCashTransactions.push(tx);
      });
    }

    const isGenericInvoiceNo = (raw: string) => {
      const v = raw.trim().toLowerCase();
      if (!v || v === '-' || v === 'n/a' || v === 'na' || v === 'none') return true;
      if (/^pur-[a-f0-9]{6}$/i.test(v)) return true;
      if (/^hn-[a-f0-9]{6}$/i.test(v)) return true;
      if (/^(inv|po|pur|bill|sale)?[-_#\s]*\d{1,2}$/i.test(v)) return true;
      return false;
    };

    const isActiveSaleRow = (row: Record<string, any>) => {
      if (row.is_deleted === true || row.deleted === true || Boolean(row.deleted_at)) return false;
      const statusLower = String(row.status ?? '').trim().toLowerCase();
      if (
        statusLower === 'deleted' ||
        statusLower === 'archived' ||
        statusLower === 'cancelled' ||
        statusLower === 'canceled' ||
        statusLower === 'void' ||
        statusLower === 'voided'
      ) {
        return false;
      }
      return true;
    };

    // Collect ALL strictly user-owned sales records across primary & alternate mobile sales tables
    const collectedSalesRows: Array<{ tbl: string; row: Record<string, any> }> = [];
    const seenSaleIds = new Set<string>();
    const seenSaleInvoiceNoTable = new Map<string, string>();
    const addUniqueSalesRows = (rows: any[], tblName: string) => {
      const owned = filterByUser(rows, tblName).filter(isActiveSaleRow);
      const tblLow = tblName.trim().toLowerCase();
      for (const r of owned) {
        const idKey = r.id ? String(r.id).trim().toLowerCase() : '';
        if (idKey && seenSaleIds.has(idKey)) continue;
        const invNoRaw = String(
          r.invoice_no ?? r.invoiceNo ?? r.invoice_number ?? r.memo_no ?? r.bill_no ?? ''
        ).trim();
        const invNoKey = !isGenericInvoiceNo(invNoRaw) ? invNoRaw.toLowerCase() : '';
        const prevInvTbl = invNoKey ? seenSaleInvoiceNoTable.get(invNoKey) : undefined;
        // Dedupe by invoice_no ONLY across DIFFERENT tables — never drop distinct-ID invoices in the same table
        if (prevInvTbl && prevInvTbl !== tblLow) continue;
        if (idKey) seenSaleIds.add(idKey);
        if (invNoKey && !prevInvTbl) seenSaleInvoiceNoTable.set(invNoKey, tblLow);
        collectedSalesRows.push({ tbl: tblName, row: r });
      }
    };

    if (!saleRes.error && saleRes.data) {
      addUniqueSalesRows(saleRes.data, m.sales);
    }
    for (const { tbl, res } of extraSaleResults) {
      if (!res.error && res.data && res.data.length > 0) {
        cacheRowsCols(tbl, res.data);
        addUniqueSalesRows(res.data, tbl);
      }
    }
    const effectiveSalesTable = collectedSalesRows[0]?.tbl || m.sales;

    const collectedPurchaseRows: Array<{ tbl: string; row: Record<string, any> }> = [];
    const seenPurchaseIds = new Map<string, string>();
    const seenPurchaseInvoiceNoTable = new Map<string, string>();
    const primaryPurchaseSignatures = new Set<string>();
    let anyPurchaseTableOk = !stockInvRes.error;

    const addUniquePurchaseRows = (rows: any[], tblName: string, isLedger = false) => {
      const owned = filterByUser(rows, tblName).filter((r) => isPurchaseStockRow(r, tblName));
      const tblLow = tblName.trim().toLowerCase();
      for (const r of owned) {
        const idKey = r.id ? String(r.id).trim().toLowerCase() : '';
        if (idKey && seenPurchaseIds.has(idKey)) continue;
        const refIdKey = String(
          r.stock_invoice_id ??
            r.purchase_invoice_id ??
            r.purchase_order_id ??
            r.stock_entry_id ??
            r.purchase_id ??
            r.reference_id ??
            r.invoice_id ??
            ''
        )
          .trim()
          .toLowerCase();
        const prevRefTbl = refIdKey ? seenPurchaseIds.get(refIdKey) : undefined;
        // Only cross-table ref dedupe when coming from another table / ledger log
        if (prevRefTbl && (isLedger || prevRefTbl !== tblLow)) continue;

        const invNoRaw = String(
          r.invoice_no ??
            r.invoiceNo ??
            r.invoice_number ??
            r.purchase_no ??
            r.purchaseNo ??
            r.bill_no ??
            r.memo_no ??
            r.order_no ??
            ''
        ).trim();
        const invNoKey = !isGenericInvoiceNo(invNoRaw) ? invNoRaw.toLowerCase() : '';
        const prevInvTbl = invNoKey ? seenPurchaseInvoiceNoTable.get(invNoKey) : undefined;
        // Dedupe by invoice_no ONLY across DIFFERENT tables — never drop distinct-ID invoices in the same table
        if (prevInvTbl && prevInvTbl !== tblLow) continue;

        // Avoid double-counting general ledger mirror rows that match an already loaded primary invoice item
        if (isLedger && tblLow !== 'stock_in' && !invNoKey) {
          const pKey = String(r.product_id ?? r.productId ?? r.product_name ?? r.productName ?? '')
            .trim()
            .toLowerCase();
          const dKey = toLocalISODate(r.purchase_date ?? r.entry_date ?? r.stock_date ?? r.date ?? r.created_at);
          const qVal = parseNumericQty(r.qty ?? r.quantity ?? r.change_qty ?? r.added_qty);
          if (pKey && qVal !== null && qVal > 0 && primaryPurchaseSignatures.has(`${pKey}|${dKey}|${roundStockQty(qVal)}`)) {
            continue;
          }
        }

        if (idKey) seenPurchaseIds.set(idKey, tblLow);
        if (invNoKey && !prevInvTbl) seenPurchaseInvoiceNoTable.set(invNoKey, tblLow);
        if (!isLedger) {
          const dKey = toLocalISODate(r.purchase_date ?? r.entry_date ?? r.stock_date ?? r.date ?? r.created_at);
          const rawItems = extractRawPurchaseItems(r);
          if (rawItems.length > 0) {
            rawItems.forEach((it) => {
              const pid = String(it?.product_id ?? it?.productId ?? '').trim().toLowerCase();
              const pname = String(it?.product_name ?? it?.productName ?? it?.name ?? '').trim().toLowerCase();
              const qVal = extractPurchaseQty(it).qty;
              if (pid) primaryPurchaseSignatures.add(`${pid}|${dKey}|${qVal}`);
              if (pname) primaryPurchaseSignatures.add(`${pname}|${dKey}|${qVal}`);
            });
          } else {
            const pid = String(r.product_id ?? r.productId ?? '').trim().toLowerCase();
            const pname = String(r.product_name ?? r.productName ?? r.name ?? '').trim().toLowerCase();
            const qVal = extractPurchaseQty(r).qty;
            if (pid) primaryPurchaseSignatures.add(`${pid}|${dKey}|${qVal}`);
            if (pname) primaryPurchaseSignatures.add(`${pname}|${dKey}|${qVal}`);
          }
        }
        collectedPurchaseRows.push({ tbl: tblName, row: r });
      }
    };

    if (!stockInvRes.error && stockInvRes.data) {
      addUniquePurchaseRows(stockInvRes.data, stockInvoicesTable, false);
    }
    for (const { tbl, res } of extraPrimaryRes) {
      if (!res.error && res.data) {
        anyPurchaseTableOk = true;
        cacheRowsCols(tbl, res.data);
        addUniquePurchaseRows(res.data, tbl, false);
      }
    }
    for (const { tbl, res } of ledgerResults) {
      if (!res.error && res.data && res.data.length > 0) {
        anyPurchaseTableOk = true;
        cacheRowsCols(tbl, res.data);
        addUniquePurchaseRows(res.data, tbl, true);
      }
    }

    if (anyPurchaseTableOk) {
      const idx = missingOptionalTables.indexOf(stockInvoicesTable);
      if (idx !== -1) missingOptionalTables.splice(idx, 1);
    }
    const effectiveStockInvoicesTable =
      collectedPurchaseRows[0]?.tbl || stockInvoicesTable;

    let rawSales = collectedSalesRows.map((entry) => entry.row);
    const ownedSaleIds = rawSales.map((r) => String(r.id || '').trim()).filter(Boolean);
    const ownedSaleUuidIds = ownedSaleIds.filter(isUuid);
    const ownedSaleInvNos = rawSales
      .map((r) => String(r.invoice_no ?? r.invoiceNo ?? r.invoice_number ?? r.memo_no ?? r.bill_no ?? '').trim())
      .filter(Boolean);
    const saleHasItems = (r: any) => {
      const parsed = normalizeSaleRow(r).items;
      return (
        parsed.length > 0 &&
        parsed.some((it) => {
          const low = (it.name || '').trim().toLowerCase();
          return Boolean(
            it.productId ||
              (low &&
                low !== 'item' &&
                low !== 'product' &&
                low !== 'unnamed product' &&
                low !== 'পণ্য' &&
                low !== 'বিক্রিত পণ্য' &&
                low !== 'sold product')
          );
        })
      );
    };
    const needsChildItems = rawSales.some((r) => !saleHasItems(r));
    if (needsChildItems && (ownedSaleIds.length > 0 || ownedSaleInvNos.length > 0)) {
      const ownedSetLower = new Set(ownedSaleIds.map((id) => id.toLowerCase()));
      const saleIdByInvNoLower = new Map<string, string>();
      rawSales.forEach((r) => {
        const invNo = String(r.invoice_no ?? r.invoiceNo ?? r.invoice_number ?? r.memo_no ?? r.bill_no ?? '')
          .trim()
          .toLowerCase();
        if (invNo && r.id) saleIdByInvNoLower.set(invNo, String(r.id).trim().toLowerCase());
      });
      const childCandidates: Array<{ tbl: string; fkCols: string[] }> = [
        { tbl: 'sale_items', fkCols: ['sale_id', 'invoice_id', 'sales_id'] },
        { tbl: 'invoice_items', fkCols: ['invoice_id', 'sale_id'] },
        { tbl: 'order_items', fkCols: ['order_id', 'sale_id'] },
      ].filter((c) => canQueryTable(c.tbl));

      const filterVals =
        ownedSaleUuidIds.length > 0
          ? ownedSaleUuidIds.slice(0, 500)
          : ownedSaleIds.slice(0, 500);

      if (filterVals.length > 0 && childCandidates.length > 0) {
        const childResults = await Promise.all(
          childCandidates.map(async ({ tbl: childTbl, fkCols }) => {
            for (const fkCol of fkCols) {
              const childCols = discoveredColumnsCache.get(childTbl);
              if (childCols && childCols.size > 0 && !childCols.has(fkCol)) continue;
              if (missingColumnsCache.get(childTbl)?.has(fkCol)) continue;
              const childRes = await client.from(childTbl).select('*').in(fkCol, filterVals);
              if (!childRes.error && childRes.data && childRes.data.length > 0) {
                cacheRowsCols(childTbl, childRes.data);
                return { fkCol, rows: childRes.data };
              }
              if (childRes.error) {
                if (isMissingTableError(childRes.error)) {
                  rememberMissingTable(childTbl);
                  return null;
                }
                const missingCol = extractMissingColumnFromError(childRes.error.message || '');
                if (missingCol) {
                  rememberMissingColumn(childTbl, missingCol);
                  continue;
                }
                if ((childRes.error.message || '').toLowerCase().includes('invalid input syntax for type uuid')) {
                  continue;
                }
                return null;
              }
              return null;
            }
            return null;
          })
        );

        const grouped = new Map<string, any[]>();
        for (const entry of childResults) {
          if (!entry) continue;
          const { fkCol, rows } = entry;
          rows.forEach((it: any) => {
            const ownerVals = [it.user_id, it.owner_id, it.uid, it.created_by, it.merchant_id]
              .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
              .map((v) => String(v).trim().toLowerCase());
            if (ownerVals.length > 0 && !ownerVals.includes(effectiveUserId.toLowerCase())) {
              return;
            }
            const rawFk = String(
              it[fkCol] ?? it.sale_id ?? it.sales_id ?? it.invoice_id ?? it.order_id ?? ''
            )
              .trim()
              .toLowerCase();
            const sid = ownedSetLower.has(rawFk) ? rawFk : saleIdByInvNoLower.get(rawFk) || '';
            if (!sid) return;
            const arr = grouped.get(sid) || [];
            arr.push(it);
            grouped.set(sid, arr);
          });
        }
        if (grouped.size > 0) {
          rawSales = rawSales.map((r) => {
            if (saleHasItems(r)) return r;
            const matched = grouped.get(String(r.id || '').trim().toLowerCase());
            return matched && matched.length > 0 ? { ...r, items: matched } : r;
          });
        }
      }
    }

    const filterShopRows = (rows: any[]) => {
      if (verifiedTenantIds.size === 0) return [];
      const effLower = effectiveUserId.toLowerCase();
      return rows.filter((r) => {
        if (!r || typeof r !== 'object') return false;
        const ownerVals = [r.user_id, r.owner_id, r.uid]
          .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
          .map((v) => String(v).trim().toLowerCase());
        if (ownerVals.length > 0) {
          return ownerVals.includes(effLower);
        }
        const vals = [
          r.id,
          r.business_id,
          r.businessId,
          r.shop_id,
          r.shopId,
          r.store_id,
          r.storeId,
        ]
          .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
          .map((v) => String(v).trim().toLowerCase());
        return vals.some((s) => s === effLower || verifiedTenantIds.has(s));
      });
    };

    const collectedShopRows: Array<{ tbl: string; row: Record<string, any> }> = [];
    const primaryShopRows = filterShopRows(shopRes.data || []);
    primaryShopRows.forEach((r) => collectedShopRows.push({ tbl: m.shopSettings, row: r }));
    for (const entry of bizDiscoveryResults) {
      if (entry.rows.length > 0 && ['businesses', 'shops', 'shop_profiles', 'profiles', 'user_profiles'].includes(entry.tbl.toLowerCase())) {
        filterShopRows(entry.rows).forEach((r) => collectedShopRows.push({ tbl: entry.tbl, row: r }));
      }
    }

    const shopCandidates = Array.from(
      new Set(['shop_settings', 'businesses', 'shops', 'profiles'])
    ).filter(
      (tbl) =>
        tbl.toLowerCase() !== m.shopSettings.toLowerCase() &&
        !(shouldFetchBizParallel && tbl.toLowerCase() === 'businesses') &&
        canQueryTable(tbl)
    );

    const hasCompleteShopInfo = () => {
      const merged = collectedShopRows.reduce(
        (acc, { tbl, row }) => {
          const n = normalizeShopSettingsRow(row, tbl);
          return {
            shopName: acc.shopName || n.shopName,
            address: acc.address || n.address,
            phone: acc.phone || n.phone,
            logoUrl: acc.logoUrl || n.logoUrl || '',
          };
        },
        { shopName: '', address: '', phone: '', logoUrl: '' }
      );
      return Boolean(merged.shopName && !isPlaceholderShopLabel(merged.shopName));
    };

    if ((!hasCompleteShopInfo() || !discoveredBusinessId) && shopCandidates.length > 0) {
      const altShopResults = await Promise.all(
        shopCandidates.map(async (altShopTbl) => ({
          altShopTbl,
          altRows: await safeQueryScopedRows(
            client,
            altShopTbl,
            [
              { col: 'user_id', val: effectiveUserId },
              { col: 'owner_id', val: effectiveUserId },
              { col: 'id', val: effectiveUserId },
            ],
            10
          ),
        }))
      );
      for (const { altShopTbl, altRows } of altShopResults) {
        if (altRows.length > 0) {
          const owned = filterShopRows(altRows);
          if (owned.length > 0) {
            captureTenantIdsFromRow(owned[0], altShopTbl, effectiveUserId);
            if (!discoveredBusinessId) {
              const biz = extractBusinessIdFromRow(owned[0], altShopTbl);
              if (biz) {
                discoveredBusinessId = biz;
                setResolvedBusinessId(biz);
              }
            }
            owned.forEach((r) => collectedShopRows.push({ tbl: altShopTbl, row: r }));
          }
        }
      }
    }

    let mergedShopSettings: ShopSettings | null = null;
    if (collectedShopRows.length > 0) {
      mergedShopSettings = collectedShopRows.reduce<ShopSettings>(
        (acc, { tbl, row }) => {
          const n = normalizeShopSettingsRow(row, tbl);
          return {
            shopName: !isPlaceholderShopLabel(acc.shopName)
              ? acc.shopName
              : !isPlaceholderShopLabel(n.shopName)
              ? n.shopName
              : acc.shopName,
            phone: acc.phone || n.phone,
            address: acc.address || n.address,
            brandAppName: '',
            logoText: acc.logoText || n.logoText,
            logoUrl: acc.logoUrl || n.logoUrl || '',
            currencySymbol: acc.currencySymbol || n.currencySymbol || '৳',
            lowStockDefault: acc.lowStockDefault || n.lowStockDefault || 5,
          };
        },
        {
          shopName: '',
          phone: '',
          address: '',
          brandAppName: '',
          logoText: '',
          logoUrl: '',
          currencySymbol: '৳',
          lowStockDefault: 5,
        }
      );
      if (salesmanRpcShopFallback) {
        mergedShopSettings = {
          ...mergedShopSettings,
          shopName: !isPlaceholderShopLabel(mergedShopSettings.shopName)
            ? mergedShopSettings.shopName
            : salesmanRpcShopFallback.shopName,
          phone: mergedShopSettings.phone || salesmanRpcShopFallback.phone,
          address: mergedShopSettings.address || salesmanRpcShopFallback.address,
          logoUrl: mergedShopSettings.logoUrl || salesmanRpcShopFallback.logoUrl || '',
          logoText: mergedShopSettings.logoText || salesmanRpcShopFallback.logoText,
        };
      }
      if (cashBalanceFromDb === undefined) {
        for (const { row } of collectedShopRows) {
          const bal = extractDbCashBalanceFromRow(row);
          if (bal !== undefined) {
            cashBalanceFromDb = bal;
            break;
          }
        }
      }
    }

    const activeProductRows = filterByUser(prodRes.data || [], effectiveProductsTable).filter((r) => {
      if (r.is_deleted === true || r.deleted === true || Boolean(r.deleted_at)) return false;
      if (r.is_active === false || r.active === false) return false;
      const st = String(r.status || '').toLowerCase();
      if (st === 'deleted' || st === 'archived' || st === 'inactive') return false;
      return true;
    });

    const rawProductById = new Map<string, Record<string, any>>();
    activeProductRows.forEach((r) => {
      if (r && r.id !== undefined && r.id !== null) {
        rawProductById.set(String(r.id).trim().toLowerCase(), r);
      }
    });

    let normalizedProducts = activeProductRows.map(normalizeProductRow);

    // Companion variant / color-stock table enrichment — strictly scoped to this user's own products.
    // Query ALL active products against existing companion tables (never skip just because
    // products.color_stocks already has 1 color summing to stockQty — the 1st/missing color
    // may live in a companion table!).
    const ownedProductIds = normalizedProducts.map((p) => p.id).filter(Boolean);
    if (ownedProductIds.length > 0 && !coreTimedOut) {
      const ownedProdSet = new Set(ownedProductIds.map((id) => String(id).trim().toLowerCase()));
      const primaryTableSet = new Set(
        [
          m.products,
          m.sales,
          m.customers,
          m.salesmen,
          m.expenses,
          m.stockInvoices,
          m.shopSettings,
          'sales',
          'invoices',
          'orders',
          'bills',
          'stock_invoices',
          'purchases',
          'purchase_invoices',
          'stock_purchases',
          'purchase_items',
          'stock_purchase_items',
          'expenses',
          'customers',
          'salesmen',
          'shop_settings',
          'profiles',
          'users',
          'businesses',
          'shops',
        ].map((t) => String(t || '').toLowerCase())
      );
      const staticCompanionCandidates = [
        'product_variants',
        'color_variants',
        'product_colors',
        'product_color',
        'color_stocks',
        'color_stock',
        'product_color_stocks',
        'stock_colors',
        'variant_stocks',
        'stock_variants',
        'stocks',
        'product_stocks',
        'stock_items',
        'product_stock_items',
        'stock_entries',
        'stock_details',
        'inventory',
        'product_imeis',
        'product_imei',
        'device_imeis',
        'imeis',
        'product_units',
        'product_serials',
        'product_specs',
        'mobile_specs',
      ];
      const dynamicCompanionCandidates = Array.from(discoveredTablesListCache).filter((tbl) => {
        const low = tbl.toLowerCase();
        if (primaryTableSet.has(low) || /cash_|sale_|invoice_|order_|expense_|customer_/.test(low)) {
          return false;
        }
        return /(variant|color|colour|stock_item|stock_entr|stock_detail|product_stock|product_spec|mobile_spec|inventory|product_unit|product_serial|imei)/i.test(
          low
        );
      });
      const stockTblCandidates = Array.from(
        new Set([...staticCompanionCandidates, ...dynamicCompanionCandidates])
      ).filter((t) => t.toLowerCase() !== m.products.toLowerCase() && canQueryTable(t));

      const idChunks: string[][] = [];
      for (let i = 0; i < ownedProductIds.length; i += 300) {
        idChunks.push(ownedProductIds.slice(i, i + 300));
      }
      const effLower = effectiveUserId.toLowerCase();
      const variantResults = await withTimeoutFallback(
        Promise.all(
          stockTblCandidates.map(async (stTbl) => {
            const cols = discoveredColumnsCache.get(stTbl);
            const preferredFk =
              cols && cols.size > 0
                ? ['product_id', 'productId', 'item_id', 'itemId'].find((c) => cols.has(c))
                : undefined;
            const fkOrder = preferredFk
              ? [preferredFk]
              : ['product_id', 'item_id', 'productId'];
            for (const fkCol of fkOrder) {
              const chunkRows: any[] = [];
              let fatalErr = false;
              let missingColErr = false;
              for (const batch of idChunks) {
                const stRes = await withTimeoutFallback<any>(
                  Promise.resolve(client.from(stTbl).select('*').in(fkCol, batch)),
                  3500,
                  { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } }
                );
                if (!stRes.error) {
                  if (Array.isArray(stRes.data)) chunkRows.push(...stRes.data);
                  continue;
                }
                if (isMissingTableError(stRes.error)) {
                  rememberMissingTable(stTbl);
                  return [] as any[];
                }
                const errMsg = String(stRes.error?.message || '').toLowerCase();
                if (errMsg.includes('does not exist') || errMsg.includes('column')) {
                  missingColErr = true;
                  break;
                }
                fatalErr = true;
                break;
              }
              if (missingColErr) continue;
              if (fatalErr && chunkRows.length === 0) return [] as any[];
              return chunkRows;
            }
            return [] as any[];
          })
        ),
        5000,
        [] as any[][]
      );

      // Aggregate per (table, productId) so a partial 1-color table NEVER shadows a richer 2-color table
      interface TableProductAgg {
        qty: number;
        colorStocks: Record<string, number>;
        colorKeyLookup: Map<string, string>;
        colors: string[];
        colorSet: Set<string>;
      }
      const aggByProdTable = new Map<string, Map<string, TableProductAgg>>();
      const ramRomByProdId = new Map<string, { ram: string; rom: string }>();
      const colorImeisByProdId = new Map<string, Record<string, string[]>>();
      let matchedAny = false;

      for (let tblIdx = 0; tblIdx < variantResults.length; tblIdx++) {
        const rows = variantResults[tblIdx];
        const tblName = stockTblCandidates[tblIdx] || String(tblIdx);
        for (const sr of rows) {
          if (!sr || typeof sr !== 'object') continue;
          const rowStatus = String(sr.status ?? '').trim().toLowerCase();
          if (
            sr.is_sold === true ||
            sr.sold === true ||
            sr.is_active === false ||
            sr.is_deleted === true ||
            Boolean(sr.deleted_at) ||
            rowStatus === 'sold' ||
            rowStatus === 'deleted' ||
            rowStatus === 'inactive' ||
            rowStatus === 'returned'
          ) {
            continue;
          }
          const ownerVals = [
            sr.user_id,
            sr.owner_id,
            sr.uid,
            sr.merchant_id,
            sr.auth_id,
            sr.auth_user_id,
            sr.created_by,
          ]
            .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
            .map((v) => String(v).trim().toLowerCase());
          if (ownerVals.length > 0 && !ownerVals.includes(effLower)) continue;
          if (ownerVals.length === 0) {
            const tenantVals = [sr.business_id, sr.businessId, sr.shop_id, sr.shopId, sr.store_id, sr.storeId]
              .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
              .map((v) => String(v).trim().toLowerCase());
            if (tenantVals.length > 0 && !tenantVals.some((v) => verifiedTenantIds.has(v))) continue;
          }

          const rawPid = String(sr.product_id ?? sr.productId ?? sr.item_id ?? sr.itemId ?? '').trim();
          const pidKey = rawPid.toLowerCase();
          if (!pidKey || !ownedProdSet.has(pidKey)) continue;

          let perTbl = aggByProdTable.get(pidKey);
          if (!perTbl) {
            perTbl = new Map<string, TableProductAgg>();
            aggByProdTable.set(pidKey, perTbl);
          }
          let agg = perTbl.get(tblName);
          if (!agg) {
            agg = {
              qty: 0,
              colorStocks: {},
              colorKeyLookup: new Map<string, string>(),
              colors: [],
              colorSet: new Set<string>(),
            };
            perTbl.set(tblName, agg);
          }

          const q = pickStockQtyFromRow(sr);
          const vImei = String(
            sr.imei ?? sr.imei_or_serial ?? sr.imei_number ?? sr.serial ?? sr.serial_number ?? ''
          ).trim();
          const effectiveRowQty = q > 0 ? q : vImei ? 1 : 0;
          agg.qty = roundStockQty(agg.qty + effectiveRowQty);
          matchedAny = true;

          const rowColor = String(
            sr.color ??
              sr.colour ??
              sr.primary_color ??
              sr.primaryColor ??
              sr.primary_colour ??
              sr.main_color ??
              sr.mainColor ??
              sr.first_color ??
              sr.firstColor ??
              sr.default_color ??
              sr.defaultColor ??
              sr.selected_color ??
              sr.selectedColor ??
              sr.device_color ??
              sr.body_color ??
              sr.color_name ??
              sr.colorName ??
              sr.colour_name ??
              sr.variant_color ??
              sr.variantColor ??
              sr.color_label ??
              sr.colour_label ??
              sr.color_value ??
              sr.colorValue ??
              sr.stock_color ??
              sr.option_value ??
              sr.variant_name ??
              sr.variantName ??
              sr.name ??
              sr.label ??
              ''
          ).trim();
          const pushAggColor = (clr: string) => {
            const clean = clr.trim();
            if (!clean) return;
            const low = clean.toLowerCase();
            if (agg!.colorSet.has(low)) return;
            agg!.colorSet.add(low);
            agg!.colors.push(clean);
          };
          const mergeColorQty = (clr: string, qtyVal: number) => {
            const cleanClr = clr.trim();
            if (!cleanClr) return;
            pushAggColor(cleanClr);
            const low = cleanClr.toLowerCase();
            const existingKey = agg!.colorKeyLookup.get(low);
            if (existingKey) {
              agg!.colorStocks[existingKey] = roundStockQty(
                (agg!.colorStocks[existingKey] || 0) + qtyVal
              );
            } else {
              agg!.colorKeyLookup.set(low, cleanClr);
              agg!.colorStocks[cleanClr] = roundStockQty(qtyVal);
            }
          };
          const extractedFromVariant = extractColorStocksFromRow(sr);
          if (extractedFromVariant && Object.keys(extractedFromVariant).length > 0) {
            Object.entries(extractedFromVariant).forEach(([c, v]) => mergeColorQty(c, v));
            if (rowColor && !agg!.colorSet.has(rowColor.toLowerCase())) {
              mergeColorQty(rowColor, effectiveRowQty);
            }
          } else if (rowColor) {
            mergeColorQty(rowColor, effectiveRowQty);
          }

          const vSpec = extractRamRomFromRow(sr);
          if (vSpec.ram || vSpec.rom) {
            const prevSpec = ramRomByProdId.get(pidKey) || { ram: '', rom: '' };
            ramRomByProdId.set(pidKey, {
              ram: prevSpec.ram || vSpec.ram,
              rom: prevSpec.rom || vSpec.rom,
            });
          }

          if (vImei && rowColor) {
            const imeiMap = colorImeisByProdId.get(pidKey) || {};
            const existingKey = Object.keys(imeiMap).find(
              (k) => k.trim().toLowerCase() === rowColor.toLowerCase()
            );
            const targetKey = existingKey || rowColor;
            const list = imeiMap[targetKey] || [];
            if (!list.includes(vImei)) {
              imeiMap[targetKey] = [...list, vImei];
            }
            colorImeisByProdId.set(pidKey, imeiMap);
          }
        }
      }

      if (matchedAny) {
        normalizedProducts = normalizedProducts.map((p) => {
          const pidKey = String(p.id).trim().toLowerCase();
          const perTbl = aggByProdTable.get(pidKey);
          const fetchedSpec = ramRomByProdId.get(pidKey);
          const fetchedImeis = colorImeisByProdId.get(pidKey);
          if (!perTbl || perTbl.size === 0) {
            return fetchedSpec || fetchedImeis
              ? {
                  ...p,
                  ram: p.ram || fetchedSpec?.ram || '',
                  rom: p.rom || fetchedSpec?.rom || '',
                  colorImeis:
                    p.colorImeis && Object.keys(p.colorImeis).length > 0 ? p.colorImeis : fetchedImeis,
                }
              : p;
          }

          // Pick the companion table with the MOST unique colors (tie-break by highest total qty)
          const ranked = Array.from(perTbl.values()).sort((a, b) => {
            const cDiff = Object.keys(b.colorStocks).length - Object.keys(a.colorStocks).length;
            if (cDiff !== 0) return cDiff;
            const nDiff = b.colors.length - a.colors.length;
            if (nDiff !== 0) return nDiff;
            return b.qty - a.qty;
          });
          const bestAgg = ranked[0];
          const fetchedQty = bestAgg.qty;
          const fetchedColorStocks: Record<string, number> = { ...bestAgg.colorStocks };
          const allCompanionColors: string[] = [...bestAgg.colors];
          const companionColorSet = new Set(allCompanionColors.map((c) => c.trim().toLowerCase()));
          // Also collect disjoint color keys from secondary companion tables without double-counting
          for (let i = 1; i < ranked.length; i++) {
            for (const c of ranked[i].colors) {
              const low = c.trim().toLowerCase();
              if (low && !companionColorSet.has(low)) {
                companionColorSet.add(low);
                allCompanionColors.push(c);
              }
            }
            for (const [k, v] of Object.entries(ranked[i].colorStocks)) {
              const low = k.trim().toLowerCase();
              if (low && !Object.keys(fetchedColorStocks).some((ek) => ek.trim().toLowerCase() === low)) {
                fetchedColorStocks[k] = v;
              }
            }
          }

          const existingMap = p.colorStocks && typeof p.colorStocks === 'object' ? p.colorStocks : undefined;
          const existingKeys = existingMap ? Object.keys(existingMap) : [];
          const fetchedKeys = Object.keys(fetchedColorStocks);
          const existingSum = existingMap
            ? Object.values(existingMap).reduce((s, v) => s + (Number(v) || 0), 0)
            : 0;
          const fetchedSum = Object.values(fetchedColorStocks).reduce(
            (s, v) => s + (Number(v) || 0),
            0
          );
          const maxStockBound = Math.max(Number(p.stockQty) || 0, Number(fetchedQty) || 0);

          let nextColorStocks: Record<string, number> | undefined = p.colorStocks;
          if (fetchedKeys.length > 0) {
            if (existingKeys.length === 0) {
              nextColorStocks = fetchedColorStocks;
            } else if (fetchedKeys.length > existingKeys.length) {
              const merged: Record<string, number> = { ...fetchedColorStocks };
              const seen = new Set(Object.keys(merged).map((k) => k.trim().toLowerCase()));
              let runningSum = fetchedSum;
              for (const [ek, ev] of Object.entries(existingMap!)) {
                const clean = ek.trim();
                const low = clean.toLowerCase();
                if (!clean || seen.has(low)) continue;
                const val = Number(ev) || 0;
                if (maxStockBound <= 0 || runningSum + val <= maxStockBound + 0.001) {
                  merged[clean] = roundStockQty(val);
                  runningSum += val;
                  seen.add(low);
                }
              }
              nextColorStocks = merged;
            } else if (
              fetchedKeys.length === existingKeys.length &&
              fetchedSum > existingSum + 0.001 &&
              (maxStockBound <= 0 || fetchedSum <= maxStockBound + 0.001)
            ) {
              nextColorStocks = fetchedColorStocks;
            } else {
              const merged: Record<string, number> = { ...existingMap! };
              const seen = new Set(Object.keys(merged).map((k) => k.trim().toLowerCase()));
              let runningSum = existingSum;
              let addedAny = false;
              for (const [fk, fv] of Object.entries(fetchedColorStocks)) {
                const clean = fk.trim();
                const low = clean.toLowerCase();
                if (!clean || seen.has(low)) continue;
                const val = Number(fv) || 0;
                if (maxStockBound <= 0 || runningSum + val <= maxStockBound + 0.001) {
                  merged[clean] = roundStockQty(val);
                  runningSum += val;
                  seen.add(low);
                  addedAny = true;
                }
              }
              if (addedAny) nextColorStocks = merged;
            }
          }

          // Merge ALL unique colors from products, companion tables, and resolved colorStocks
          const seenColors = new Set<string>();
          const nextColors: string[] = [];
          const pushFinalColor = (c: string) => {
            const clean = c.trim();
            if (!clean) return;
            const low = clean.toLowerCase();
            if (seenColors.has(low)) return;
            seenColors.add(low);
            nextColors.push(clean);
          };
          (p.colors || []).forEach(pushFinalColor);
          allCompanionColors.forEach(pushFinalColor);
          if (nextColorStocks) Object.keys(nextColorStocks).forEach(pushFinalColor);

          const finalStockQty = p.stockQty > 0 ? p.stockQty : (fetchedQty ?? p.stockQty);
          if (nextColorStocks && nextColors.length >= 2) {
            const stockKeySet = new Set(Object.keys(nextColorStocks).map((k) => k.trim().toLowerCase()));
            const missingColors = nextColors.filter((c) => !stockKeySet.has(c.trim().toLowerCase()));
            if (missingColors.length === 1) {
              const knownSum = Object.values(nextColorStocks).reduce((s, v) => s + (Number(v) || 0), 0);
              if (finalStockQty >= knownSum - 0.001) {
                nextColorStocks = {
                  [missingColors[0]]: Math.max(0, roundStockQty(finalStockQty - knownSum)),
                  ...nextColorStocks,
                };
              }
            }
          }

          return {
            ...p,
            ram: p.ram || fetchedSpec?.ram || '',
            rom: p.rom || fetchedSpec?.rom || '',
            stockQty: finalStockQty,
            colors: nextColors,
            colorStocks: nextColorStocks,
            colorImeis: p.colorImeis && Object.keys(p.colorImeis).length > 0 ? p.colorImeis : fetchedImeis,
          };
        });
      }
    }

    const sortedProducts = normalizedProducts.sort((a, b) => {
      const tb = new Date(b.updatedAt || b.createdAt || b.entryDate).getTime() || 0;
      const ta = new Date(a.updatedAt || a.createdAt || a.entryDate).getTime() || 0;
      return tb - ta;
    });

    // Lookup ALL owned products (including inactive/deleted) strictly for historical invoice name recovery
    const productById = new Map<string, Product>();
    filterByUser(prodRes.data || [], effectiveProductsTable)
      .map(normalizeProductRow)
      .forEach((p) => {
        productById.set(String(p.id).toLowerCase(), p);
      });
    sortedProducts.forEach((p) => {
      productById.set(String(p.id).toLowerCase(), p);
    });

    const sortedInvoices = rawSales
      .map(normalizeSaleRow)
      .map((inv) => {
        const enrichedItems = inv.items.map((it) => {
          const prod = it.productId ? productById.get(String(it.productId).toLowerCase()) : undefined;
          if (!prod) return it;
          const lowName = (it.name || '').trim().toLowerCase();
          const isGenericName =
            !lowName ||
            lowName === 'item' ||
            lowName === 'product' ||
            lowName === 'unnamed product' ||
            lowName === 'পণ্য' ||
            lowName === 'বিক্রিত পণ্য' ||
            lowName === 'sold product';
          return {
            ...it,
            name: isGenericName ? prod.name : it.name,
            brand: it.brand || prod.brand,
            model: it.model || prod.model,
            unit: it.unit || prod.unit,
            purchasePrice: it.purchasePrice > 0 ? it.purchasePrice : prod.purchasePrice,
            unitPrice: it.unitPrice > 0 ? it.unitPrice : prod.sellingPrice,
            totalPrice:
              it.totalPrice > 0
                ? it.totalPrice
                : roundMoney((it.unitPrice > 0 ? it.unitPrice : prod.sellingPrice) * it.qty),
          };
        });
        const itemsCost = enrichedItems.reduce((s, it) => s + it.purchasePrice * it.qty, 0);
        const totalCost = inv.totalCost > 0 ? inv.totalCost : itemsCost;
        const profit =
          inv.profit !== 0 || totalCost <= 0
            ? inv.profit
            : roundMoney(inv.grandTotal - totalCost);
        return {
          ...inv,
          items: enrichedItems,
          totalCost,
          profit,
        };
      })
      .sort((a, b) => {
        const tb = new Date(b.createdAt || b.saleDate).getTime() || 0;
        const ta = new Date(a.createdAt || a.saleDate).getTime() || 0;
        return tb - ta;
      });

    const sortedExpenses = expRes.error
      ? []
      : filterByUser(expRes.data || [], effectiveExpensesTable)
          .map(normalizeExpenseRow)
          .sort((a, b) => {
            if (b.expenseDate !== a.expenseDate) return b.expenseDate.localeCompare(a.expenseDate);
            return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
          });

    let rawStockInvoices = collectedPurchaseRows.map((entry) => entry.row);
    const ownedPurchaseIds = rawStockInvoices.map((r) => String(r.id)).filter(Boolean);
    const purchaseHasItems = (r: any) => extractRawPurchaseItems(r).length > 0;
    if (rawStockInvoices.some((r) => !purchaseHasItems(r)) && ownedPurchaseIds.length > 0) {
      const ownedPurSet = new Set(ownedPurchaseIds);
      const purChildCandidates = [
        'purchase_items',
        'stock_invoice_items',
        'stock_purchase_items',
        'stock_entry_items',
      ].filter((t) => canQueryTable(t));
      const purFkCols = ['stock_invoice_id', 'purchase_id', 'invoice_id', 'stock_entry_id'];
      const purChildResults =
        purChildCandidates.length > 0
          ? await withTimeoutFallback(
              Promise.all(
                purChildCandidates.map(async (purChildTbl) => {
                  const childCols = discoveredColumnsCache.get(purChildTbl);
                  for (const fkCol of purFkCols) {
                    if (childCols && childCols.size > 0 && !childCols.has(fkCol)) continue;
                    if (missingColumnsCache.get(purChildTbl)?.has(fkCol)) continue;
                    const childRes = await withTimeoutFallback<any>(
                      Promise.resolve(
                        client
                          .from(purChildTbl)
                          .select('*')
                          .in(fkCol, ownedPurchaseIds.slice(0, 500))
                      ),
                      2200,
                      { data: [] as any[], error: { message: 'timeout', code: 'TIMEOUT' } }
                    );
                    if (!childRes.error && childRes.data && childRes.data.length > 0) {
                      cacheRowsCols(purChildTbl, childRes.data);
                      return { fkCol, rows: childRes.data };
                    }
                    if (childRes.error) {
                      if (isMissingTableError(childRes.error)) {
                        rememberMissingTable(purChildTbl);
                        return null;
                      }
                      const missingCol = extractMissingColumnFromError(
                        childRes.error.message || ''
                      );
                      if (missingCol) {
                        rememberMissingColumn(purChildTbl, missingCol);
                        continue;
                      }
                      return null;
                    }
                    return null;
                  }
                  return null;
                })
              ),
              3000,
              [] as Array<{ fkCol: string; rows: any[] } | null>
            )
          : [];
      const groupedPur = new Map<string, any[]>();
      for (const entry of purChildResults) {
        if (!entry) continue;
        const { fkCol, rows } = entry;
        rows.forEach((it: any) => {
          const ownerVals = [it.user_id, it.owner_id, it.uid, it.created_by, it.merchant_id]
            .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
            .map((v) => String(v).trim().toLowerCase());
          if (ownerVals.length > 0 && !ownerVals.includes(effectiveUserId.toLowerCase())) {
            return;
          }
          const pid = String(
            it[fkCol] ??
              it.stock_invoice_id ??
              it.purchase_id ??
              it.invoice_id ??
              it.stock_entry_id ??
              ''
          );
          if (!pid || !ownedPurSet.has(pid)) return;
          const arr = groupedPur.get(pid) || [];
          arr.push(it);
          groupedPur.set(pid, arr);
        });
      }
      if (groupedPur.size > 0) {
        rawStockInvoices = rawStockInvoices.map((r) => {
          if (purchaseHasItems(r)) return r;
          const matched = groupedPur.get(String(r.id));
          return matched && matched.length > 0 ? { ...r, items: matched } : r;
        });
      }
    }

    // Build unique secondary product lookup maps (SKU, barcode/IMEI, exact name) for reliable Stock linking
    const buildUniqueProductMap = (keyFn: (p: Product) => string) => {
      const mMap = new Map<string, Product>();
      const dupes = new Set<string>();
      for (const p of sortedProducts) {
        const k = keyFn(p).trim().toLowerCase();
        if (!k || dupes.has(k)) continue;
        if (mMap.has(k)) {
          mMap.delete(k);
          dupes.add(k);
        } else {
          mMap.set(k, p);
        }
      }
      return mMap;
    };
    const isGenericProductName = (name: string) => {
      const n = name.trim().toLowerCase();
      return !n || n === 'product' || n === 'item' || n === 'unnamed product' || n === 'পণ্য';
    };
    const productBySku = buildUniqueProductMap((p) => p.sku || '');
    const productBySerial = buildUniqueProductMap((p) => p.imeiOrSerial || p.barcode || '');
    const productByName = buildUniqueProductMap((p) => (isGenericProductName(p.name) ? '' : p.name));

    const findProductForPurchaseItem = (it: StockPurchaseItem): Product | undefined => {
      if (it.productId) {
        const byId = productById.get(String(it.productId).trim().toLowerCase());
        if (byId) return byId;
      }
      if (it.sku) {
        const bySku = productBySku.get(String(it.sku).trim().toLowerCase());
        if (bySku) return bySku;
      }
      if (it.imeiOrSerial) {
        const bySerial = productBySerial.get(String(it.imeiOrSerial).trim().toLowerCase());
        if (bySerial) return bySerial;
      }
      if (it.productName && !isGenericProductName(it.productName)) {
        const byName = productByName.get(String(it.productName).trim().toLowerCase());
        if (byName) return byName;
      }
      return undefined;
    };

    // Compute original stocked quantity per product (initialQty or live stockQty + non-manual sales)
    const soldQtyByProdId = new Map<string, number>();
    sortedInvoices.forEach((sale) => {
      sale.items.forEach((si) => {
        if (si.isManual || !si.productId) return;
        const pid = String(si.productId).trim().toLowerCase();
        const q = Math.max(0, Number(si.qty) || 0);
        if (q <= 0) return;
        const prod = productById.get(pid);
        if (prod && prod.entryDate && sale.saleDate && sale.saleDate < prod.entryDate) return;
        soldQtyByProdId.set(pid, roundStockQty((soldQtyByProdId.get(pid) || 0) + q));
      });
    });

    const originalQtyByProdId = new Map<string, number>();
    sortedProducts.forEach((p) => {
      const pid = String(p.id).trim().toLowerCase();
      const liveQty = roundStockQty(Math.max(0, Number(p.stockQty) || 0));
      const soldQty = roundStockQty(soldQtyByProdId.get(pid) || 0);
      const origQty =
        typeof p.initialQty === 'number' && p.initialQty > 0
          ? roundStockQty(Math.max(p.initialQty, liveQty))
          : roundStockQty(liveQty + soldQty);
      if (origQty > 0) originalQtyByProdId.set(pid, origQty);
    });

    // Normalize all stock invoices first and count how many invoice items reference each product
    const normalizedStockInvoices = rawStockInvoices.map(normalizeStockInvoiceRow);
    const invoiceItemCountByProdId = new Map<string, number>();
    normalizedStockInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        const prod = findProductForPurchaseItem(it);
        if (!prod) return;
        const pid = String(prod.id).trim().toLowerCase();
        invoiceItemCountByProdId.set(pid, (invoiceItemCountByProdId.get(pid) || 0) + 1);
      });
    });

    const sortedStockInvoices = normalizedStockInvoices
      .map((inv) => {
        const explicitFlags = stockInvoiceQtyExplicitMap.get(inv) || [];
        const enrichedItems = inv.items.map((it, idx) => {
          const prod = findProductForPurchaseItem(it);
          const pid = prod ? String(prod.id).trim().toLowerCase() : '';
          const prodOrigQty = pid ? originalQtyByProdId.get(pid) || 0 : 0;
          const invCountForProd = pid ? invoiceItemCountByProdId.get(pid) || 0 : 0;
          const wasQtyExplicit = explicitFlags[idx] ?? true;

          let nextQty = roundStockQty(Math.max(0, Number(it.qty) || 0));
          const nextUnitPrice =
            it.unitPrice > 0
              ? roundMoney(it.unitPrice)
              : prod && prod.purchasePrice > 0
              ? roundMoney(prod.purchasePrice)
              : it.totalPrice > 0 && nextQty > 0
              ? roundMoney(it.totalPrice / nextQty)
              : 0;

          // Resolve real stocked quantity from `products` when invoice omitted qty OR stored a single-unit placeholder
          if (prodOrigQty > 0 && (!wasQtyExplicit || nextQty <= 0)) {
            nextQty = prodOrigQty;
          } else if (
            prodOrigQty > 1 &&
            invCountForProd === 1 &&
            nextQty === 1 &&
            nextUnitPrice > 0
          ) {
            const grossInvTotal = roundMoney(inv.totalAmount + inv.discount);
            const matchesProdTotal =
              inv.items.length === 1 &&
              grossInvTotal > nextUnitPrice * 1.01 &&
              Math.abs(grossInvTotal / nextUnitPrice - prodOrigQty) < 0.05;
            const isSingleUnitPlaceholder =
              inv.items.length === 1
                ? grossInvTotal <= 0 || grossInvTotal <= nextUnitPrice * 1.01 + 1
                : it.totalPrice <= 0 || it.totalPrice <= nextUnitPrice * 1.01 + 1;
            if (matchesProdTotal || isSingleUnitPlaceholder) {
              nextQty = prodOrigQty;
            }
          } else if (
            inv.items.length === 1 &&
            nextQty === 1 &&
            nextUnitPrice > 0 &&
            roundMoney(inv.totalAmount + inv.discount) > nextUnitPrice * 1.01
          ) {
            const grossInvTotal = roundMoney(inv.totalAmount + inv.discount);
            const ratio = grossInvTotal / nextUnitPrice;
            if (ratio > 1 && Math.abs(ratio - Math.round(ratio)) < 0.02) {
              nextQty = roundStockQty(Math.round(ratio));
            }
          }

          const nextTotalPrice =
            nextUnitPrice > 0 && nextQty > 0
              ? roundMoney(nextUnitPrice * nextQty)
              : roundMoney(it.totalPrice);
          if (!prod) {
            return {
              ...it,
              qty: nextQty,
              unitPrice: nextUnitPrice,
              totalPrice: nextTotalPrice,
            };
          }
          return {
            ...it,
            productId: it.productId || prod.id,
            productName:
              !it.productName || isGenericProductName(it.productName) ? prod.name : it.productName,
            brand: it.brand || prod.brand,
            model: it.model || prod.model,
            sku: it.sku || prod.sku || '',
            color: it.color || (prod.colors || []).filter(Boolean).join(', '),
            colorStocks:
              it.colorStocks && Object.keys(it.colorStocks).length > 0
                ? it.colorStocks
                : prod.colorStocks,
            ram: it.ram || prod.ram || '',
            rom: it.rom || prod.rom || '',
            imeiOrSerial: it.imeiOrSerial || prod.imeiOrSerial || '',
            unit: it.unit || prod.unit || 'piece',
            qty: nextQty,
            unitPrice: nextUnitPrice,
            totalPrice: nextTotalPrice,
          };
        });

        // Recalculate invoice subtotal / totalAmount / paidAmount / dueAmount after enrichment
        const itemsSum = roundMoney(
          enrichedItems.reduce((s, it) => s + (Number(it.totalPrice) || 0), 0)
        );
        const discount = roundMoney(Math.max(0, Number(inv.discount) || 0));
        const expectedTotal = roundMoney(Math.max(0, itemsSum - discount));
        const nextSubtotal = itemsSum > 0 ? roundMoney(Math.max(inv.subtotal, itemsSum)) : inv.subtotal;
        const nextTotalAmount =
          itemsSum > 0 ? roundMoney(Math.max(inv.totalAmount, expectedTotal)) : inv.totalAmount;

        let nextPaidAmount = inv.paidAmount;
        let nextDueAmount = inv.dueAmount;
        if (nextTotalAmount > inv.totalAmount && inv.paymentStatus === 'paid' && inv.dueAmount <= 0) {
          nextPaidAmount = nextTotalAmount;
          nextDueAmount = 0;
        } else if (nextPaidAmount <= 0 && nextDueAmount <= 0 && nextTotalAmount > 0 && inv.paymentStatus !== 'due') {
          nextPaidAmount = nextTotalAmount;
          nextDueAmount = 0;
        } else {
          nextDueAmount = Math.max(0, roundMoney(nextTotalAmount - nextPaidAmount));
        }
        const nextPaymentStatus: InvoicePaymentStatus =
          nextDueAmount <= 0 ? 'paid' : nextPaidAmount > 0 ? 'partial' : 'due';

        return {
          ...inv,
          purchaseDate: toLocalISODate(inv.purchaseDate || inv.createdAt),
          items: enrichedItems,
          subtotal: nextSubtotal,
          totalAmount: nextTotalAmount,
          paidAmount: nextPaidAmount,
          dueAmount: nextDueAmount,
          paymentStatus: nextPaymentStatus,
        };
      })
      .sort((a, b) => {
        if (b.purchaseDate !== a.purchaseDate) return b.purchaseDate.localeCompare(a.purchaseDate);
        return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
      });

    // Fallback: include stock invoice entries for mobile-app products that were entered directly
    // into `products` without a separate row in `stock_invoices` / purchase tables.
    const invoicedProdIds = new Set<string>();
    sortedStockInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        if (it.productId) {
          invoicedProdIds.add(String(it.productId).trim().toLowerCase());
        }
        const matched = findProductForPurchaseItem(it);
        if (matched?.id) {
          invoicedProdIds.add(String(matched.id).trim().toLowerCase());
        }
      });
    });

    const fallbackProductInvoices: StockInvoice[] = [];
    sortedProducts.forEach((p) => {
      const pid = String(p.id || '').trim().toLowerCase();
      if (!pid || invoicedProdIds.has(pid)) return;
      const origQty = originalQtyByProdId.get(pid) || 0;
      if (origQty <= 0) return;

      const rawProd = rawProductById.get(pid);
      const unitBuy = roundMoney(Math.max(0, Number(p.purchasePrice) || 0));
      const totalAmount = roundMoney(unitBuy * origQty);
      const purchaseDate = toLocalISODate(p.entryDate || p.createdAt);
      const dateCompact = purchaseDate.replace(/-/g, '').slice(2);
      const shortId = String(p.id).replace(/-/g, '').slice(0, 5).toUpperCase();
      const rawInvNo = String(
        rawProd?.invoice_no ??
          rawProd?.invoiceNo ??
          rawProd?.invoice_number ??
          rawProd?.purchase_no ??
          rawProd?.bill_no ??
          ''
      ).trim();
      const supplierName = String(
        rawProd?.supplier_name ??
          rawProd?.supplierName ??
          rawProd?.supplier ??
          rawProd?.vendor_name ??
          rawProd?.vendor ??
          rawProd?.party_name ??
          'সরাসরি স্টক এন্ট্রি'
      ).trim();
      const supplierPhone = String(
        rawProd?.supplier_phone ?? rawProd?.supplierPhone ?? rawProd?.vendor_phone ?? ''
      ).trim();
      const supplierAddress = String(
        rawProd?.supplier_address ?? rawProd?.supplierAddress ?? rawProd?.vendor_address ?? ''
      ).trim();
      const paymentMethod =
        (String(rawProd?.payment_method ?? rawProd?.paymentMethod ?? 'CASH').toUpperCase() as any) ||
        'CASH';

      fallbackProductInvoices.push({
        id: `auto-entry-${p.id}`,
        invoiceNo: rawInvNo || `STK-${dateCompact}-${shortId}`,
        purchaseDate,
        createdAt:
          p.createdAt || (purchaseDate ? `${purchaseDate}T00:00:00.000Z` : new Date().toISOString()),
        supplierName: supplierName || 'সরাসরি স্টক এন্ট্রি',
        supplierPhone,
        supplierAddress,
        items: [
          {
            id: `auto-item-${p.id}`,
            productId: p.id,
            productName: p.name || 'Product',
            sku: p.sku || '',
            brand: p.brand || '',
            model: p.model || '',
            color: (p.colors || []).filter(Boolean).join(', '),
            colorStocks: p.colorStocks,
            ram: p.ram || '',
            rom: p.rom || '',
            imeiOrSerial: p.imeiOrSerial || '',
            unit: p.unit || 'piece',
            qty: origQty,
            unitPrice: unitBuy,
            totalPrice: totalAmount,
          },
        ],
        subtotal: totalAmount,
        discount: 0,
        totalAmount,
        paidAmount: totalAmount,
        dueAmount: 0,
        paymentStatus: 'paid',
        paymentMethod,
        notes: p.notes || '',
      });
    });

    const combinedStockInvoices = [...sortedStockInvoices, ...fallbackProductInvoices].sort(
      (a, b) => {
        if (b.purchaseDate !== a.purchaseDate) return b.purchaseDate.localeCompare(a.purchaseDate);
        return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
      }
    );

    // Cross-enrich missing product RAM/ROM and unaccounted color stocks from linked stock & sale invoice items
    const ramRomFromInvoices = new Map<string, { ram: string; rom: string }>();
    const colorStocksFromStockInvoices = new Map<string, Record<string, number>>();
    const colorsFromStockInvoices = new Map<string, string[]>();
    const recordSpec = (pidRaw: unknown, sourceObj: Record<string, any>) => {
      const pidKey = String(pidRaw || '').trim().toLowerCase();
      if (!pidKey) return;
      const spec = extractRamRomFromRow(sourceObj);
      if (!spec.ram && !spec.rom) return;
      const prev = ramRomFromInvoices.get(pidKey) || { ram: '', rom: '' };
      ramRomFromInvoices.set(pidKey, {
        ram: prev.ram || spec.ram,
        rom: prev.rom || spec.rom,
      });
    };
    combinedStockInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        recordSpec(it.productId, it as Record<string, any>);
        const pidKey = String(it.productId || '').trim().toLowerCase();
        if (!pidKey) return;
        const itemMap = normalizeColorStocksMap(it.colorStocks);
        const itemColorParts = splitColorValues(it.color || '');
        const itemQty = Number(it.qty) || 0;
        const existingMap = colorStocksFromStockInvoices.get(pidKey);
        if (itemMap && Object.keys(itemMap).length > 0) {
          // Merge disjoint colors across all stock invoices/items instead of overwriting color #1
          const merged: Record<string, number> = existingMap ? { ...existingMap } : {};
          const seenKeys = new Set(Object.keys(merged).map((k) => k.trim().toLowerCase()));
          for (const [ck, cv] of Object.entries(itemMap)) {
            const clean = ck.trim();
            const low = clean.toLowerCase();
            if (!clean) continue;
            if (!seenKeys.has(low)) {
              seenKeys.add(low);
              merged[clean] = roundStockQty(Number(cv) || 0);
            }
          }
          colorStocksFromStockInvoices.set(pidKey, merged);
        } else if (itemColorParts.length === 1 && itemQty > 0) {
          const singleColor = itemColorParts[0];
          const base: Record<string, number> = existingMap ? { ...existingMap } : {};
          const low = singleColor.toLowerCase();
          const hasKey = Object.keys(base).some((k) => k.trim().toLowerCase() === low);
          if (!hasKey) {
            base[singleColor] = roundStockQty(itemQty);
            colorStocksFromStockInvoices.set(pidKey, base);
          }
        }
        if (itemMap || itemColorParts.length > 0) {
          const list = colorsFromStockInvoices.get(pidKey) || [];
          const seen = new Set(list.map((c) => c.trim().toLowerCase()));
          const push = (c: string) => {
            const clean = c.trim();
            if (!clean || seen.has(clean.toLowerCase())) return;
            seen.add(clean.toLowerCase());
            list.push(clean);
          };
          if (itemMap) Object.keys(itemMap).forEach(push);
          itemColorParts.forEach(push);
          colorsFromStockInvoices.set(pidKey, list);
        }
      });
    });
    sortedInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        recordSpec(it.productId, it as Record<string, any>);
      });
    });
    const enrichedProducts = sortedProducts.map((p) => {
      const pidKey = String(p.id).trim().toLowerCase();
      const foundSpec = ramRomFromInvoices.get(pidKey);
      const currentMap = p.colorStocks && typeof p.colorStocks === 'object' ? p.colorStocks : undefined;
      const currentKeyCount = currentMap ? Object.keys(currentMap).length : 0;
      const currentSum = currentMap
        ? Object.values(currentMap).reduce((s, v) => s + (Number(v) || 0), 0)
        : 0;
      const totalStock = Number(p.stockQty) || 0;
      let nextColorStocks = p.colorStocks;
      let nextColors = p.colors;

      // Only enrich color stocks from purchase invoices when current stock is unaccounted for
      // (avoids resurrecting colors that were already sold out).
      if (totalStock > 0 && currentSum < totalStock - 0.001) {
        const invMap = colorStocksFromStockInvoices.get(pidKey);
        if (invMap) {
          // Always preserve existing colors on the product row (never wipe out color #1 with invMap)
          const merged: Record<string, number> = currentMap ? { ...currentMap } : {};
          const seen = new Set(Object.keys(merged).map((k) => k.trim().toLowerCase()));
          let runningSum = currentSum;
          let addedAny = false;
          for (const [k, v] of Object.entries(invMap)) {
            const clean = k.trim();
            const low = clean.toLowerCase();
            const val = Number(v) || 0;
            if (!clean || seen.has(low) || val <= 0) continue;
            if (runningSum + val <= totalStock + 0.001) {
              merged[clean] = roundStockQty(val);
              runningSum += val;
              seen.add(low);
              addedAny = true;
            }
          }
          if (addedAny) nextColorStocks = merged;
        }
        const invColors = colorsFromStockInvoices.get(pidKey);
        if (invColors && invColors.length > 0) {
          const seen = new Set((nextColors || []).map((c) => c.trim().toLowerCase()));
          const mergedColors = [...(nextColors || [])];
          invColors.forEach((c) => {
            const low = c.trim().toLowerCase();
            if (!seen.has(low)) {
              seen.add(low);
              mergedColors.push(c);
            }
          });
          nextColors = mergedColors;
        }
        if (nextColorStocks && Object.keys(nextColorStocks).length > 0) {
          const seen = new Set((nextColors || []).map((c) => c.trim().toLowerCase()));
          const mergedColors = [...(nextColors || [])];
          Object.keys(nextColorStocks).forEach((ck) => {
            const clean = ck.trim();
            if (!clean || seen.has(clean.toLowerCase())) return;
            seen.add(clean.toLowerCase());
            mergedColors.push(clean);
          });
          nextColors = mergedColors;
        }
      }

      if (nextColorStocks && (nextColors || []).length >= 2) {
        const stockKeySet = new Set(Object.keys(nextColorStocks).map((k) => k.trim().toLowerCase()));
        const missingColors = (nextColors || []).filter((c) => !stockKeySet.has(c.trim().toLowerCase()));
        if (missingColors.length === 1) {
          const knownSum = Object.values(nextColorStocks).reduce((s, v) => s + (Number(v) || 0), 0);
          if (totalStock >= knownSum - 0.001) {
            nextColorStocks = {
              [missingColors[0]]: Math.max(0, roundStockQty(totalStock - knownSum)),
              ...nextColorStocks,
            };
          }
        }
      }

      if (!foundSpec && nextColorStocks === p.colorStocks && nextColors === p.colors) {
        return p;
      }
      return {
        ...p,
        ram: p.ram || foundSpec?.ram || '',
        rom: p.rom || foundSpec?.rom || '',
        colors: nextColors,
        colorStocks: nextColorStocks,
      };
    });
    const finalProducts = reconcileProductColorStocksWithSales(enrichedProducts, sortedInvoices);

    return {
      products: finalProducts,
      invoices: sortedInvoices,
      customers: filterByUser(custRes.data || [], effectiveCustomersTable).map(normalizeCustomerRow),
      salesmen: smRes.error ? [] : filterByUser(smRes.data || [], m.salesmen).map(normalizeSalesmanRow),
      expenses: sortedExpenses,
      stockInvoices: combinedStockInvoices,
      cashTransactions: fetchedCashTransactions,
      cashTables: activeCashTables,
      cashBalanceFromDb,
      shopSettings: mergedShopSettings || salesmanRpcShopFallback,
      businessId: discoveredBusinessId || undefined,
      warnings: errors,
      missingOptionalTables,
      noAuthSession: !authUid && !fetchedViaSalesmanRpc,
      needsSalesmanSqlSetup:
        needsSalesmanSqlSetup &&
        finalProducts.length === 0 &&
        sortedInvoices.length === 0 &&
        (custRes.data?.length || 0) === 0,
      salesmanPermissions: salesmanRpcPerms,
      failedTables: {
        products: Boolean(prodRes.error),
        sales: Boolean(saleRes.error && collectedSalesRows.length === 0),
        customers: Boolean(custRes.error),
        salesmen: Boolean(smRes.error && !isOptionalTableError(smRes.error)),
        expenses: Boolean(expRes.error && !isOptionalTableError(expRes.error)),
        stockInvoices: Boolean(
          stockInvRes.error && !anyPurchaseTableOk && !isOptionalTableError(stockInvRes.error)
        ),
      },
    };
  })();

  inFlightFetchMap.set(dedupeKey, execPromise);
  const stuckTimer = typeof window !== 'undefined'
    ? window.setTimeout(() => {
        if (inFlightFetchMap.get(dedupeKey) === execPromise) {
          inFlightFetchMap.delete(dedupeKey);
        }
      }, 30000)
    : 0;
  try {
    return await execPromise;
  } finally {
    if (stuckTimer) window.clearTimeout(stuckTimer);
    if (inFlightFetchMap.get(dedupeKey) === execPromise) {
      inFlightFetchMap.delete(dedupeKey);
    }
  }
}

export async function completeSaleInSupabase(
  client: SupabaseClient,
  config: SupabaseConfig,
  invoice: SaleInvoice,
  updatedProducts: Product[],
  customerToSync: Customer | null,
  userId?: string,
  businessId?: string
): Promise<{ error: string | null }> {
  const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
  const saleRes = await smartUpsertRow(
    client,
    m.sales,
    toSaleRow(invoice, userId, businessId, m.sales)
  );
  if (saleRes.error) {
    return { error: `Sales sync: ${saleRes.error.message}` };
  }

  // Try atomic RPC first, then fall back cleanly to parallel column-synced updates
  const updatesPayload = invoice.items
    .filter((it) => it.productId && isUuid(it.productId) && it.qty > 0)
    .map((it) => ({ product_id: it.productId, qty: roundStockQty(it.qty) }));

  let atomicOk = false;
  if (updatesPayload.length > 0) {
    try {
      const rpcRes = await client.rpc('complete_sale_atomic', {
        p_sale_id: ensureUuid(invoice.id),
        p_stock_updates: updatesPayload,
      });
      if (!rpcRes.error) atomicOk = true;
    } catch {
      atomicOk = false;
    }
  }

  const followUps: Promise<any>[] = [];
  const prodCols = discoveredColumnsCache.get(m.products);
  const hasExtraQtyAliasCols = Boolean(
    prodCols &&
      LIVE_STOCK_QTY_KEYS.some(
        (k) => k !== 'stock_qty' && k !== 'stockQty' && prodCols.has(k)
      )
  );
  const hasExtraColorStockCols = Boolean(
    prodCols &&
      (COLOR_STOCK_MAP_KEYS.some((k) => prodCols.has(k)) ||
        COLOR_VARIANT_ARRAY_KEYS.some((k) => prodCols.has(k)))
  );
  // Keep all alias quantity AND color-stock columns synced even after complete_sale_atomic (which only updates stock_qty)
  if (!atomicOk || hasExtraQtyAliasCols || hasExtraColorStockCols) {
    updatedProducts.forEach((up) => {
      followUps.push(
        fastUpdateStockQty(client, m.products, up.id, up.stockQty, userId, {
          colorStocks: up.colorStocks,
          colorImeis: up.colorImeis,
          colors: up.colors,
          ram: up.ram,
          rom: up.rom,
        }).then((res) => {
          if (res.error && !atomicOk) {
            return smartUpsertRow(
              client,
              m.products,
              toProductRow(up, userId, businessId, m.products)
            );
          }
          return res;
        })
      );
      followUps.push(
        syncProductColorVariantsToSupabase(client, up, userId, businessId, m.products).catch(
          () => ({ synced: false })
        )
      );
    });
  } else {
    updatedProducts.forEach((up) => {
      followUps.push(
        syncProductColorVariantsToSupabase(client, up, userId, businessId, m.products).catch(
          () => ({ synced: false })
        )
      );
    });
  }
  if (customerToSync) {
    followUps.push(
      smartUpsertRow(
        client,
        m.customers,
        toCustomerRow(customerToSync, userId, businessId)
      )
    );
  }

  // If the Supabase schema uses a normalized child items table (sale_items / sales_items / invoice_items / order_items),
  // write each sold product name/qty/price there too — EVEN when OpenAPI is hidden (`discoveredTablesListCache.size === 0`).
  const childItemTables = [
    { tbl: 'sale_items', fkCol: 'sale_id' },
    { tbl: 'invoice_items', fkCol: 'invoice_id' },
    { tbl: 'order_items', fkCol: 'order_id' },
  ].filter(
    ({ tbl }) => tbl.toLowerCase() !== m.sales.toLowerCase() && canQueryTable(tbl)
  );
  if (childItemTables.length > 0 && invoice.items.length > 0) {
    const saleUuid = ensureUuid(invoice.id);
    const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
    followUps.push(
      (async () => {
        for (const { tbl, fkCol } of childItemTables) {
          const childCols = discoveredColumnsCache.get(tbl);
          const fk =
            childCols && childCols.size > 0
              ? ['sale_id', 'sales_id', 'invoice_id', 'order_id', 'bill_id'].find((c) => childCols.has(c)) || fkCol
              : fkCol;
          let wroteAny = false;
          let tableMissing = false;
          for (const it of invoice.items) {
            const cleanName = String(it.name || '').trim();
            const qty = roundStockQty(Number(it.qty) || 0);
            const unitPrice = roundMoney(Number(it.unitPrice) || 0);
            const purchasePrice = roundMoney(Number(it.purchasePrice) || 0);
            const totalPrice = roundMoney(it.totalPrice > 0 ? it.totalPrice : unitPrice * qty);
            const childRow: Record<string, any> = {
              id: ensureUuid(it.id),
              [fk]: saleUuid,
              product_id: isUuid(it.productId) ? it.productId : null,
              name: cleanName,
              product_name: cleanName,
              productName: cleanName,
              item_name: cleanName,
              title: cleanName,
              qty,
              quantity: qty,
              unit: it.unit || 'piece',
              unit_price: unitPrice,
              selling_price: unitPrice,
              price: unitPrice,
              purchase_price: purchasePrice,
              cost_price: purchasePrice,
              total_price: totalPrice,
              subtotal: totalPrice,
              line_total: totalPrice,
              total: totalPrice,
              ...(it.color ? { color: it.color } : {}),
              ...(it.ram ? { ram: it.ram } : {}),
              ...(it.rom ? { rom: it.rom } : {}),
              ...(it.variant ? { variant: it.variant } : {}),
              ...(it.imeiOrSerial
                ? {
                    imei_or_serial: it.imeiOrSerial,
                    imei: it.imeiOrSerial,
                    serial: it.imeiOrSerial,
                  }
                : {}),
            };
            if (userId) childRow.user_id = userId;
            if (effectiveBiz) childRow.business_id = effectiveBiz;
            const res = await smartUpsertRow(client, tbl, childRow).catch((err) => ({
              error: { message: String(err?.message || err || '') },
            }));
            if (!res.error) {
              wroteAny = true;
            } else {
              if (isMissingTableError(res.error)) {
                rememberMissingTable(tbl);
                tableMissing = true;
                break;
              }
            }
          }
          if (wroteAny && !tableMissing) break;
        }
        return { error: null };
      })()
    );
  }

  const results = await Promise.all(followUps);
  const firstErr = results.find((r) => r?.error)?.error?.message;
  return { error: firstErr || null };
}

export async function updateDbCashBalanceInSupabase(
  client: SupabaseClient,
  config: SupabaseConfig,
  nextBalance: number,
  userId?: string,
  businessId?: string
): Promise<boolean> {
  if (!Number.isFinite(nextBalance)) return false;
  const rounded = roundMoney(nextBalance);
  const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
  const candidateTables = Array.from(
    new Set(
      [
        'cash_accounts',
        'cash_box',
        'cash_account',
        m.shopSettings || 'shop_settings',
        'shops',
      ].filter((t) => Boolean(t) && canQueryTable(t))
    )
  );
  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  let updatedAny = false;
  for (const tbl of candidateTables) {
    const cols = discoveredColumnsCache.get(tbl);
    if (!cols || cols.size === 0) continue;
    const balanceCols = CASH_BALANCE_COLUMNS.filter((c) => cols.has(c));
    if (balanceCols.length === 0) continue;
    const patch: Record<string, any> = {};
    balanceCols.forEach((c) => {
      patch[c] = rounded;
    });
    if (cols.has('updated_at')) patch.updated_at = new Date().toISOString();
    try {
      let query = client.from(tbl).update(patch);
      if (userId && cols.has('user_id')) {
        query = query.eq('user_id', userId);
      } else if (effectiveBiz && cols.has('business_id')) {
        query = query.eq('business_id', effectiveBiz);
      } else {
        continue;
      }
      const { error } = await query;
      if (!error) updatedAny = true;
    } catch {
      // ignore non-critical cash balance mirror failure
    }
  }
  return updatedAny;
}

export async function updateSaleInSupabase(
  client: SupabaseClient,
  config: SupabaseConfig,
  invoice: SaleInvoice,
  updatedProducts: Product[],
  customerToSync: Customer | null,
  userId?: string,
  businessId?: string
): Promise<{ error: string | null }> {
  const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
  const saleUuid = ensureUuid(invoice.id);
  const saleRes = await smartUpsertRow(
    client,
    m.sales,
    toSaleRow({ ...invoice, id: saleUuid }, userId, businessId, m.sales)
  );
  if (saleRes.error) {
    return { error: `Sales update: ${saleRes.error.message}` };
  }

  const followUps: Promise<any>[] = [];

  updatedProducts.forEach((up) => {
    followUps.push(
      fastUpdateStockQty(client, m.products, up.id, up.stockQty, userId, {
        colorStocks: up.colorStocks,
        colorImeis: up.colorImeis,
        colors: up.colors,
        ram: up.ram,
        rom: up.rom,
      }).then((res) => {
        if (res.error) {
          return smartUpsertRow(
            client,
            m.products,
            toProductRow(up, userId, businessId, m.products)
          );
        }
        return res;
      })
    );
    followUps.push(
      syncProductColorVariantsToSupabase(client, up, userId, businessId, m.products).catch(
        () => ({ synced: false })
      )
    );
  });

  if (customerToSync) {
    followUps.push(
      smartUpsertRow(
        client,
        m.customers,
        toCustomerRow(customerToSync, userId, businessId)
      )
    );
  }

  const childItemTables = [
    { tbl: 'sale_items', fkCol: 'sale_id' },
    { tbl: 'invoice_items', fkCol: 'invoice_id' },
    { tbl: 'order_items', fkCol: 'order_id' },
  ].filter(
    ({ tbl }) => tbl.toLowerCase() !== m.sales.toLowerCase() && canQueryTable(tbl)
  );
  if (childItemTables.length > 0) {
    const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
    followUps.push(
      (async () => {
        for (const { tbl, fkCol } of childItemTables) {
          const childCols = discoveredColumnsCache.get(tbl);
          const fk =
            childCols && childCols.size > 0
              ? ['sale_id', 'sales_id', 'invoice_id', 'order_id', 'bill_id'].find((c) => childCols.has(c)) || fkCol
              : fkCol;
          try {
            let delQ = client.from(tbl).delete().eq(fk, saleUuid);
            if (isUuid(userId)) delQ = delQ.eq('user_id', userId);
            const delRes = await delQ;
            if (delRes.error && isMissingTableError(delRes.error)) {
              rememberMissingTable(tbl);
              continue;
            }
          } catch {
            // ignore delete error if table/column differs
          }
          let wroteAny = false;
          let tableMissing = false;
          for (const it of invoice.items) {
            const cleanName = String(it.name || '').trim();
            const qty = roundStockQty(Number(it.qty) || 0);
            const unitPrice = roundMoney(Number(it.unitPrice) || 0);
            const purchasePrice = roundMoney(Number(it.purchasePrice) || 0);
            const totalPrice = roundMoney(it.totalPrice > 0 ? it.totalPrice : unitPrice * qty);
            const cleanColor =
              String(it.color || '').trim() || extractColorFromVariant(it.variant) || '';
            const cleanVariant = String(it.variant || '').trim() || cleanColor;
            const childRow: Record<string, any> = {
              id: ensureUuid(it.id),
              [fk]: saleUuid,
              product_id: isUuid(it.productId) ? it.productId : null,
              name: cleanName,
              product_name: cleanName,
              productName: cleanName,
              item_name: cleanName,
              title: cleanName,
              variant: cleanVariant,
              variant_name: cleanVariant,
              ...(cleanColor
                ? {
                    color: cleanColor,
                    color_name: cleanColor,
                    selected_color: cleanColor,
                  }
                : {}),
              ...(it.ram ? { ram: it.ram } : {}),
              ...(it.rom ? { rom: it.rom } : {}),
              qty,
              quantity: qty,
              unit: it.unit || 'piece',
              unit_price: unitPrice,
              selling_price: unitPrice,
              price: unitPrice,
              purchase_price: purchasePrice,
              cost_price: purchasePrice,
              total_price: totalPrice,
              subtotal: totalPrice,
              line_total: totalPrice,
              total: totalPrice,
            };
            if (userId) childRow.user_id = userId;
            if (effectiveBiz) childRow.business_id = effectiveBiz;
            const res = await smartUpsertRow(client, tbl, childRow).catch((err) => ({
              error: { message: String(err?.message || err || '') },
            }));
            if (!res.error) {
              wroteAny = true;
            } else if (isMissingTableError(res.error)) {
              rememberMissingTable(tbl);
              tableMissing = true;
              break;
            }
          }
          if (wroteAny && !tableMissing) break;
        }
        return { error: null };
      })()
    );
  }

  const results = await Promise.all(followUps);
  const firstErr = results.find((r) => r?.error)?.error?.message;
  return { error: firstErr || null };
}

async function tryUploadLogoToStorage(
  client: SupabaseClient,
  dataUrl: string,
  userId?: string
): Promise<string | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  try {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1];
    const b64 = match[2];
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const binStr = atob(b64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    const filePath = `shop-logos/${userId || 'shared'}-${Date.now()}.${ext}`;

    let bucketCandidates = ['shop-logos', 'logos', 'images', 'avatars', 'public', 'assets'];
    try {
      const { data: buckets } = await client.storage.listBuckets();
      if (Array.isArray(buckets) && buckets.length > 0) {
        const publicNames = buckets.filter((b: any) => b?.public !== false).map((b: any) => String(b.name));
        bucketCandidates = Array.from(new Set([...publicNames, ...bucketCandidates]));
      }
    } catch {
      // Ignore listBuckets permission restriction — try common bucket names directly
    }

    for (const bucket of bucketCandidates) {
      try {
        const { error: upErr } = await client.storage
          .from(bucket)
          .upload(filePath, blob, { contentType: mime, upsert: true });
        if (!upErr) {
          const { data: pubData } = client.storage.from(bucket).getPublicUrl(filePath);
          const publicUrl = pubData?.publicUrl || '';
          if (publicUrl && publicUrl.startsWith('http')) {
            return publicUrl;
          }
        }
      } catch {
        // Try next bucket
      }
    }
  } catch {
    // Fall back to base64 data URL
  }
  return null;
}

const LOGO_COLUMN_ALIASES = [
  'logo_url',
  'logoUrl',
  'shop_logo_url',
  'shopLogoUrl',
  'shop_logo',
  'shopLogo',
  'business_logo_url',
  'business_logo',
  'store_logo_url',
  'store_logo',
  'icon_url',
  'iconUrl',
  'brand_logo',
  'logo',
];

export async function syncShopLogoAndSettings(
  client: SupabaseClient,
  settings: ShopSettings,
  primaryTable: string,
  userId?: string,
  businessId?: string
): Promise<{ logoUrl: string; error: string | null }> {
  await ensureSchemaForClient(client);

  let finalLogoUrl = (settings.logoUrl || '').trim();
  if (finalLogoUrl.startsWith('data:image/')) {
    const uploadedUrl = await tryUploadLogoToStorage(client, finalLogoUrl, userId);
    if (uploadedUrl) {
      finalLogoUrl = uploadedUrl;
    }
  }

  let firstError: string | null = null;
  const effUid = userId && isUuid(userId) ? userId : undefined;
  const effBiz = businessId && isUuid(businessId) ? businessId : undefined;

  const updateLogoColumnsForTable = (tbl: string, target: Record<string, any>) => {
    const cols = discoveredColumnsCache.get(tbl);
    if (!cols || cols.size === 0) {
      target.logo_url = finalLogoUrl;
      return true;
    }
    let wroteAny = false;
    for (const col of LOGO_COLUMN_ALIASES) {
      if (cols.has(col)) {
        target[col] = finalLogoUrl;
        wroteAny = true;
      }
    }
    if (SHOP_ENTITY_TABLES.has(tbl.trim().toLowerCase())) {
      if (cols.has('image_url') && !wroteAny) {
        target.image_url = finalLogoUrl;
        wroteAny = true;
      }
      if (cols.has('avatar_url') && !wroteAny) {
        target.avatar_url = finalLogoUrl;
        wroteAny = true;
      }
    }
    return wroteAny;
  };

  // 1. Update primary shopSettings table — match existing row id if mobile app created one
  const primaryRows = effUid
    ? await safeQueryScopedRows(
        client,
        primaryTable,
        [
          { col: 'user_id', val: effUid },
          { col: 'owner_id', val: effUid },
          { col: 'id', val: effUid },
          ...(effBiz ? [{ col: 'business_id', val: effBiz }] : []),
        ],
        5
      )
    : [];

  const existingPrimaryId = primaryRows[0]?.id ? String(primaryRows[0].id) : effUid;
  const primaryPayload: Record<string, any> = {
    ...(existingPrimaryId ? { id: existingPrimaryId } : {}),
    shop_name: settings.shopName,
    phone: settings.phone,
    address: settings.address,
    brand_app_name: settings.brandAppName || '',
    logo_text: settings.logoText,
    currency_symbol: settings.currencySymbol,
    low_stock_default: settings.lowStockDefault,
    ...(effUid ? { user_id: effUid } : {}),
    ...(effBiz ? { business_id: effBiz } : {}),
  };
  updateLogoColumnsForTable(primaryTable, primaryPayload);

  if (primaryRows.length > 0 && primaryRows[0]?.id) {
    const cleanPatch = { ...primaryPayload };
    delete cleanPatch.id;
    filterPayloadToDiscoveredColumns(primaryTable, cleanPatch);
    if (Object.keys(cleanPatch).length > 0) {
      const { error } = await client
        .from(primaryTable)
        .update(cleanPatch)
        .eq('id', primaryRows[0].id);
      if (error) {
        const upRes = await smartUpsertRow(client, primaryTable, primaryPayload);
        if (upRes.error) firstError = upRes.error.message;
      }
    }
  } else {
    const upRes = await smartUpsertRow(client, primaryTable, primaryPayload);
    if (upRes.error) firstError = upRes.error.message;
  }

  // 2. Mirror the same logo to any existing row in secondary tables used by the mobile app
  if (effUid) {
    const secondaryCandidates = [
      'shop_settings',
      'businesses',
      'business',
      'shops',
      'stores',
      'settings',
      'profiles',
      'user_profiles',
      'users',
    ].filter(
      (tbl) =>
        tbl.toLowerCase() !== primaryTable.toLowerCase() &&
        (discoveredTablesListCache.size === 0 || discoveredTablesListCache.has(tbl))
    );

    for (const altTbl of secondaryCandidates) {
      const cols = discoveredColumnsCache.get(altTbl);
      if (cols && cols.size > 0) {
        const hasLogoCol = LOGO_COLUMN_ALIASES.some((c) => cols.has(c)) ||
          (SHOP_ENTITY_TABLES.has(altTbl) && (cols.has('image_url') || cols.has('avatar_url')));
        if (!hasLogoCol) continue;
      }
      try {
        const rows = await safeQueryScopedRows(
          client,
          altTbl,
          [
            { col: 'user_id', val: effUid },
            { col: 'owner_id', val: effUid },
            { col: 'id', val: effUid },
            ...(effBiz ? [{ col: 'business_id', val: effBiz }] : []),
          ],
          3
        );
        for (const r of rows) {
          if (!r?.id) continue;
          const patch: Record<string, any> = {};
          const hasLogo = updateLogoColumnsForTable(altTbl, patch);
          if (!hasLogo) continue;
          if (cols?.has('shop_name') && settings.shopName) patch.shop_name = settings.shopName;
          filterPayloadToDiscoveredColumns(altTbl, patch);
          if (Object.keys(patch).length > 0) {
            await client.from(altTbl).update(patch).eq('id', r.id);
          }
        }
      } catch {
        // Non-blocking mirror across optional mobile tables
      }
    }
  }

  // 3. Mirror logo URL in Supabase Auth user_metadata so mobile/web auth hydration matches immediately
  try {
    await client.auth.updateUser({
      data: {
        logo_url: finalLogoUrl,
        shop_logo_url: finalLogoUrl,
        shop_logo: finalLogoUrl,
        ...(settings.shopName ? { shop_name: settings.shopName } : {}),
      },
    });
  } catch {
    // Non-blocking metadata sync
  }

  return { logoUrl: finalLogoUrl, error: firstError };
}

export async function broadcastInvoiceEvent(
  client: SupabaseClient,
  event:
    | 'sale_invoice_created'
    | 'stock_invoice_created'
    | 'expense_created'
    | 'product_updated'
    | 'shop_settings_updated'
    | 'daily_report_downloaded'
    | 'full_account_reset',
  payload: Record<string, any>,
  userId?: string,
  businessId?: string
): Promise<void> {
  try {
    const channelKey = `hisabnexa-live-sync-${userId || businessId || 'anon'}`;
    const ch = client.channel(channelKey);
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const timer = setTimeout(finish, 1800);
      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await ch.send({
              type: 'broadcast',
              event,
              payload: {
                ...payload,
                source: 'web',
                userId: userId || null,
                businessId: businessId || null,
                sentAt: new Date().toISOString(),
              },
            });
          } catch {
            // Non-blocking broadcast
          }
          clearTimeout(timer);
          finish();
        }
      });
    });
    await client.removeChannel(ch);
  } catch {
    // Non-blocking realtime notification
  }
}

export async function verifyCurrentUserPasswordOrPin(
  client: SupabaseClient,
  config: SupabaseConfig,
  session: { role: 'owner' | 'salesman'; userId?: string; salesmanId?: string; phone?: string },
  inputPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const candidate = inputPassword.trim();
  if (!candidate) {
    return { ok: false, error: 'পাসওয়ার্ড বা পিন কোড লিখুন।' };
  }

  // Salesman check: verify against salesman row first
  if (session.role === 'salesman' && session.salesmanId) {
    const smTbl = config.tableMapping?.salesmen || 'salesmen';
    try {
      const { data } = await client.from(smTbl).select('*').eq('id', session.salesmanId).limit(1);
      const row = Array.isArray(data) ? data[0] : null;
      if (row) {
        const res = await verifyPasswordAgainstRow(row, candidate);
        if (res.matched) return { ok: true };
        if (res.hasPasswordField) {
          return { ok: false, error: 'সেলসম্যান পাসওয়ার্ডটি সঠিক নয়।' };
        }
      }
    } catch {
      // fall through to auth check
    }
  }

  // 1. Primary verification: isolated Supabase Auth signInWithPassword (never disturbs active session)
  try {
    const { data: userData } = await client.auth.getUser();
    const email = userData?.user?.email?.trim() || '';
    if (email && config.projectUrl && config.publishableKey) {
      const tempClient = createClient(config.projectUrl, config.publishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: 'hn-temp-verify-auth',
        },
      });
      const authCheck = await tempClient.auth.signInWithPassword({
        email,
        password: candidate,
      });
      if (!authCheck.error && authCheck.data?.user) {
        try {
          await tempClient.auth.signOut({ scope: 'local' });
        } catch {
          // ignore
        }
        return { ok: true };
      }
      // Check if it was explicitly invalid credentials vs auth unavailable
      const msg = String(authCheck.error?.message || '').toLowerCase();
      if (msg.includes('invalid') || msg.includes('credential') || msg.includes('password')) {
        // Still check profile/shop PIN field below in case user has a separate app PIN column
      }
    }
  } catch {
    // continue to row-based verification
  }

  // 2. Fallback / PIN verification: verify password/pin hash or value in account/shop rows owned by this user
  const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
  const ownerTables = Array.from(
    new Set(
      [
        m.shopSettings || 'shop_settings',
        'shops',
        'profiles',
        'users',
        'accounts',
        'app_users',
        'owners',
        'businesses',
      ].filter((t) => Boolean(t) && canQueryTable(t))
    )
  );
  let sawPasswordField = false;
  for (const tbl of ownerTables) {
    try {
      const cols = discoveredColumnsCache.get(tbl);
      let rows: any[] = [];
      if (session.userId) {
        const filterCol =
          cols?.has('user_id')
            ? 'user_id'
            : cols?.has('owner_id')
            ? 'owner_id'
            : cols?.has('id')
            ? 'id'
            : 'user_id';
        const { data, error } = await client.from(tbl).select('*').eq(filterCol, session.userId).limit(5);
        if (!error && Array.isArray(data)) rows = data;
      }
      if (rows.length === 0 && session.phone) {
        const { data, error } = await client.from(tbl).select('*').limit(50);
        if (!error && Array.isArray(data)) {
          rows = data.filter((r: any) =>
            extractRowPhones(r).some((rp) => phonesMatch(session.phone!, rp))
          );
        }
      }
      for (const row of rows) {
        const check = await verifyPasswordAgainstRow(row, candidate);
        if (check.matched) return { ok: true };
        if (check.hasPasswordField) sawPasswordField = true;
      }
    } catch {
      // ignore missing/restricted tables
    }
  }

  return {
    ok: false,
    error: sawPasswordField
      ? 'পাসওয়ার্ড / পিন কোডটি সঠিক নয়। আপনার সঠিক লগইন পাসওয়ার্ড দিন।'
      : 'পাসওয়ার্ড / পিন কোডটি মিলেনি। আপনার অ্যাকাউন্টের সঠিক লগইন পাসওয়ার্ড দিন।',
  };
}

export async function resetAllAccountDataInSupabase(
  client: SupabaseClient,
  config: SupabaseConfig,
  userId?: string,
  businessId?: string
): Promise<{ ok: boolean; deletedTables: string[]; errors: string[] }> {
  if (!userId && !businessId) {
    return {
      ok: false,
      deletedTables: [],
      errors: ['অ্যাকাউন্ট আইডি পাওয়া যায়নি। আবার লগইন করে চেষ্টা করুন।'],
    };
  }
  const m = { ...DEFAULT_TABLE_MAPPING, ...(config.tableMapping || {}) };
  const effectiveBiz = isUuid(businessId) ? businessId : resolvedBusinessIdCache;
  const deletedTables: string[] = [];
  const errors: string[] = [];

  // Delete child/variant tables first so FK constraints never block parent deletes
  const childTables = Array.from(
    new Set(
      [
        'sale_items',
        'sales_items',
        'invoice_items',
        'order_items',
        'purchase_items',
        'stock_invoice_items',
        'stock_purchase_items',
        'stock_entry_items',
        'product_variants',
        'product_colors',
        'color_stocks',
        'product_color_stocks',
        'variant_stocks',
        'product_imeis',
        'product_imei',
        'imeis',
        'product_units',
        'stock_movements',
        'due_collections',
        'customer_payments',
        'payments',
        ...Array.from(discoveredTablesListCache).filter((name) =>
          /(sale_item|invoice_item|order_item|purchase_item|stock_.*item|variant|color_stock|product_color|imei|stock_movement|due_collection|customer_payment)/i.test(
            name
          )
        ),
      ].filter((t) => Boolean(t) && canQueryTable(t))
    )
  );

  const mainTables = Array.from(
    new Set(
      [
        m.sales || 'sales',
        'invoices',
        'orders',
        m.stockInvoices || 'stock_invoices',
        'purchases',
        'stock_purchases',
        'stock_entries',
        'stock_ins',
        m.expenses || 'expenses',
        'cash_transactions',
        'cash_deposits',
        'cash_withdrawals',
        m.customers || 'customers',
        m.products || 'products',
      ].filter((t) => Boolean(t) && canQueryTable(t))
    )
  );

  const deleteByTenant = async (tbl: string) => {
    try {
      const cols = discoveredColumnsCache.get(tbl);
      const tryCols: Array<[string, string]> = [];
      if (userId) {
        if (!cols || cols.has('user_id')) tryCols.push(['user_id', userId]);
        if (cols?.has('owner_id')) tryCols.push(['owner_id', userId]);
        if (cols?.has('created_by')) tryCols.push(['created_by', userId]);
      }
      if (effectiveBiz && (!cols || cols.has('business_id'))) {
        tryCols.push(['business_id', effectiveBiz]);
      }
      if (tryCols.length === 0) return;

      let deletedThis = false;
      for (const [col, val] of tryCols) {
        const res = await client.from(tbl).delete().eq(col, val);
        if (!res.error) {
          deletedThis = true;
          break;
        }
        if (isMissingTableError(res.error)) {
          rememberMissingTable(tbl);
          return;
        }
        if (String(res.error.message || '').toLowerCase().includes('column')) {
          continue;
        }
        errors.push(`${tbl}: ${res.error.message}`);
        break;
      }
      if (deletedThis) deletedTables.push(tbl);
    } catch (err: any) {
      errors.push(`${tbl}: ${String(err?.message || err || '')}`);
    }
  };

  for (const tbl of childTables) {
    await deleteByTenant(tbl);
  }
  for (const tbl of mainTables) {
    await deleteByTenant(tbl);
  }

  // Also reset any stored cash_balance column to 0 on cash_accounts / cash_box / shop_settings
  await updateDbCashBalanceInSupabase(client, config, 0, userId, businessId);

  // Broadcast reset event to connected Web & Mobile App clients
  await broadcastInvoiceEvent(
    client,
    'full_account_reset',
    { resetAt: new Date().toISOString() },
    userId,
    businessId
  );

  return {
    ok: deletedTables.length > 0 || errors.length === 0,
    deletedTables,
    errors,
  };
}

export interface AppReleaseInfo {
  apkUrl: string;
  updateNote: string;
  version: string;
  fileName: string;
  updatedAt: string;
  source: 'rpc' | 'table' | 'storage';
}

export const APP_RELEASE_SETUP_SQL = `-- Run once in Supabase SQL Editor for Admin APK Upload & Login Page Download
create table if not exists public.app_releases (
  id uuid primary key default gen_random_uuid(),
  apk_url text not null,
  file_name text,
  version text,
  update_note text,
  is_active boolean not null default true,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.app_releases enable row level security;

drop policy if exists "Public read active app releases" on public.app_releases;
create policy "Public read active app releases"
  on public.app_releases for select
  to anon, authenticated
  using (is_active = true);

drop policy if exists "Authenticated manage app releases" on public.app_releases;
create policy "Authenticated manage app releases"
  on public.app_releases for all
  to authenticated
  using (true)
  with check (true);

insert into storage.buckets (id, name, public)
values ('app-releases', 'app-releases', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read app-releases apk" on storage.objects;
create policy "Public read app-releases apk"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'app-releases');

drop policy if exists "Authenticated upload app-releases apk" on storage.objects;
create policy "Authenticated upload app-releases apk"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'app-releases' and lower(name) like '%.apk');

drop policy if exists "Authenticated update app-releases apk" on storage.objects;
create policy "Authenticated update app-releases apk"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'app-releases')
  with check (bucket_id = 'app-releases' and lower(name) like '%.apk');

drop function if exists public.hisabnexa_get_latest_apk();
create or replace function public.hisabnexa_get_latest_apk()
returns table(
  apk_url text,
  file_name text,
  version text,
  update_note text,
  updated_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select r.apk_url, r.file_name, r.version, r.update_note, coalesce(r.updated_at, r.created_at)
  from public.app_releases r
  where r.is_active = true and coalesce(btrim(r.apk_url), '') <> ''
  order by coalesce(r.updated_at, r.created_at) desc
  limit 1;
$$;

grant execute on function public.hisabnexa_get_latest_apk() to anon, authenticated;
notify pgrst, 'reload schema';
`;

export function isSafeHttpUrl(raw?: string | null): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isGoogleDriveUrl(raw?: string | null): boolean {
  const s = String(raw || '').trim();
  if (!isSafeHttpUrl(s)) return false;
  try {
    const host = new URL(s).hostname.toLowerCase();
    return (
      host === 'drive.google.com' ||
      host.endsWith('.drive.google.com') ||
      host === 'docs.google.com' ||
      host === 'drive.usercontent.google.com'
    );
  } catch {
    return false;
  }
}

const RELEASE_EXPLICIT_URL_KEYS = [
  'apk_url',
  'apkUrl',
  'apk_link',
  'apkLink',
  'apk_download_url',
  'apkDownloadUrl',
  'apk_download_link',
  'apkDownloadLink',
  'google_drive_url',
  'googleDriveUrl',
  'google_drive_link',
  'googleDriveLink',
  'gdrive_url',
  'gdriveUrl',
  'gdrive_link',
  'gdriveLink',
  'drive_url',
  'driveUrl',
  'drive_link',
  'driveLink',
  'apk_drive_url',
  'apkDriveUrl',
  'apk_drive_link',
  'apkDriveLink',
  'android_apk_url',
  'androidApkUrl',
  'android_app_url',
  'androidAppUrl',
  'android_url',
  'androidUrl',
  'android_link',
  'androidLink',
  'app_download_url',
  'appDownloadUrl',
  'app_download_link',
  'appDownloadLink',
  'latest_apk_url',
  'latestApkUrl',
  'latest_download_url',
  'latestDownloadUrl',
  'download_url',
  'downloadUrl',
  'download_link',
  'downloadLink',
  'release_url',
  'releaseUrl',
  'update_url',
  'updateUrl',
  'file_url',
  'fileUrl',
  'file_link',
  'fileLink',
  'app_url',
  'appUrl',
  'app_link',
  'appLink',
];

const RELEASE_GENERIC_URL_KEYS = ['url', 'link', 'href'];

const KV_APK_KEY_MATCH =
  /(apk|gdrive|google.?drive|drive.?link|drive.?url|android.?app|app.?download|download.?url|download.?link|release.?url|latest.?app|hisab.?nexa.?app)/i;
const KV_EXCLUDE_KEY_MATCH =
  /(logo|icon|avatar|image|photo|banner|facebook|youtube|instagram|tiktok|whatsapp|telegram|support|website|privacy|terms|policy|video|tutorial)/i;
const NON_APK_ASSET_EXT = /\.(png|jpe?g|webp|gif|svg|ico|pdf|mp4|mov|webm|css|js)(\?|$)/i;

function isRowInactiveOrDeleted(row: Record<string, any>): boolean {
  if (row.is_active === false || row.active === false || row.enabled === false) return true;
  if (row.is_deleted === true || row.deleted === true) return true;
  if (row.deleted_at) return true;
  const st = String(row.status || '').trim().toLowerCase();
  if (st === 'deleted' || st === 'inactive' || st === 'disabled' || st === 'archived' || st === 'removed') {
    return true;
  }
  return false;
}

function getRowTimestampMs(row: Record<string, any>): number {
  const candidates = [row.updated_at, row.released_at, row.modified_at, row.created_at, row.uploaded_at];
  for (const val of candidates) {
    if (!val) continue;
    const ms = Date.parse(String(val));
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function sanitizeCandidateReleaseUrl(raw: unknown): string {
  let s = String(raw || '').trim();
  if (!s) return '';

  // Extract embedded URL if wrapped inside descriptive text
  if (!/^https?:\/\//i.test(s)) {
    const embedded = s.match(/https?:\/\/[^\s"'<>)]+/i);
    if (embedded && embedded[0]) {
      s = embedded[0];
    } else if (/^(?:www\.)?(?:drive|docs)\.google\.com\//i.test(s)) {
      s = `https://${s}`;
    } else if (/^drive\.usercontent\.google\.com\//i.test(s)) {
      s = `https://${s}`;
    }
  }

  if (!isSafeHttpUrl(s)) return '';
  if (NON_APK_ASSET_EXT.test(s)) return '';
  return s;
}

function buildDriveUrlFromId(rawId: unknown): string {
  const id = String(rawId || '').trim();
  if (!id || !/^[a-zA-Z0-9_-]{18,80}$/.test(id)) return '';
  return `https://drive.google.com/file/d/${id}/view?usp=sharing`;
}

function findDriveUrlDeep(val: unknown, depth = 0): string {
  if (depth > 3 || val == null) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return findDriveUrlDeep(parsed, depth + 1);
      } catch {
        // fall through to URL regex extraction
      }
    }
    const candidate = sanitizeCandidateReleaseUrl(trimmed);
    return candidate && isGoogleDriveUrl(candidate) ? candidate : '';
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      const hit = findDriveUrlDeep(item, depth + 1);
      if (hit) return hit;
    }
    return '';
  }
  if (typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (KV_EXCLUDE_KEY_MATCH.test(k)) continue;
      if (/(drive.*id|gdrive.*id|apk.*file.*id)/i.test(k)) {
        const fromId = buildDriveUrlFromId(v);
        if (fromId) return fromId;
      }
      const hit = findDriveUrlDeep(v, depth + 1);
      if (hit) return hit;
    }
  }
  return '';
}

function mapReleaseRow(
  row: Record<string, any>,
  source: 'rpc' | 'table',
  opts?: { allowGenericUrl?: boolean; allowKeyValue?: boolean; allowAnyDriveField?: boolean }
): AppReleaseInfo | null {
  if (!row || typeof row !== 'object') return null;
  if (isRowInactiveOrDeleted(row)) return null;

  let rawUrl = '';
  let nestedMeta: Record<string, any> | null = null;

  for (const key of RELEASE_EXPLICIT_URL_KEYS) {
    const candidate = sanitizeCandidateReleaseUrl(row[key]);
    if (candidate) {
      rawUrl = candidate;
      break;
    }
  }

  // Fallback to generic url/link columns only on dedicated release tables
  if (!rawUrl && opts?.allowGenericUrl !== false) {
    for (const key of RELEASE_GENERIC_URL_KEYS) {
      const candidate = sanitizeCandidateReleaseUrl(row[key]);
      if (candidate) {
        rawUrl = candidate;
        break;
      }
    }
  }

  // Support key-value settings rows like { key: 'apk_drive_link', value: 'https://drive.google.com/...' }
  if (!rawUrl && opts?.allowKeyValue) {
    const kvKey = String(
      row.key ?? row.setting_key ?? row.config_key ?? row.name ?? row.slug ?? row.id ?? ''
    ).trim();
    const rawVal = row.value ?? row.setting_value ?? row.config_value ?? row.val ?? row.data ?? '';

    if (kvKey && KV_APK_KEY_MATCH.test(kvKey) && !KV_EXCLUDE_KEY_MATCH.test(kvKey)) {
      if (typeof rawVal === 'string') {
        const trimmed = rawVal.trim();
        if (trimmed.startsWith('{')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object') {
              nestedMeta = parsed;
              const inner = mapReleaseRow(parsed, source, { allowGenericUrl: true });
              if (inner) return inner;
            }
          } catch {
            // ignore JSON parse failure
          }
        } else {
          rawUrl = sanitizeCandidateReleaseUrl(trimmed);
        }
      } else if (rawVal && typeof rawVal === 'object') {
        nestedMeta = rawVal;
        const inner = mapReleaseRow(rawVal, source, { allowGenericUrl: true });
        if (inner) return inner;
      }
    }

    // Even if key name is unusual, accept an explicit Google Drive link stored inside a non-excluded APK/app row
    if (!rawUrl && kvKey && !KV_EXCLUDE_KEY_MATCH.test(kvKey) && typeof rawVal === 'string') {
      const candidate = sanitizeCandidateReleaseUrl(rawVal);
      if (
        candidate &&
        isGoogleDriveUrl(candidate) &&
        /(app|apk|android|download|release|update|drive|link|nexa)/i.test(kvKey)
      ) {
        rawUrl = candidate;
      }
    }
  }

  // Also check if a single row carries an APK/Drive link under any matching column or Drive URL
  if (!rawUrl) {
    for (const [k, v] of Object.entries(row)) {
      if (KV_EXCLUDE_KEY_MATCH.test(k)) continue;
      if (typeof v === 'string') {
        const candidate = sanitizeCandidateReleaseUrl(v);
        if (
          candidate &&
          (/(apk|drive|gdrive|download|android|release)/i.test(k) ||
            (opts?.allowAnyDriveField && isGoogleDriveUrl(candidate)))
        ) {
          rawUrl = candidate;
          break;
        }
        if (/(drive.*id|gdrive.*id|apk.*file.*id)/i.test(k)) {
          const fromId = buildDriveUrlFromId(v);
          if (fromId) {
            rawUrl = fromId;
            break;
          }
        }
      }
      if (opts?.allowAnyDriveField && v != null && (typeof v === 'object' || (typeof v === 'string' && (v.trim().startsWith('{') || v.trim().startsWith('['))))) {
        const deepDrive = findDriveUrlDeep(v, 0);
        if (deepDrive) {
          rawUrl = deepDrive;
          break;
        }
      }
    }
  }

  if (!rawUrl) return null;

  const meta = nestedMeta || row;
  const updateNote = String(
    meta.update_note ??
      meta.release_notes ??
      meta.release_note ??
      meta.update_text ??
      meta.note ??
      meta.notes ??
      meta.message ??
      meta.description ??
      meta.changelog ??
      ''
  ).trim();

  const version = String(
    meta.version ?? meta.version_name ?? meta.app_version ?? meta.latest_version ?? meta.tag ?? ''
  ).trim();

  const fileName = String(
    meta.file_name ?? meta.filename ?? meta.apk_name ?? meta.title ?? ''
  ).trim();
  const updatedAt = String(
    meta.updated_at ?? meta.released_at ?? meta.modified_at ?? meta.created_at ?? ''
  ).trim();

  return {
    apkUrl: rawUrl,
    updateNote,
    version,
    fileName,
    updatedAt,
    source,
  };
}

function sortRowsNewestFirst(rows: any[]): any[] {
  return [...rows].sort((a, b) => getRowTimestampMs(b) - getRowTimestampMs(a));
}

async function queryReleaseTableRows(
  client: SupabaseClient,
  tbl: string,
  limit = 25
): Promise<any[] | null> {
  if (missingTablesCache.has(tbl)) return null;
  try {
    const ordered = await withTimeoutFallback<any>(
      Promise.resolve(
        client.from(tbl).select('*').order('updated_at', { ascending: false }).limit(limit)
      ),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!ordered.error && Array.isArray(ordered.data)) {
      return sortRowsNewestFirst(ordered.data);
    }
    if (ordered.error && isMissingTableError(ordered.error)) {
      rememberMissingTable(tbl);
      return null;
    }

    const byCreated = await withTimeoutFallback<any>(
      Promise.resolve(
        client.from(tbl).select('*').order('created_at', { ascending: false }).limit(limit)
      ),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!byCreated.error && Array.isArray(byCreated.data)) {
      return sortRowsNewestFirst(byCreated.data);
    }
    if (byCreated.error && isMissingTableError(byCreated.error)) {
      rememberMissingTable(tbl);
      return null;
    }

    const plain = await withTimeoutFallback<any>(
      Promise.resolve(client.from(tbl).select('*').limit(limit)),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!plain.error && Array.isArray(plain.data)) {
      return sortRowsNewestFirst(plain.data);
    }
  } catch {
    // ignore transient lookup failure
  }
  return null;
}

async function fetchTableRowsAnonRest(
  config: SupabaseConfig,
  tbl: string,
  limit = 50
): Promise<any[] | null> {
  const url = normalizeSupabaseUrl(config.projectUrl || '');
  const key = normalizeSupabaseKey(config.publishableKey || '');
  if (!url || !key) return null;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${url}/rest/v1/${encodeURIComponent(tbl)}?select=*&limit=${limit}`, {
      method: 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? sortRowsNewestFirst(data) : null;
  } catch {
    return null;
  }
}

function extractReleaseFromAppSettingsRows(rows: any[]): AppReleaseInfo | null {
  const sorted = sortRowsNewestFirst(rows);
  for (const row of sorted) {
    const mapped = mapReleaseRow(row, 'table', {
      allowGenericUrl: false,
      allowKeyValue: true,
      allowAnyDriveField: true,
    });
    if (mapped) return mapped;
  }
  return null;
}

async function queryAppSettingsTable(
  client: SupabaseClient,
  config: SupabaseConfig,
  tbl: string
): Promise<{ hasRows: boolean; release: AppReleaseInfo | null }> {
  // Pure-anon REST first to bypass any expired/stale sessionStorage JWT on login screen
  const restRows = await fetchTableRowsAnonRest(config, tbl, 100);
  if (restRows && restRows.length > 0) {
    return {
      hasRows: true,
      release: extractReleaseFromAppSettingsRows(restRows),
    };
  }

  try {
    const ordered = await withTimeoutFallback<any>(
      Promise.resolve(
        client.from(tbl).select('*').order('updated_at', { ascending: false }).limit(100)
      ),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!ordered.error && Array.isArray(ordered.data)) {
      if (ordered.data.length === 0) return { hasRows: false, release: null };
      return {
        hasRows: true,
        release: extractReleaseFromAppSettingsRows(ordered.data),
      };
    }
    if (ordered.error && isMissingTableError(ordered.error)) {
      return { hasRows: false, release: null };
    }

    const byCreated = await withTimeoutFallback<any>(
      Promise.resolve(
        client.from(tbl).select('*').order('created_at', { ascending: false }).limit(100)
      ),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!byCreated.error && Array.isArray(byCreated.data)) {
      if (byCreated.data.length === 0) return { hasRows: false, release: null };
      return {
        hasRows: true,
        release: extractReleaseFromAppSettingsRows(byCreated.data),
      };
    }
    if (byCreated.error && isMissingTableError(byCreated.error)) {
      return { hasRows: false, release: null };
    }

    const plain = await withTimeoutFallback<any>(
      Promise.resolve(client.from(tbl).select('*').limit(100)),
      3500,
      { data: null, error: { message: 'timeout' } }
    );
    if (!plain.error && Array.isArray(plain.data)) {
      if (plain.data.length === 0) return { hasRows: false, release: null };
      return {
        hasRows: true,
        release: extractReleaseFromAppSettingsRows(plain.data),
      };
    }
  } catch {
    // ignore transient lookup failure
  }
  return { hasRows: false, release: null };
}

export function subscribeAppSettingsRelease(
  config: SupabaseConfig,
  onChange: () => void
): () => void {
  const client = getSupabaseClient(config);
  if (!client) return () => {};
  try {
    const channel = client
      .channel('hn_app_settings_apk_watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        () => onChange()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_setting' },
        () => onChange()
      )
      .subscribe();
    return () => {
      try {
        void client.removeChannel(channel);
      } catch {
        // ignore cleanup error
      }
    };
  } catch {
    return () => {};
  }
}

export async function fetchLatestAppRelease(
  config: SupabaseConfig
): Promise<AppReleaseInfo | null> {
  const client = getSupabaseClient(config);
  if (!client) return null;

  // 1. Primary source of truth: app_settings / app_setting table
  // Only short-circuit to null when visible rows exist and the link was explicitly cleared.
  // If 0 rows are returned (e.g. RLS blocking anon), fall through to RPC/other release tables.
  for (const primaryTbl of ['app_settings', 'app_setting']) {
    const primaryRes = await queryAppSettingsTable(client, config, primaryTbl);
    if (primaryRes.release) {
      return primaryRes.release;
    }
    if (primaryRes.hasRows) {
      return null;
    }
  }

  // 2. Dedicated RPCs (works cleanly even under strict RLS)
  const rpcCandidates = [
    'hisabnexa_get_latest_apk',
    'get_latest_apk',
    'get_latest_app_release',
    'get_app_release',
    'get_apk_link',
  ];
  for (const rpcName of rpcCandidates) {
    try {
      const rpcRes = await withTimeoutFallback<any>(
        Promise.resolve(client.rpc(rpcName)),
        3500,
        { data: null, error: { message: 'timeout' } }
      );
      if (!rpcRes.error && rpcRes.data) {
        const row = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
        if (row && typeof row === 'object') {
          const mapped = mapReleaseRow(row, 'rpc', { allowGenericUrl: true });
          if (mapped) return mapped;
        } else if (typeof row === 'string') {
          const url = sanitizeCandidateReleaseUrl(row);
          if (url) {
            return {
              apkUrl: url,
              updateNote: '',
              version: '',
              fileName: '',
              updatedAt: '',
              source: 'rpc',
            };
          }
        }
      }
    } catch {
      // Continue to next RPC/table candidate
    }
  }

  // 3. Dedicated release / APK link tables (supports Google Drive & direct APK links)
  const dedicatedTables = [
    'app_releases',
    'apk_releases',
    'app_updates',
    'app_versions',
    'mobile_app_releases',
    'apk_links',
    'apk_link',
    'apk_downloads',
    'apk_files',
    'app_downloads',
    'app_download',
    'app_links',
    'downloads',
    'releases',
    'updates',
    'apk',
    'apks',
  ];
  for (const tbl of dedicatedTables) {
    const rows = await queryReleaseTableRows(client, tbl, 15);
    if (!rows || rows.length === 0) continue;
    for (const row of rows) {
      const mapped = mapReleaseRow(row, 'table', { allowGenericUrl: true, allowKeyValue: true });
      if (mapped) return mapped;
    }
  }

  // 4. Other settings / config tables fallback
  const settingsTables = [
    'admin_settings',
    'system_settings',
    'global_settings',
    'site_settings',
    'platform_settings',
    'app_config',
    'app_info',
    'settings',
  ];
  for (const tbl of settingsTables) {
    const rows = await queryReleaseTableRows(client, tbl, 50);
    if (!rows || rows.length === 0) continue;
    for (const row of rows) {
      const mapped = mapReleaseRow(row, 'table', {
        allowGenericUrl: false,
        allowKeyValue: true,
        allowAnyDriveField: true,
      });
      if (mapped) return mapped;
    }
  }

  // 4. Shop settings explicit APK/Drive column check (never generic url)
  const shopRows = await queryReleaseTableRows(client, 'shop_settings', 10);
  if (shopRows && shopRows.length > 0) {
    for (const row of shopRows) {
      const mapped = mapReleaseRow(row, 'table', { allowGenericUrl: false, allowKeyValue: false });
      if (mapped) return mapped;
    }
  }

  // 5. Public Supabase Storage bucket fallback (latest .apk file)
  const bucketCandidates = ['app-releases', 'apk', 'apks', 'releases', 'downloads', 'app'];
  for (const bucket of bucketCandidates) {
    try {
      const listRes = await withTimeoutFallback<any>(
        Promise.resolve(
          client.storage.from(bucket).list('', {
            limit: 20,
            sortBy: { column: 'updated_at', order: 'desc' },
          })
        ),
        3500,
        { data: null, error: { message: 'timeout' } }
      );
      if (listRes.error || !Array.isArray(listRes.data)) continue;
      const apkFile = listRes.data.find((f: any) =>
        String(f?.name || '').toLowerCase().endsWith('.apk')
      );
      if (!apkFile) continue;
      const { data: pubData } = client.storage.from(bucket).getPublicUrl(apkFile.name);
      const url = pubData?.publicUrl || '';
      if (isSafeHttpUrl(url)) {
        return {
          apkUrl: url,
          updateNote: '',
          version: '',
          fileName: String(apkFile.name || ''),
          updatedAt: String(apkFile.updated_at || apkFile.created_at || ''),
          source: 'storage',
        };
      }
    } catch {
      // Try next bucket
    }
  }

  return null;
}

export async function deleteActiveAppRelease(
  config: SupabaseConfig
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, error: 'Supabase is not connected.' };
  const res = await client
    .from('app_releases')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('is_active', true);
  if (res.error) {
    return { ok: false, error: res.error.message };
  }
  return { ok: true };
}

export async function saveAppRelease(
  config: SupabaseConfig,
  input: {
    apkFile?: File | null;
    apkUrl?: string;
    version?: string;
    updateNote?: string;
    fileName?: string;
    userId?: string;
  }
): Promise<{ ok: boolean; release?: AppReleaseInfo; error?: string }> {
  const client = getSupabaseClient(config);
  if (!client) {
    return { ok: false, error: 'Supabase is not connected.' };
  }

  let finalUrl = String(input.apkUrl || '').trim();
  let finalFileName = String(input.fileName || '').trim();

  if (input.apkFile) {
    const file = input.apkFile;
    if (!file.name.toLowerCase().endsWith('.apk')) {
      return { ok: false, error: 'শুধুমাত্র .apk ফাইল আপলোড করা যাবে।' };
    }
    if (file.size > 250 * 1024 * 1024) {
      return { ok: false, error: 'APK ফাইলের সাইজ সর্বোচ্চ 250MB হতে পারে।' };
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `hisabnexa-${Date.now()}-${safeName}`;
    finalFileName = file.name;

    const bucketCandidates = ['app-releases', 'apk', 'apks', 'releases', 'downloads'];
    let uploadedUrl = '';
    let lastErr = '';
    for (const bucket of bucketCandidates) {
      try {
        const upRes = await client.storage.from(bucket).upload(path, file, {
          contentType: 'application/vnd.android.package-archive',
          upsert: true,
        });
        if (!upRes.error) {
          const { data: pubData } = client.storage.from(bucket).getPublicUrl(path);
          if (isSafeHttpUrl(pubData?.publicUrl)) {
            uploadedUrl = pubData.publicUrl;
            break;
          }
        } else {
          lastErr = upRes.error.message;
        }
      } catch (e: any) {
        lastErr = String(e?.message || e || '');
      }
    }
    if (!uploadedUrl) {
      return {
        ok: false,
        error:
          lastErr ||
          'Storage বাকেটে APK আপলোড করা যায়নি। নিচের SQL সেটআপটি একবার Supabase-এ Run করুন।',
      };
    }
    finalUrl = uploadedUrl;
  }

  if (!isSafeHttpUrl(finalUrl)) {
    return { ok: false, error: 'সঠিক APK ফাইল আপলোড করুন অথবা একটি বৈধ https:// ডাউনলোড লিংক দিন।' };
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(input.updateNote || '').trim();
  const cleanVersion = String(input.version || '').trim();

  // Best-effort mark older releases inactive
  try {
    await client.from('app_releases').update({ is_active: false }).eq('is_active', true);
  } catch {
    // ignore if table doesn't exist yet
  }

  const rowPayload: Record<string, any> = {
    apk_url: finalUrl,
    file_name: finalFileName || null,
    version: cleanVersion || null,
    update_note: cleanNote || null,
    is_active: true,
    updated_at: nowIso,
  };
  if (input.userId && isUuid(input.userId)) {
    rowPayload.uploaded_by = input.userId;
  }

  const insRes = await client.from('app_releases').insert(rowPayload).select('*').maybeSingle();
  if (insRes.error) {
    return {
      ok: false,
      error: isMissingTableError(insRes.error)
        ? 'app_releases টেবিল পাওয়া যায়নি। নিচের SQL সেটআপটি একবার Supabase SQL Editor-এ Run করুন।'
        : insRes.error.message,
    };
  }

  return {
    ok: true,
    release: {
      apkUrl: finalUrl,
      updateNote: cleanNote,
      version: cleanVersion,
      fileName: finalFileName,
      updatedAt: nowIso,
      source: 'table',
    },
  };
}


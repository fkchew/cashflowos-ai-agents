-- Shopee insights + Google Drive sync. Run once in the Supabase SQL Editor (safe to re-run).
--   sales_traffic  : where sales come from (Product Card / Video / Affiliate / Live / Shopee Ads, and each source inside)
--   sales_products : top products per channel, from the Shop Stats export
--   ads_campaigns  : Shopee Ads report, one row per ad per period
--   sync_files     : which Drive files were imported, and when

create table if not exists sales_traffic (
  id bigint generated always as identity primary key,
  channel text not null default 'shopee',
  order_type text not null,                 -- placed | confirmed | paid
  period_start date not null,
  period_end date not null,
  section text not null,                    -- Summary | Product Card | Seller Live | Seller Video | Shopee Affiliate | Shopee Ads
  source text not null,                     -- e.g. Search, Recommendation (= section name for the section total)
  sales numeric(14,2) not null default 0,
  sales_ratio numeric(7,2),
  impressions bigint,
  clicks bigint,
  orders numeric(12,2),
  units numeric(12,2),
  ctr numeric(7,2),
  conversion_rate numeric(7,2),
  buyers bigint,
  ads_expense numeric(14,2),
  ads_roas numeric(10,2),
  source_file text,
  imported_at timestamptz not null default now(),
  unique (channel, order_type, period_start, period_end, section, source)
);

create table if not exists sales_products (
  id bigint generated always as identity primary key,
  channel text not null default 'shopee',
  order_type text not null,
  period_start date not null,
  period_end date not null,
  section text not null,
  item_id text not null,
  product text not null,
  item_status text,
  sales numeric(14,2) not null default 0,
  sales_ratio numeric(7,2),
  impressions bigint,
  clicks bigint,
  orders numeric(12,2),
  units numeric(12,2),
  ctr numeric(7,2),
  conversion_rate numeric(7,2),
  buyers bigint,
  source_file text,
  imported_at timestamptz not null default now(),
  unique (channel, order_type, period_start, period_end, section, item_id)
);

create table if not exists ads_campaigns (
  id bigint generated always as identity primary key,
  channel text not null default 'shopee',
  period_start date not null,
  period_end date not null,
  ad_key text not null,
  ad_name text not null,
  ad_type text,
  status text,
  impressions bigint,
  clicks bigint,
  conversions numeric(12,2),
  items_sold numeric(12,2),
  gmv numeric(14,2),
  expense numeric(14,2),
  roas numeric(10,2),
  source_file text,
  imported_at timestamptz not null default now(),
  unique (channel, period_start, period_end, ad_key)
);

create table if not exists sync_files (
  file_id text primary key,
  name text not null,
  modified_time timestamptz,
  kind text,                                -- shop_stats | ads | unknown
  status text not null,                     -- imported | skipped | error
  message text,
  synced_at timestamptz not null default now()
);

create index if not exists sales_traffic_period on sales_traffic (channel, period_start);
create index if not exists sales_products_period on sales_products (channel, period_start);
create index if not exists ads_campaigns_period on ads_campaigns (channel, period_start);

alter table sales_traffic enable row level security;
alter table sales_products enable row level security;
alter table ads_campaigns enable row level security;
alter table sync_files enable row level security;

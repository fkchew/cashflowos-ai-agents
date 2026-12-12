-- Marketplace sales stats (e.g. Shopee "Shop Stats" monthly export).
-- One row per channel × order stage × period. A month's summary row has
-- period_start = 1st and period_end = last day; daily rows have start = end.
-- Visitors/buyers are unique counts, so always read monthly totals from the
-- summary row instead of adding up days.
-- Safe to run more than once.

create table if not exists sales_stats (
  id                  bigserial primary key,
  channel             text not null default 'shopee',
  order_type          text not null check (order_type in ('placed', 'confirmed', 'paid')),
  period_start        date not null,
  period_end          date not null,
  sales               numeric(12,2) not null default 0,  -- Sales (MYR)
  sales_after_rebate  numeric(12,2),                     -- Sales (Shopee Rebate applied)
  orders              int,
  product_clicks      int,
  visitors            int,
  conversion_rate     numeric(6,2),                      -- percent, e.g. 1.55
  cancelled_orders    int,
  cancelled_sales     numeric(12,2),
  returned_orders     int,
  returned_sales      numeric(12,2),
  buyers              int,
  new_buyers          int,
  existing_buyers     int,
  potential_buyers    int,
  repeat_rate         numeric(6,2),                      -- percent
  source_file         text,
  imported_at         timestamptz not null default now(),
  unique (channel, order_type, period_start, period_end)
);

create index if not exists sales_stats_period_idx on sales_stats (channel, order_type, period_start);

-- Only the server (service key) reads/writes this table.
alter table sales_stats enable row level security;

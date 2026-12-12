-- ============================================================
-- Staff accounts, per-tab permissions, archive and activity log.
-- Safe to run more than once (everything is "if not exists").
-- Run it in Supabase -> SQL Editor after schema.sql.
-- ============================================================

-- 1) app_users: staff who log in with a username + password.
--    The owner never has a row here: the APP_PASSCODE login is always admin.
create table if not exists app_users (
  id                   bigint generated always as identity primary key,
  username             text        not null unique,          -- stored lower-case
  password_hash        text        not null,                 -- scrypt$salt$hash, never the password
  full_name            text,
  phone                text,
  status               text        not null default 'pending'
                       check (status in ('pending', 'active', 'disabled', 'rejected')),
  perms                jsonb       not null default '{}'::jsonb,  -- {"leads":"edit","tasks":"view",...}
  must_change_password boolean     not null default false,
  session_version      integer     not null default 1,       -- bump to log a user out everywhere
  failed_logins        integer     not null default 0,
  locked_until         timestamptz,
  created_at           timestamptz not null default now(),
  approved_at          timestamptz,
  last_login_at        timestamptz
);
alter table app_users enable row level security;

-- 2) activity_log: who added / edited / archived what, and admin actions.
create table if not exists activity_log (
  id          bigint generated always as identity primary key,
  actor       text        not null,               -- 'admin' or a username
  action      text        not null,               -- created | edited | archived | restored | deleted | approved_user ...
  summary     text        not null,               -- one human line
  record_id   bigint,
  detail      jsonb       not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
alter table activity_log enable row level security;
create index if not exists activity_log_created_idx on activity_log (created_at desc);

-- 3) Archive: hidden from every tab, the bot and the morning brief; the admin can restore.
alter table records add column if not exists archived_at timestamptz;
alter table records add column if not exists archived_by text;
alter table records add column if not exists updated_at  timestamptz;
alter table records add column if not exists updated_by  text;

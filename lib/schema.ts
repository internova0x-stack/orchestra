import type { Sql } from "./db.ts";

// The simulated bank's tables. Created on first use and on Reset demo, so nobody has to paste SQL
// into Supabase. Statements are idempotent: an existing table is left alone.
export const SCHEMA = /* sql */ `
create table if not exists businesses (
  id text primary key,
  name text not null,
  country text not null,
  registration_number text not null,
  verification_status text not null check (verification_status in ('incomplete','pending','approved','failed','blocked')),
  verification_reason text,
  verification_missing text,
  verification_submitted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists business_users (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  full_name text not null,
  first_name text not null,
  date_of_birth date not null,
  role text not null check (role in ('view_only','payment_rights'))
);

create table if not exists balances (
  business_id text not null references businesses(id) on delete cascade,
  currency text not null,
  amount numeric(18,2) not null,
  primary key (business_id, currency)
);

create table if not exists transfers (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  created_by text references business_users(id),
  recipient_name text not null,
  recipient_account text not null,
  recipient_bank text,
  recipient_country text,
  amount numeric(18,2) not null,
  currency text not null,
  route text not null,
  description text,
  status text not null check (status in ('pending','processing','successful','failed','reversed')),
  stage text,
  failure_reason text,
  sent_at timestamptz not null,
  completed_at timestamptz,
  history jsonb not null default '[]'
);

create table if not exists incoming_payments (
  id text primary key,
  business_id text references businesses(id) on delete cascade,
  payer_name text not null,
  payer_bank text,
  amount numeric(18,2) not null,
  currency text not null,
  reference text,
  status text not null check (status in ('credited','unallocated')),
  received_at timestamptz not null,
  credited_at timestamptz,
  intended_business_id text references businesses(id) on delete cascade
);

create table if not exists fees (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  kind text not null check (kind in ('fee','conversion')),
  description text not null,
  trigger text,
  transfer_id text,
  currency text not null,
  amount numeric(18,2) not null,
  from_currency text,
  from_amount numeric(18,2),
  to_currency text,
  to_amount numeric(18,2),
  rate numeric(18,6),
  charged_at timestamptz not null
);

create table if not exists restrictions (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  transfer_id text references transfers(id) on delete cascade,
  kind text not null check (kind in ('customer_fixable','review_hold')),
  customer_reason text,
  internal_reason text,
  created_at timestamptz not null
);

create table if not exists rules (
  id text primary key,
  category text not null,
  name text not null,
  kind text not null check (kind in ('answer','limit')),
  origin text not null check (origin in ('sourced','sample')),
  value text not null,
  unit text,
  source_url text,
  sort int not null default 0,
  updated_by text not null default 'Seed',
  updated_at timestamptz not null default now()
);

create table if not exists rule_changes (
  id bigserial primary key,
  rule_id text not null,
  old_value text,
  new_value text,
  changed_by text not null,
  changed_at timestamptz not null default now()
);

create table if not exists conversations (
  id uuid primary key,
  typing_user_id text references business_users(id) on delete set null,
  messages jsonb not null default '[]',
  verified_user_id text references business_users(id) on delete set null,
  verified_at timestamptz,
  failed_attempts int not null default 0,
  pending_identity_tool_id text,
  pending_results jsonb not null default '[]',
  last_activity timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists escalations (
  reference text primary key,
  conversation_id uuid references conversations(id) on delete cascade,
  business_id text references businesses(id) on delete set null,
  user_id text references business_users(id) on delete set null,
  urgency text not null check (urgency in ('urgent','high','normal')),
  trigger text not null,
  summary jsonb not null,
  status text not null default 'open' check (status in ('open','approved','declined','resolved')),
  respond_by timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists proofs (
  reference text primary key,
  transfer_id text not null references transfers(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  business_id text not null references businesses(id) on delete cascade,
  details jsonb not null,
  created_at timestamptz not null default now(),
  unique (transfer_id)
);

create table if not exists recalls (
  reference text primary key,
  transfer_id text not null unique references transfers(id) on delete cascade,
  business_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  user_id text references business_users(id) on delete set null,
  amount numeric(18,2) not null,
  currency text not null,
  status text not null check (status in ('requested','awaiting_approval','approved','declined')),
  escalation_reference text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

alter table conversations add column if not exists pending_action jsonb;
alter table escalations add column if not exists action jsonb;
alter table escalations add column if not exists resolution text;
alter table escalations add column if not exists decided_at timestamptz;

-- Personal (retail) accounts sit beside the business ones (owner, Nov 23: build the remaining use cases).
alter table businesses add column if not exists kind text not null default 'business';
alter table businesses add column if not exists account_number text;
alter table businesses add column if not exists kyc_tier int;
alter table businesses alter column registration_number drop not null;
alter table business_users add column if not exists phone text;
alter table business_users add column if not exists email text;
alter table business_users add column if not exists login_locked text;
alter table conversations add column if not exists stronger_verified_at timestamptz;
alter table conversations add column if not exists pending_code jsonb;

-- Use cases 1 and 2: cards, card transactions and disputes.
create table if not exists cards (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  last4 text not null,
  status text not null check (status in ('active','frozen','replaced','expired')),
  currency text not null,
  daily_limit numeric(18,2),
  delivery_address text,
  created_at timestamptz not null default now()
);
create table if not exists transactions (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  card_id text references cards(id) on delete set null,
  descriptor text not null,
  merchant_name text,
  location text,
  channel text not null check (channel in ('card','POS','ATM','web','transfer')),
  amount numeric(18,2) not null,
  currency text not null,
  status text not null check (status in ('pending','settled','declined','reversed')),
  decline_reason text,
  at timestamptz not null
);
create table if not exists disputes (
  reference text primary key,
  transaction_id text not null unique references transactions(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  amount numeric(18,2) not null,
  currency text not null,
  reason text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);
create table if not exists card_replacements (
  reference text primary key,
  card_id text not null references cards(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  fee numeric(18,2) not null,
  currency text not null,
  created_at timestamptz not null default now()
);
create sequence if not exists dispute_seq start 7001;
create sequence if not exists replacement_seq start 3301;

-- Card controls (Tomi, Nov 23: "build 1 but give configuration ability"): the card's settings and who froze it.
alter table cards add column if not exists online_payments boolean not null default true;
alter table cards add column if not exists international_payments boolean not null default true;
alter table cards add column if not exists contactless boolean not null default true;
alter table cards add column if not exists frozen_by text;
create sequence if not exists card_change_seq start 4401;

-- AI usage per model call (Nov 23, billing) and conversations Alexis starts herself (proactive failure messages).
create table if not exists ai_usage (
  id bigserial primary key,
  conversation_id uuid references conversations(id) on delete set null,
  purpose text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_created on ai_usage (created_at);
alter table conversations add column if not exists origin text;
alter table conversations add column if not exists proactive jsonb;
-- Listen mode (Nov 23): a helpdesk ticket or mailbox thread Orkestra listens to (lib/listen.ts).
alter table conversations add column if not exists listen jsonb;
create index if not exists conversations_listen on conversations ((listen->>'source'), (listen->>'external_id'));
-- CRM connectors (Nov 23): settings per product (credentials are environment variables) and the sandbox's record of writes.
create table if not exists crm_connectors (
  kind text primary key,
  mode text not null default 'off' check (mode in ('off','sandbox','live')),
  write_back boolean not null default true,
  data_entry boolean not null default false,
  groups jsonb not null default '{}',
  updated_by text,
  updated_at timestamptz
);
-- Connector health (Nov 23): the API page's "Needs attention".
alter table crm_connectors add column if not exists last_received_at timestamptz;
alter table crm_connectors add column if not exists last_ok_at timestamptz;
alter table crm_connectors add column if not exists last_error text;
alter table crm_connectors add column if not exists last_error_status int;
alter table crm_connectors add column if not exists last_error_at timestamptz;
alter table crm_connectors add column if not exists recent jsonb not null default '[]';
-- A bank connects its own helpdesk on the API page (Nov 23): the details it typed, encrypted (lib/crm/credentials.ts),
-- the account and the secret's last 4 for the screen, and the secret part of the connector's webhook address.
alter table crm_connectors add column if not exists credentials text;
alter table crm_connectors add column if not exists account text;
alter table crm_connectors add column if not exists secret_last4 text;
alter table crm_connectors add column if not exists webhook_token text;
alter table crm_connectors add column if not exists connected_by text;
alter table crm_connectors add column if not exists connected_at timestamptz;
-- The email channel (Nov 23): the bank's support address forwarded to Orkestra (Resend: received at its receiving domain), replies sent from
-- that address once its domain's DNS records are in place. One row. Practice mode (no Resend key) records instead.
-- Website chat widget (Nov 25, lib/widget.ts): one per institution, kept by Reset demo.
create table if not exists chat_widget (
  id int primary key default 1 check (id = 1),
  key text not null unique,
  title text not null,
  colour text not null,
  origins text[] not null default '{}',
  secret_sealed text,
  secret_last4 text,
  live boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table conversations add column if not exists widget_visitor text;
create index if not exists conversations_widget_visitor on conversations (widget_visitor, created_at) where widget_visitor is not null;

create table if not exists email_channel (
  id int primary key default 1 check (id = 1),
  address text,
  domain text,
  forward_hash text,
  forward_address text,
  inbound_secret text,
  base_url text,
  practice boolean not null default false,
  domain_id text,
  records jsonb not null default '[]',
  test_received_at timestamptz,
  test_from text,
  test_subject text,
  confirm_code text,
  confirm_link text,
  dns_checked_at timestamptz,
  dns_verified_at timestamptz,
  mode text not null default 'drafts' check (mode in ('drafts','replies')),
  live boolean not null default false,
  live_at timestamptz,
  connected_by text,
  updated_at timestamptz
);
create table if not exists email_practice_sent (
  id bigserial primary key,
  conversation_id uuid references conversations(id) on delete cascade,
  sent_from text not null,
  sent_to text not null,
  subject text not null,
  body text not null,
  headers jsonb not null default '{}',
  sent_at timestamptz not null default now()
);
-- A payment company's checkouts (Nov 25): payments people made to merchants by Pay with Transfer, a dedicated
-- virtual account or a card, the payment company's refunds, and the interbank (NIBSS) status of transfers by
-- session ID, which the payment company checks and returns. A payer matched to one payment is that
-- conversation's payer_payment_id: the only record they may see.
create table if not exists checkout_payments (
  id text primary key,
  reference text not null,
  merchant_holder_id text not null references businesses(id) on delete cascade,
  channel text not null check (channel in ('pay_with_transfer','virtual_account','card')),
  amount_expected numeric,
  amount_received numeric,
  currency text not null,
  created_at timestamptz not null,
  expires_at timestamptz,
  received_at timestamptz,
  status text not null check (status in ('successful','received_late','received_short','received_over','awaiting','failed_debited','duplicate','unmatched')),
  payer_email text,
  payer_card_last4 text,
  payer_account_last4 text,
  payer_bank text,
  network text,
  network_reference text,
  virtual_account_last4 text,
  notify_status text check (notify_status in ('delivered','failed','pending')),
  notify_attempts int not null default 0,
  notify_last_at timestamptz,
  review_hold boolean not null default false
);
create table if not exists checkout_refunds (
  id text primary key,
  payment_id text not null references checkout_payments(id) on delete cascade,
  amount numeric not null,
  status text not null check (status in ('processing','completed','failed')),
  arn text,
  started_at timestamptz not null,
  completed_at timestamptz,
  started_by text not null
);
-- Any payment network, not only NIBSS (Nov 27): a database from before keeps its rows, under the new names.
alter table checkout_payments add column if not exists network text;
alter table checkout_payments add column if not exists network_reference text;
do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'checkout_payments' and column_name = 'session_id') then
    update checkout_payments set network_reference = session_id, network = 'NIBSS' where network_reference is null and session_id is not null;
    alter table checkout_payments drop column session_id;
  end if;
end $$;
create table if not exists network_transfers (
  reference text primary key,
  network text not null,
  status text not null check (status in ('successful','pending','failed','reversed')),
  beneficiary_account_last4 text,
  at timestamptz,
  detail text,
  -- The sample checkout it belongs to, only so the customer app's tester box can show it.
  for_payment text
);
do $$ begin
  if to_regclass('nip_sessions') is not null then
    insert into network_transfers (reference, network, status, beneficiary_account_last4, at, detail)
      select session_id, 'NIBSS', status, beneficiary_account_last4, at, detail from nip_sessions on conflict do nothing;
    drop table nip_sessions;
  end if;
end $$;
create sequence if not exists checkout_refund_seq start 7001;
alter table conversations add column if not exists payer_payment_id text;
-- The country before the identity check (Nov 27, lib/market.ts): from the bank's app or website, or the customer.
alter table conversations add column if not exists stated_country text;
alter table conversations add column if not exists stated_country_source text;
-- The customer's own time zone, from their browser or the client's app (Dec 10): used where their country has several.
alter table conversations add column if not exists time_zone text;
-- Did the customer say they were sorted? (Dec 5, Tomi: "Both": the buttons after Alexis's recap, or their own words;
-- lib/tools/sorted.ts). Quiet for 15 minutes without a yes: "Ended, not confirmed" (lib/cases.ts).
alter table conversations add column if not exists sorted_asked_at timestamptz;
alter table conversations add column if not exists customer_sorted boolean;
alter table conversations add column if not exists sorted_at timestamptz;
alter table conversations add column if not exists email_from text;
alter table conversations add column if not exists email_thread jsonb not null default '[]';
alter table conversations add column if not exists email_link_token text;
alter table conversations add column if not exists email_link_expires timestamptz;
create index if not exists conversations_email_from on conversations (email_from) where email_from is not null;
create table if not exists crm_records (
  conversation_id uuid not null references conversations(id) on delete cascade,
  kind text not null,
  ticket_id text not null,
  reason text,
  created_at timestamptz not null default now(),
  primary key (conversation_id, kind)
);
create table if not exists crm_sandbox_calls (
  id bigserial primary key,
  kind text not null,
  method text not null,
  path text not null,
  body jsonb,
  at timestamptz not null default now()
);

-- Smart routing (Nov 23): the team a handoff is routed to, who picked it up, and when it went overdue unattended.
alter table escalations add column if not exists team text;
alter table escalations add column if not exists assigned_to text;
alter table escalations add column if not exists assigned_at timestamptz;
alter table escalations add column if not exists overdue_at timestamptz;

-- Use cases 12, 9 and 11: card, POS, ATM and web payments, their reversals and (later) their timelines.
create table if not exists payments (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  channel text not null check (channel in ('card','POS','ATM','web')),
  merchant_name text not null,
  location text,
  terminal_bank text,
  processor text,
  card_last4 text,
  amount numeric(18,2) not null,
  currency text not null,
  outcome text not null check (outcome in ('successful','failed_debited','declined')),
  failure_detail text,
  at timestamptz not null
);
create table if not exists reversals (
  reference text primary key,
  payment_id text not null unique references payments(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  amount numeric(18,2) not null,
  currency text not null,
  status text not null check (status in ('in_progress','completed','requested','awaiting_approval')),
  automatic boolean not null default false,
  breach boolean not null default false,
  requested_at timestamptz not null,
  completed_at timestamptz
);
create sequence if not exists reversal_seq start 8101;

-- Use case 5: fee waivers.
alter table fees add column if not exists waivable boolean not null default false;
create table if not exists waivers (
  reference text primary key,
  fee_id text not null unique references fees(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  amount numeric(18,2) not null,
  currency text not null,
  created_at timestamptz not null default now()
);
create sequence if not exists waiver_seq start 9201;

-- Use cases 9 and 11: each stage of a payment and who reported it.
create table if not exists payment_events (
  id bigserial primary key,
  payment_id text not null references payments(id) on delete cascade,
  stage text not null check (stage in ('authorization','capture','settlement','payout')),
  status text not null check (status in ('ok','failed')),
  detail text,
  reported_by text not null,
  at timestamptz not null
);

-- Use case 7: loans and deferral requests.
create table if not exists loans (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  product text not null,
  currency text not null,
  principal numeric(18,2) not null,
  balance numeric(18,2) not null,
  annual_rate numeric(6,3) not null,
  monthly_payment numeric(18,2) not null,
  next_due_at timestamptz not null,
  arrears numeric(18,2) not null default 0,
  status text not null check (status in ('current','in_arrears','default')),
  started_at timestamptz not null
);
create table if not exists deferral_requests (
  reference text primary key,
  loan_id text not null references loans(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  months int not null,
  status text not null default 'requested',
  decision_by timestamptz not null,
  created_at timestamptz not null default now()
);
create sequence if not exists deferral_seq start 4401;

-- Use case 8: merchant payouts and holds.
create table if not exists merchant_payouts (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  amount numeric(18,2) not null,
  currency text not null,
  scheduled_for timestamptz not null,
  status text not null check (status in ('scheduled','paid','delayed','rejected','on_hold')),
  delay_reason text,
  sales numeric(18,2) not null,
  fees numeric(18,2) not null,
  refunds numeric(18,2) not null,
  disputes numeric(18,2) not null,
  paid_at timestamptz
);
create table if not exists merchant_holds (
  id text primary key,
  business_id text not null references businesses(id) on delete cascade,
  payout_id text references merchant_payouts(id) on delete cascade,
  amount numeric(18,2) not null,
  currency text not null,
  kind text not null check (kind in ('customer_fixable','review_hold')),
  customer_reason text,
  internal_reason text,
  created_at timestamptz not null
);

-- Use case 17: proactive status updates. Watches on open cases and the messages sent to customers.
create table if not exists case_watches (
  id bigserial primary key,
  conversation_id uuid references conversations(id) on delete cascade,
  holder_id text not null references businesses(id) on delete cascade,
  user_id text references business_users(id) on delete set null,
  kind text not null check (kind in ('reversal','recall','dispute','deferral','case','verification')),
  reference text not null,
  label text not null,
  last_status text not null,
  expected_by timestamptz,
  late_notified boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (kind, reference)
);
create table if not exists outbox (
  id bigserial primary key,
  holder_id text not null references businesses(id) on delete cascade,
  user_id text references business_users(id) on delete set null,
  watch_id bigint references case_watches(id) on delete cascade,
  channel text not null,
  sent_to text not null,
  body text not null,
  sent_at timestamptz not null default now()
);
alter table outbox add column if not exists conversation_id uuid references conversations(id) on delete set null;

-- Use case 18: claim and evidence packs for another bank, a processor or a card scheme.
create table if not exists claim_drafts (
  reference text primary key,
  kind text not null check (kind in ('recall','chargeback','settlement_query')),
  subject text not null,
  holder_id text not null references businesses(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  escalation_reference text,
  to_party text not null,
  draft jsonb not null,
  deadline timestamptz,
  status text not null default 'draft' check (status in ('draft','sent')),
  sent_by text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create sequence if not exists claim_seq start 6601;

-- Use case 19: staff mode. Staff sign in (simulated) as a support agent or a supervisor.
create table if not exists staff_users (
  id text primary key,
  name text not null,
  role text not null check (role in ('support_agent','supervisor'))
);
-- Console sign-in and roles (Nov 23, lib/auth.ts): accounts survive Reset demo.
alter table staff_users drop constraint if exists staff_users_role_check;
alter table staff_users add constraint staff_users_role_check check (role in ('support_agent','supervisor','operations_admin','compliance','management','it_admin'));
alter table staff_users add column if not exists email text;
alter table staff_users add column if not exists password_hash text;
alter table staff_users add column if not exists active boolean not null default true;
alter table staff_users add column if not exists must_change boolean not null default false;
alter table staff_users add column if not exists last_login_at timestamptz;
alter table staff_users add column if not exists demo boolean not null default false;
-- Team members (Nov 30): the teams (routing rules' names) each account belongs to.
alter table staff_users add column if not exists teams text[] not null default '{}';
-- The sample team (invented people) gets its sample teams once, on a database from before (never overwrites a choice).
update staff_users set teams = '{"Customer support","Payments team"}' where id = 'ife' and demo and teams = '{}';
update staff_users set teams = '{"Payments team","Cards team"}' where id = 'bayo' and demo and teams = '{}';
create unique index if not exists staff_users_email on staff_users (email);
create table if not exists staff_sessions (
  token_hash text primary key,
  staff_id text not null references staff_users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists login_attempts (
  id bigserial primary key,
  email text not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_email on login_attempts (email, at);
alter table conversations add column if not exists mode text not null default 'customer';
alter table conversations add column if not exists staff_id text;
alter table conversations add column if not exists case_reference text;

-- Use case 14: airtime, data and bill payments. Use case 16: USSD sessions and agent banking.
create table if not exists bill_payments (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  biller text not null,
  kind text not null check (kind in ('airtime','data','electricity','tv','water')),
  customer_ref text not null,
  amount numeric(18,2) not null,
  currency text not null,
  status text not null check (status in ('delivered','pending','failed_at_provider','refunded')),
  token text,
  provider_ref text,
  at timestamptz not null,
  refund_reference text
);
create table if not exists ussd_sessions (
  id text primary key,
  holder_id text not null references businesses(id) on delete cascade,
  kind text not null check (kind in ('ussd','agent')),
  code text,
  agent_name text,
  agent_id text,
  location text,
  action text not null,
  amount numeric(18,2) not null,
  currency text not null,
  outcome text not null,
  linked_ref text,
  at timestamptz not null
);
create sequence if not exists bill_refund_seq start 2201;

create sequence if not exists escalation_seq start 1042;
create sequence if not exists recall_seq start 5001;
create sequence if not exists proof_seq start 4101;
create sequence if not exists complaint_seq start 211;

create table if not exists audit_log (
  id bigserial primary key,
  conversation_id uuid,
  user_id text,
  tool_use_id text,
  kind text not null check (kind in ('identity','lookup','action','refusal','handoff','rule','approval','error','rule_edit')),
  tool text,
  summary text not null,
  input jsonb,
  result jsonb,
  refusal_reason text,
  approver text,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists audit_log_conversation on audit_log (conversation_id, id);
alter table audit_log add column if not exists staff text;

-- The console: a member of the team can take over a conversation and reply in person. While
-- taken_over_by is set, Alexis doesn't answer; her next turn starts after the hand back.
alter table conversations add column if not exists taken_over_by text;
alter table conversations add column if not exists taken_over_at timestamptz;

-- Which version of this schema the database has, so a new server process skips the DDL (and its table
-- locks) when nothing changed. Written by ensureSeeded after the schema runs.
create table if not exists app_meta (key text primary key, value text not null);

-- Rules management: changes wait for a supervisor's approval (a supervisor's own edit goes live at once),
-- keep their history, and can set a value for one market only (an override of the default value).
alter table rule_changes add column if not exists market text;
alter table rule_changes add column if not exists status text not null default 'live';
alter table rule_changes add column if not exists source text;
alter table rule_changes add column if not exists note text;
alter table rule_changes add column if not exists decided_by text;
alter table rule_changes add column if not exists decided_at timestamptz;
-- Policy uploads (Nov 23): which upload a proposal came from, its page, a big change (needs its own decision)
-- and a conflict (the document gives two values: [{value, quote, page}]; a person picks one).
alter table rule_changes add column if not exists upload_id text;
alter table rule_changes add column if not exists document text;
alter table rule_changes add column if not exists page text;
alter table rule_changes add column if not exists big boolean not null default false;
alter table rule_changes add column if not exists conflict jsonb;
-- Channels (Tomi, Nov 23: simulated email and WhatsApp): where the customer wrote from.
alter table conversations add column if not exists channel text not null default 'app';
alter table conversations add column if not exists email_subject text;

-- Operations (Nov 23): a conversation waiting for the team (Alexis switched off, or the AI service down),
-- the customer's language, and the team's review of a finished conversation.
alter table conversations add column if not exists awaiting_team text;
alter table conversations add column if not exists language text not null default 'en';
create table if not exists conversation_reviews (
  conversation_id uuid primary key references conversations(id) on delete cascade,
  rating text not null check (rating in ('good','needs_work')),
  note text,
  reviewed_by text not null,
  reviewed_at timestamptz not null default now()
);

-- The Orkestra API (Nov 23, step 2): keys for systems that call Orkestra, webhooks Orkestra sends,
-- and the events banks push in. Configuration (keys, endpoints) survives Reset demo.
create table if not exists api_keys (
  id text primary key,
  name text not null,
  prefix text not null,
  hash text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create table if not exists webhook_endpoints (
  id text primary key,
  url text not null,
  secret text not null,
  events text[] not null,
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now()
);
create table if not exists webhook_deliveries (
  id bigserial primary key,
  endpoint_id text not null references webhook_endpoints(id) on delete cascade,
  event_id text not null,
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','delivered','failed')),
  attempts int not null default 0,
  last_status int,
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists webhook_deliveries_recent on webhook_deliveries (created_at desc);
create table if not exists api_events_received (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  result jsonb
);
alter table conversations add column if not exists external_ref text;

create table if not exists rule_overrides (
  rule_id text not null references rules(id) on delete cascade,
  market text not null,
  value text not null,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (rule_id, market)
);
-- More markets (Nov 27): the check moves to the code (MARKETS in lib/rules.ts).
alter table rule_overrides drop constraint if exists rule_overrides_market_check;
-- The markets a rule applies in (Nov 30, RULE_MARKETS in lib/ruleSet.ts); null = every market.
alter table rules add column if not exists markets text[];
-- Clients on one platform (Tomi, Dec 1: "option A and option B as an enterprise feature"; docs/MULTI-TENANCY.md).
-- Step 1: the clients and a client tag on every record Orkestra keeps. Everything that exists today belongs to the
-- "demo" client; until later steps scope each query by client, behaviour is unchanged.
create table if not exists tenants (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null,
  kind text not null default 'bank' check (kind in ('bank','fintech','payment_company')),
  hosting text not null default 'shared' check (hosting in ('shared','dedicated')),
  status text not null default 'onboarding' check (status in ('onboarding','listening','live','paused')),
  plan text,
  markets text[] not null default '{}',
  created_at timestamptz not null default now()
);
insert into tenants (id, name, kind, hosting, status, plan, markets)
  values ('demo', 'Demo bank', 'bank', 'shared', 'live', 'Demo', '{US,UK,CA,EU,AE,NG}') on conflict (id) do nothing;
alter table rules add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists rules_tenant on rules (tenant_id);
alter table rule_changes add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists rule_changes_tenant on rule_changes (tenant_id);
alter table rule_overrides add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists rule_overrides_tenant on rule_overrides (tenant_id);
alter table conversations add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists conversations_tenant on conversations (tenant_id);
alter table escalations add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists escalations_tenant on escalations (tenant_id);
alter table proofs add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists proofs_tenant on proofs (tenant_id);
alter table recalls add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists recalls_tenant on recalls (tenant_id);
alter table disputes add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists disputes_tenant on disputes (tenant_id);
alter table card_replacements add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists card_replacements_tenant on card_replacements (tenant_id);
alter table reversals add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists reversals_tenant on reversals (tenant_id);
alter table waivers add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists waivers_tenant on waivers (tenant_id);
alter table deferral_requests add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists deferral_requests_tenant on deferral_requests (tenant_id);
alter table claim_drafts add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists claim_drafts_tenant on claim_drafts (tenant_id);
alter table case_watches add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists case_watches_tenant on case_watches (tenant_id);
alter table outbox add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists outbox_tenant on outbox (tenant_id);
alter table ai_usage add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists ai_usage_tenant on ai_usage (tenant_id);
alter table crm_connectors add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists crm_connectors_tenant on crm_connectors (tenant_id);
alter table crm_records add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists crm_records_tenant on crm_records (tenant_id);
alter table crm_sandbox_calls add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists crm_sandbox_calls_tenant on crm_sandbox_calls (tenant_id);
alter table chat_widget add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists chat_widget_tenant on chat_widget (tenant_id);
alter table email_channel add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists email_channel_tenant on email_channel (tenant_id);
alter table email_practice_sent add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists email_practice_sent_tenant on email_practice_sent (tenant_id);
alter table conversation_reviews add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists conversation_reviews_tenant on conversation_reviews (tenant_id);
alter table api_keys add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists api_keys_tenant on api_keys (tenant_id);
alter table webhook_endpoints add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists webhook_endpoints_tenant on webhook_endpoints (tenant_id);
alter table webhook_deliveries add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists webhook_deliveries_tenant on webhook_deliveries (tenant_id);
alter table api_events_received add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists api_events_received_tenant on api_events_received (tenant_id);
alter table staff_users add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists staff_users_tenant on staff_users (tenant_id);
-- The sample team (invented people) on a database from before sign-in emails (Dec 1): they had no email, so they couldn't
-- sign in. Fill in only a missing email, only for the Demo bank's sample accounts, and never one another account already uses.
update staff_users u set email = s.email from (values
  ('ife', 'ife@yourbank.example'), ('bayo', 'bayo@yourbank.example'), ('zainab', 'zainab@yourbank.example'),
  ('lara', 'lara@yourbank.example'), ('musa', 'musa@yourbank.example'), ('dayo', 'dayo@yourbank.example')
) as s(id, email)
where u.id = s.id and u.tenant_id = 'demo' and u.demo and u.email is null
  and not exists (select 1 from staff_users o where o.email = s.email);
alter table staff_sessions add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists staff_sessions_tenant on staff_sessions (tenant_id);
alter table login_attempts add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists login_attempts_tenant on login_attempts (tenant_id);
-- Two-factor sign-in (Dec 5, lib/twoFactor.ts): an authenticator app's codes (the secret kept encrypted), one-use recovery
-- codes (hashed), and whether a company requires it for everyone.
alter table staff_users add column if not exists totp_sealed text;
alter table staff_users add column if not exists totp_pending_sealed text;
alter table staff_users add column if not exists totp_on_at timestamptz;
alter table staff_users add column if not exists totp_last_step bigint;
alter table staff_users add column if not exists recovery_hashes text[] not null default '{}';
alter table tenants add column if not exists require_two_factor boolean not null default false;
-- After the right password, the second step: a short-lived, one-use ticket (kept only as a hash).
create table if not exists sign_in_challenges (
  token_hash text primary key,
  tenant_id text not null references tenants(id),
  staff_id text not null references staff_users(id) on delete cascade,
  expires_at timestamptz not null,
  wrong int not null default 0
);
alter table audit_log add column if not exists tenant_id text not null default 'demo' references tenants(id);
create index if not exists audit_log_tenant on audit_log (tenant_id);
-- Step 3, rules (Dec 1): a rule is one client's. Its key becomes client + rule, and a market value points at its client's
-- rule. Run once: after it the rules key has two columns.
do $$ begin
  if (select count(*) from pg_index i, unnest(i.indkey) k where i.indrelid = 'rules'::regclass and i.indisprimary) = 1 then
    alter table rule_overrides drop constraint if exists rule_overrides_rule_id_fkey;
    alter table rule_overrides drop constraint if exists rule_overrides_pkey;
    alter table rules drop constraint rules_pkey;
    alter table rules add primary key (tenant_id, id);
    alter table rule_overrides add primary key (tenant_id, rule_id, market);
    alter table rule_overrides add constraint rule_overrides_rule_fkey foreign key (tenant_id, rule_id) references rules (tenant_id, id) on delete cascade;
  end if;
end $$;
create index if not exists rule_changes_tenant_rule on rule_changes (tenant_id, rule_id);
-- Step 3, actions (Dec 1): one recall, dispute, reversal, waiver or proof per record and one watch per case, within each
-- client (two banks can use the same record ids). The links to the simulated bank's tables stay until step 4.
alter table recalls drop constraint if exists recalls_transfer_id_key;
create unique index if not exists recalls_tenant_transfer on recalls (tenant_id, transfer_id);
alter table disputes drop constraint if exists disputes_transaction_id_key;
create unique index if not exists disputes_tenant_transaction on disputes (tenant_id, transaction_id);
alter table reversals drop constraint if exists reversals_payment_id_key;
create unique index if not exists reversals_tenant_payment on reversals (tenant_id, payment_id);
alter table waivers drop constraint if exists waivers_fee_id_key;
create unique index if not exists waivers_tenant_fee on waivers (tenant_id, fee_id);
alter table proofs drop constraint if exists proofs_transfer_id_key;
create unique index if not exists proofs_tenant_transfer on proofs (tenant_id, transfer_id);
alter table case_watches drop constraint if exists case_watches_kind_reference_key;
create unique index if not exists case_watches_tenant_case on case_watches (tenant_id, kind, reference);
-- Step 3, channels (Dec 1): one website chat and one support email per client instead of one in all.
alter table chat_widget drop constraint if exists chat_widget_id_check;
alter table email_channel drop constraint if exists email_channel_id_check;
do $$ begin
  if exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
             where c.conname = 'chat_widget_pkey' and a.attname = 'id') then
    alter table chat_widget drop constraint chat_widget_pkey;
    alter table chat_widget add primary key (tenant_id);
  end if;
  if exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
             where c.conname = 'email_channel_pkey' and a.attname = 'id') then
    alter table email_channel drop constraint email_channel_pkey;
    alter table email_channel add primary key (tenant_id);
  end if;
end $$;
create unique index if not exists email_channel_inbound_secret on email_channel (inbound_secret);
-- Dec 5 (Tomi: "switch to resend"): Resend's domain ids are text, and its received email finds the client by the forwarding address.
alter table email_channel alter column domain_id type text using domain_id::text;
create index if not exists email_channel_forward_address on email_channel (lower(forward_address));
-- Step 3, API keys, webhooks, events and connectors (Dec 1): one connector per product per client, and the bank's event
-- ids are applied once per client.
do $$ begin
  if exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
             where c.conname = 'crm_connectors_pkey' and a.attname = 'kind' and array_length(c.conkey, 1) = 1) then
    alter table crm_connectors drop constraint crm_connectors_pkey;
    alter table crm_connectors add primary key (tenant_id, kind);
  end if;
  if exists (select 1 from pg_constraint c where c.conname = 'api_events_received_pkey' and array_length(c.conkey, 1) = 1) then
    alter table api_events_received drop constraint api_events_received_pkey;
    alter table api_events_received add primary key (tenant_id, id);
  end if;
end $$;
create unique index if not exists crm_connectors_webhook_token on crm_connectors (webhook_token);
-- Sign in with HubSpot (Dec 5): the HubSpot account (portal) a client connected. The app's one webhook address names the
-- portal, which finds the client; one portal belongs to one client.
alter table crm_connectors add column if not exists external_account text;
create unique index if not exists crm_connectors_external on crm_connectors (kind, external_account) where external_account is not null;
-- Step 4, each client's own Bank Connector (Dec 1): its address and key (sealed, lib/bank/clientBank.ts).
create table if not exists bank_connectors (
  tenant_id text primary key references tenants(id),
  base_url text not null,
  key_sealed text not null,
  key_last4 text not null,
  connected_by text not null,
  connected_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_error text,
  last_error_at timestamptz
);
-- Orkestra's own records no longer point at the simulated bank's tables (a real client's payouts, cards and customers
-- live in its own systems). Reset demo still clears both together.
do $$ declare r record; begin
  for r in select c.conrelid::regclass::text as t, c.conname from pg_constraint c
    where c.contype = 'f' and c.confrelid::regclass::text in
      ('businesses','business_users','transfers','transactions','payments','fees','cards','loans')
      and c.conrelid::regclass::text in ('card_replacements','case_watches','claim_drafts','conversations','deferral_requests',
        'disputes','escalations','outbox','proofs','recalls','reversals','waivers')
  loop
    execute format('alter table %I drop constraint %I', r.t, r.conname);
  end loop;
end $$;
-- Step 6 (Dec 1): a case's or an action's reference is unique within its client, so Reset demo can restart the demo
-- client's numbering without clashing with another client's records.
do $$ declare t text; begin
  foreach t in array array['escalations','proofs','recalls','disputes','card_replacements','reversals','waivers','deferral_requests','claim_drafts'] loop
    if (select array_length(conkey, 1) from pg_constraint where conname = t || '_pkey') = 1 then
      execute format('alter table %I drop constraint %I', t, t || '_pkey');
      execute format('alter table %I add primary key (tenant_id, reference)', t);
    end if;
  end loop;
end $$;
-- Back office step 3, onboarding (Dec 1): the one-use first-admin invite (only its hash is kept) and the checklist items
-- the Orkestra team ticks by hand. Created before the wall below so it covers them from the first run.
create table if not exists client_invites (
  id bigserial primary key,
  tenant_id text not null references tenants(id) on delete cascade,
  token_hash text not null unique,
  name text not null,
  email text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  cancelled_at timestamptz
);
create table if not exists client_onboarding (
  tenant_id text not null references tenants(id) on delete cascade,
  item text not null,
  done_by text not null,
  done_at timestamptz not null default now(),
  primary key (tenant_id, item)
);
-- Step 5, the second wall (Dec 1; lib/wall.ts): the role the app's queries run as sees only the current client's rows.
-- Each part may be refused by a host that doesn't allow it; the wall then stays off and the app works as before.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then
    create role orchestra_tenant nologin;
  end if;
exception when others then raise notice 'orchestra_tenant role not created: %', sqlerrm;
end $$;
do $$ begin
  execute format('grant orchestra_tenant to %I', current_user);
exception when others then raise notice 'orchestra_tenant not granted: %', sqlerrm;
end $$;
-- Case emails (Tomi, Dec 1): the team a case is routed to is emailed when an urgent or high case opens and when a case goes
-- overdue with nobody on it. One row per case and kind (sent once); a team may add a shared inbox on the Routing page.
create table if not exists case_emails (
  tenant_id text not null default 'demo' references tenants(id),
  id serial primary key,
  reference text not null,
  kind text not null check (kind in ('opened','overdue')),
  team text,
  recipients text[] not null default '{}',
  subject text not null,
  body text not null,
  practice boolean not null default true,
  error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, reference, kind)
);
create table if not exists team_inboxes (
  tenant_id text not null default 'demo' references tenants(id),
  team text not null,
  email text not null,
  set_by text not null,
  set_at timestamptz not null default now(),
  primary key (tenant_id, team)
);
-- Company checks (Dec 4, docs/EXPANSION.md Part B step 2; lib/companyChecks.ts): Orkestra's list of documents by market and
-- use case (filled from DOCUMENT_LIST_SEED, kept afterwards), and each client's details and documents (encrypted).
create table if not exists company_document_types (
  market text not null,
  use_case text not null,
  id text not null,
  name text not null,
  sort int not null default 0,
  primary key (market, use_case, id)
);
create table if not exists company_checks (
  tenant_id text primary key references tenants(id),
  details jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','submitted')),
  submitted_at timestamptz,
  submitted_by text,
  updated_at timestamptz,
  updated_by text
);
create table if not exists company_documents (
  tenant_id text not null references tenants(id),
  id bigserial primary key,
  doc_type text not null,
  filename text not null,
  content_type text not null,
  size int not null,
  sealed text not null,
  uploaded_by text not null,
  uploaded_at timestamptz not null default now(),
  removed_at timestamptz
);
create index if not exists company_documents_tenant on company_documents (tenant_id, uploaded_at);
-- The review (Dec 4, docs/EXPANSION.md Part B step 3): Orkestra's last decision and its note (the client sees it), and
-- documents an Owner or Admin saw elsewhere (doc type → who, when, where), which count as given.
alter table company_checks add column if not exists decision text check (decision in ('approved','rejected','more'));
alter table company_checks add column if not exists decision_note text;
alter table company_checks add column if not exists decided_by text;
alter table company_checks add column if not exists decided_at timestamptz;
alter table company_checks add column if not exists seen jsonb not null default '{}';
-- Console password reset (Dec 4, Tomi: "Clients should have a traditional password recovery flow"): a one-use link
-- emailed to the account's own address, valid for an hour; only its hash is kept.
create table if not exists password_resets (
  tenant_id text not null default 'demo' references tenants(id) on delete cascade,
  id bigserial primary key,
  staff_id text not null,
  email text not null,
  token_hash text not null unique,
  practice boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  cancelled_at timestamptz
);
create index if not exists password_resets_email on password_resets (email, created_at);
-- The telcos and ISPs pack (Dec 4, docs/EXPANSION.md Part C step 3). A sample business (tenants.sample) uses the simulated
-- telco below (lib/telco/simulated.ts), one set of records per sample client; a real telco is reached through its own
-- Telco Connector. telco_actions is Orkestra's own record of what Alexis did (one per record and kind, per client).
alter table tenants add column if not exists sample boolean not null default false;
-- Sample data for a signed-up company (Dec 5, lib/sampleData.ts): its records are the simulated ones until it connects its
-- own system or removes them; its real channels stay closed meanwhile.
alter table tenants add column if not exists sample_data boolean not null default false;
create table if not exists telco_accounts (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, name text not null,
  business boolean not null default false, country text not null, primary key (tenant_id, id)
);
create table if not exists telco_subscribers (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, account_id text not null,
  full_name text not null, first_name text not null, date_of_birth date not null, number text not null,
  role text not null check (role in ('owner','user')), primary key (tenant_id, id)
);
create table if not exists telco_plans (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, name text not null,
  kind text not null check (kind in ('mobile','broadband')), payment text not null check (payment in ('prepaid','postpaid')),
  price numeric(14,2) not null, currency text not null, period text not null, includes text not null, primary key (tenant_id, id)
);
create table if not exists telco_lines (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, account_id text not null,
  kind text not null check (kind in ('mobile','broadband')), number text not null, plan_id text,
  payment text not null check (payment in ('prepaid','postpaid')), status text not null check (status in ('active','suspended','barred')),
  area text, balance numeric(14,2), currency text not null, data_left text, review_hold boolean not null default false,
  primary key (tenant_id, id)
);
create table if not exists telco_purchases (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, account_id text not null, line_id text not null,
  kind text not null check (kind in ('airtime','data')), bundle text, amount numeric(14,2) not null, currency text not null,
  paid_with text not null, status text not null check (status in ('delivered','pending','failed')), at timestamptz not null,
  delivered_at timestamptz, resent_reference text, refund_reference text, review_hold boolean not null default false,
  primary key (tenant_id, id)
);
create table if not exists telco_bills (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, account_id text not null, line_id text,
  period text not null, amount numeric(14,2) not null, currency text not null, due_date date not null,
  status text not null check (status in ('paid','unpaid','overdue')), paid_at timestamptz, items jsonb not null default '[]',
  primary key (tenant_id, id)
);
create table if not exists telco_outages (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, area text not null,
  service text not null check (service in ('mobile','broadband','both')), status text not null check (status in ('investigating','fixing','restored')),
  started_at timestamptz not null, updated_at timestamptz not null, estimate text, primary key (tenant_id, id)
);
create table if not exists telco_line_checks (
  tenant_id text not null references tenants(id) on delete cascade, line_id text not null, online boolean not null,
  last_seen timestamptz, quality text, fault text, primary key (tenant_id, line_id)
);
create table if not exists telco_actions (
  tenant_id text not null references tenants(id) on delete cascade, reference text not null, kind text not null,
  record_id text not null, account_id text not null, conversation_id uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, reference)
);
create unique index if not exists telco_actions_once on telco_actions (tenant_id, kind, record_id) where kind in ('resend','refund');
create index if not exists telco_actions_account on telco_actions (tenant_id, account_id, kind, created_at);
create sequence if not exists telco_action_seq start 40001;
-- The insurance pack (Dec 5, docs/EXPANSION.md Part C step 3, Tomi's second pack). As the telco's: a sample business uses
-- the simulated insurer below (lib/insurance/simulated.ts); a real insurer is reached through its own Insurance Connector.
-- ins_actions is Orkestra's own record of what Alexis did. Policy wording is per product (ins_wording).
create table if not exists ins_holders (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, name text not null,
  business boolean not null default false, country text not null, email text, primary key (tenant_id, id)
);
create table if not exists ins_customers (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, holder_id text not null,
  full_name text not null, first_name text not null, date_of_birth date not null,
  role text not null check (role in ('holder','insured')), primary key (tenant_id, id)
);
create table if not exists ins_policies (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, holder_id text not null,
  product text not null, kind text not null check (kind in ('motor','health','home','life','travel')),
  status text not null check (status in ('active','lapsed','cancelled')), start_date date not null, end_date date not null,
  premium numeric(14,2) not null, currency text not null, frequency text not null check (frequency in ('monthly','annual')),
  insured text not null, sum_insured numeric(14,2), excess numeric(14,2), auto_renew boolean not null default true,
  renewal_premium numeric(14,2), review_hold boolean not null default false, members text[] not null default '{}',
  primary key (tenant_id, id)
);
create table if not exists ins_wording (
  tenant_id text not null references tenants(id) on delete cascade, product text not null, section text not null,
  title text not null, body text not null, sort int not null default 0, primary key (tenant_id, product, section)
);
create table if not exists ins_documents (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, policy_id text not null,
  title text not null, kind text not null, issued_at timestamptz not null, primary key (tenant_id, id)
);
create table if not exists ins_premiums (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, holder_id text not null, policy_id text not null,
  amount numeric(14,2) not null, currency text not null, due_date date not null,
  status text not null check (status in ('paid','failed','due')), paid_with text not null, failure text,
  paid_at timestamptz, retry_reference text, primary key (tenant_id, id)
);
create table if not exists ins_claims (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, holder_id text not null, policy_id text not null,
  incident_date date not null, reported_at timestamptz not null, what_happened text not null,
  status text not null check (status in ('received','assessing','awaiting_documents','approved','declined','paid')),
  documents_needed text[] not null default '{}', next_step text, settled_amount numeric(14,2), currency text,
  review_hold boolean not null default false, reference text, primary key (tenant_id, id)
);
create table if not exists ins_actions (
  tenant_id text not null references tenants(id) on delete cascade, reference text not null, kind text not null,
  record_id text not null, holder_id text not null, conversation_id uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, reference)
);
create unique index if not exists ins_actions_once on ins_actions (tenant_id, kind, record_id) where kind in ('retry','claim');
create index if not exists ins_actions_holder on ins_actions (tenant_id, holder_id, kind, created_at);
create sequence if not exists ins_action_seq start 60001;
create sequence if not exists ins_claim_seq start 3101;
-- The online commerce pack (Dec 5, docs/EXPANSION.md Part C step 3): the simulated shop's records for sample clients
-- (lib/commerce/seed.ts), and Orkestra's own record of the actions it asked a shop to take (com_actions).
create table if not exists com_customers (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, full_name text not null, first_name text not null,
  email text not null, country text not null, kind text not null check (kind in ('shopper','seller')), store_name text,
  store_credit numeric(14,2) not null default 0, currency text not null, primary key (tenant_id, id)
);
create table if not exists com_orders (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, customer_id text not null,
  placed_at timestamptz not null, status text not null check (status in ('placed','packed','shipped','delivered','cancelled','returned')),
  total numeric(14,2) not null, currency text not null, paid_with text not null,
  payment_status text not null check (payment_status in ('paid','charged_twice','refunded','failed')),
  seller text, items jsonb not null default '[]', carrier text, tracking text, estimate date, delivered_at timestamptz,
  events jsonb not null default '[]', review_hold boolean not null default false, refund_reference text, cancel_reference text,
  primary key (tenant_id, id)
);
create table if not exists com_returns (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, order_id text not null, customer_id text not null,
  status text not null check (status in ('requested','label_sent','received','refunded','rejected')), created_at timestamptz not null,
  items text[] not null default '{}', reason text, refund_amount numeric(14,2), currency text not null, reference text,
  primary key (tenant_id, id)
);
create table if not exists com_vouchers (
  tenant_id text not null references tenants(id) on delete cascade, code text not null, customer_id text,
  kind text not null check (kind in ('amount','percent')), value numeric(14,2) not null, currency text, min_spend numeric(14,2),
  expires date, status text not null check (status in ('active','used','expired')), primary key (tenant_id, code)
);
create table if not exists com_payouts (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, seller_id text not null,
  amount numeric(14,2) not null, currency text not null, period text not null,
  status text not null check (status in ('scheduled','processing','paid','failed')), due_date date not null,
  paid_at timestamptz, failure text, review_hold boolean not null default false, primary key (tenant_id, id)
);
create table if not exists com_actions (
  tenant_id text not null references tenants(id) on delete cascade, reference text not null, kind text not null,
  record_id text not null, customer_id text not null, conversation_id uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, reference)
);
create unique index if not exists com_actions_once on com_actions (tenant_id, kind, record_id) where kind in ('cancel','return','refund');
create index if not exists com_actions_customer on com_actions (tenant_id, customer_id, kind, created_at);
create sequence if not exists com_action_seq start 70001;
create sequence if not exists com_return_seq start 501;
-- Business lines (Dec 9, Tomi: online commerce includes ride-hailing and food delivery): a commerce client's lines (null: every
-- line), the partners paid out (drivers, couriers, restaurants), the simulated trips and food orders for sample clients.
alter table tenants add column if not exists lines text[];
alter table com_customers drop constraint if exists com_customers_kind_check;
alter table com_customers add constraint com_customers_kind_check check (kind in ('shopper','seller','driver','courier','restaurant'));
create table if not exists com_trips (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, customer_id text not null,
  requested_at timestamptz not null,
  status text not null check (status in ('driver_on_way','in_progress','completed','cancelled_by_rider','cancelled_by_driver')),
  pickup text not null, dropoff text not null, driver text, vehicle text,
  fare_estimate numeric(14,2) not null, fare numeric(14,2) not null, currency text not null, fare_breakdown jsonb not null default '[]',
  paid_with text not null, payment_status text not null check (payment_status in ('paid','charged_twice','refunded','failed')),
  driver_due_at timestamptz, driver_arrived_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
  cancellation_fee numeric(14,2), fee_refund_reference text, review_hold boolean not null default false, refund_reference text,
  primary key (tenant_id, id)
);
create table if not exists com_food_orders (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, customer_id text not null,
  placed_at timestamptz not null,
  status text not null check (status in ('placed','accepted','preparing','picked_up','delivered','cancelled')),
  restaurant text not null, items jsonb not null default '[]', delivery_fee numeric(14,2) not null default 0,
  total numeric(14,2) not null, currency text not null, paid_with text not null,
  payment_status text not null check (payment_status in ('paid','charged_twice','refunded','failed')),
  courier text, estimate timestamptz, delivered_at timestamptz, events jsonb not null default '[]',
  refunded_items text[] not null default '{}', missing_refund_reference text, review_hold boolean not null default false,
  refund_reference text, cancel_reference text, primary key (tenant_id, id)
);
drop index if exists com_actions_once;
create unique index if not exists com_actions_once_v2 on com_actions (tenant_id, kind, record_id) where kind in ('cancel','return','refund','fee_refund','missing_refund');
-- The gaming and prediction markets pack (Dec 5, docs/EXPANSION.md Part C step 3): the simulated operator's records for
-- sample clients (lib/gaming/seed.ts), and Orkestra's own record of the actions it asked an operator to take (gam_actions).
create table if not exists gam_players (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, full_name text not null, first_name text not null,
  date_of_birth date not null, country text not null, currency text not null, balance numeric(14,2) not null default 0,
  bonus_balance numeric(14,2) not null default 0,
  verification text not null check (verification in ('incomplete','pending','approved','failed','blocked')), verification_needed text,
  limit_daily numeric(14,2), limit_weekly numeric(14,2), limit_monthly numeric(14,2), pending_increase jsonb,
  break_kind text check (break_kind in ('cooling_off','self_exclusion')), break_until timestamptz,
  review_hold boolean not null default false, primary key (tenant_id, id)
);
create table if not exists gam_transactions (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, player_id text not null,
  kind text not null check (kind in ('deposit','withdrawal')), amount numeric(14,2) not null, currency text not null, method text not null,
  status text not null check (status in ('pending','processing','successful','failed','reversed')), created_at timestamptz not null,
  completed_at timestamptz, failure text, money_taken boolean not null default false, review_hold boolean not null default false,
  retry_reference text, primary key (tenant_id, id)
);
create table if not exists gam_bets (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, player_id text not null, placed_at timestamptz not null,
  market text not null, selection text not null, stake numeric(14,2) not null, odds numeric(8,2) not null, currency text not null,
  status text not null check (status in ('open','won','lost','void','cashed_out')),
  market_status text not null check (market_status in ('open','awaiting_result','settled','void')),
  result_expected timestamptz, settled_at timestamptz, payout numeric(14,2), primary key (tenant_id, id)
);
create table if not exists gam_bonuses (
  tenant_id text not null references tenants(id) on delete cascade, id text not null, player_id text not null, name text not null,
  amount numeric(14,2) not null, currency text not null, wagering_required numeric(14,2) not null, wagered numeric(14,2) not null default 0,
  expires date, status text not null check (status in ('active','completed','expired','forfeited')), primary key (tenant_id, id)
);
create table if not exists gam_actions (
  tenant_id text not null references tenants(id) on delete cascade, reference text not null, kind text not null,
  record_id text not null, player_id text not null, conversation_id uuid, created_at timestamptz not null default now(),
  primary key (tenant_id, reference)
);
create unique index if not exists gam_actions_once on gam_actions (tenant_id, kind, record_id) where kind in ('retry','break');
create index if not exists gam_actions_player on gam_actions (tenant_id, player_id, kind, created_at);
create sequence if not exists gam_action_seq start 80001;
-- Every call to the Orkestra API with an API key (Dec 5, lib/api/requestLog.ts): when, which address, the answer's status
-- and error, which key (never the key), how long. No contents. Kept 30 days.
create table if not exists api_requests (
  id bigserial primary key,
  tenant_id text not null default 'demo' references tenants(id) on delete cascade,
  at timestamptz not null default now(),
  method text not null,
  endpoint text not null,
  status int not null,
  error text,
  message text,
  key_id text,
  key_name text,
  ms int not null default 0
);
create index if not exists api_requests_tenant_at on api_requests (tenant_id, at desc);
-- Insights step 4 (Dec 8, docs/INSIGHTS.md): a client's written "what to look at this week", kept so it is written only when
-- someone asks. Its points and the figures they point to; never a conversation.
create table if not exists insight_summaries (
  id bigserial primary key,
  tenant_id text not null default 'demo' references tenants(id) on delete cascade,
  written_at timestamptz not null default now(),
  written_by text,
  points jsonb not null,
  facts jsonb not null
);
create index if not exists insight_summaries_tenant on insight_summaries (tenant_id, written_at desc);
do $$ declare t record; begin
  if not exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then return; end if;
  grant usage on schema public to orchestra_tenant;
  grant select, insert, update, delete on all tables in schema public to orchestra_tenant;
  grant usage, select, update on all sequences in schema public to orchestra_tenant;
  for t in select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'tenant_id'
      and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')
  loop
    -- A row written without a client takes the transaction's client (the demo client outside the wall).
    execute format('alter table %I alter column tenant_id set default coalesce(nullif(current_setting(''orchestra.tenant'', true), ''''), ''demo'')', t.table_name);
    execute format('alter table %I enable row level security', t.table_name);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t.table_name and policyname = 'client_wall') then
      execute format('create policy client_wall on %I to orchestra_tenant using (tenant_id = current_setting(''orchestra.tenant'', true)) with check (tenant_id = current_setting(''orchestra.tenant'', true))', t.table_name);
    end if;
  end loop;
exception when others then raise notice 'database wall not set up: %', sqlerrm;
end $$;
-- The back office (Phase 2, docs/BACK-OFFICE.md), step 1: the Orkestra team's own accounts, sessions, sign-in attempts and
-- the access log. They belong to no client, and the role the banks' requests run as can't read them at all.
-- Back office step 2 (Dec 1): pausing a client keeps what it was paused from, when, by whom and why.
alter table tenants add column if not exists paused_from text;
alter table tenants add column if not exists paused_at timestamptz;
alter table tenants add column if not exists paused_by text;
alter table tenants add column if not exists pause_reason text;
alter table tenants add column if not exists created_by text;
-- Dedicated copies step 3 (Dec 1, Tomi: plan plus a hosting charge): a dedicated client's monthly hosting charge.
alter table tenants add column if not exists hosting_fee numeric;
create table if not exists ops_users (
  id text primary key,
  name text not null,
  email text not null unique,
  role text not null,
  password_hash text,
  must_change boolean not null default false,
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create table if not exists ops_sessions (
  token_hash text primary key,
  ops_user_id text not null references ops_users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists ops_login_attempts (
  id bigserial primary key,
  email text not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists ops_login_attempts_email on ops_login_attempts (email, at);
-- The Onboarding role became Admin (Tomi, Dec 1: "Make the onboarding role admin and have all rights").
alter table ops_users drop constraint if exists ops_users_role_check;
update ops_users set role = 'admin' where role = 'onboarding';
alter table ops_users add constraint ops_users_role_check check (role in ('owner','admin','support','finance'));
create table if not exists ops_access_log (
  id bigserial primary key,
  ops_user_id text,
  who text not null,
  action text not null,
  tenant_id text references tenants(id) on delete set null,
  detail text,
  at timestamptz not null default now()
);
create index if not exists ops_access_log_at on ops_access_log (at desc);
-- Dedicated copies step 2 (Dec 1): each copy's signing secret (sealed) and its latest report (figures only).
create table if not exists ops_copies (
  client_id text primary key references tenants(id) on delete cascade,
  secret_sealed text not null,
  secret_last4 text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_report_at timestamptz,
  report jsonb,
  version text,
  last_refused_at timestamptz,
  last_refused text
);
-- Dedicated copies step 4 (Dec 1): the setup guide's address, and the first-admin invite it prepared (sealed, so the link
-- can be shown again once the copy answers).
alter table ops_copies add column if not exists copy_url text;
alter table ops_copies add column if not exists invite_sealed text;
alter table ops_copies add column if not exists admin_name text;
alter table ops_copies add column if not exists admin_email text;
alter table ops_copies add column if not exists prepared_at timestamptz;
alter table ops_copies add column if not exists checked_at timestamptz;
alter table ops_copies add column if not exists check_result text;
-- Real banks (Dec 1): who a conversation is with, as the bank's connector named them when it identified the customer,
-- so Messages, Cases and payment confirmations never read the simulated bank's tables.
alter table conversations add column if not exists customer_name text;
alter table conversations add column if not exists holder_id text;
alter table conversations add column if not exists holder_name text;
alter table conversations add column if not exists holder_country text;
do $$ begin
  if to_regclass('business_users') is not null and to_regclass('businesses') is not null then
    update conversations c set customer_name = u.full_name, holder_id = u.business_id, holder_name = b.name, holder_country = b.country
      from business_users u join businesses b on b.id = u.business_id
      where c.tenant_id = 'demo' and c.customer_name is null and u.id = coalesce(c.verified_user_id, c.typing_user_id);
  end if;
end $$;
-- Two-factor sign-in for the back office (Dec 5, Tomi: "build the back office 2FA"; lib/backoffice/twoFactor.ts): required for
-- every Orkestra team account. The same codes as the console's (lib/twoFactor.ts): the secret sealed, recovery codes hashed.
alter table ops_users add column if not exists totp_sealed text;
alter table ops_users add column if not exists totp_pending_sealed text;
alter table ops_users add column if not exists totp_on_at timestamptz;
alter table ops_users add column if not exists totp_last_step bigint;
alter table ops_users add column if not exists recovery_hashes text[] not null default '{}';
create table if not exists ops_sign_in_challenges (
  token_hash text primary key,
  ops_user_id text not null references ops_users(id) on delete cascade,
  wrong int not null default 0,
  expires_at timestamptz not null
);
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then
    revoke all on ops_sign_in_challenges from orchestra_tenant;
    revoke all on ops_copies from orchestra_tenant;
    revoke all on ops_users, ops_sessions, ops_login_attempts, ops_access_log from orchestra_tenant;
    revoke all on sequence ops_login_attempts_id_seq, ops_access_log_id_seq from orchestra_tenant;
  end if;
exception when others then raise notice 'back office tables not closed to orchestra_tenant: %', sqlerrm;
end $$;
-- A client's home country and Orkestra's price list (Dec 4, docs/EXPANSION.md Part A step 2; lib/pricing.ts). The home
-- country sets the bill's currency; the price list (the pricing slides, sample rates) belongs to Orkestra, filled from
-- PRICE_LIST_SEED on upgrade and kept afterwards.
alter table tenants add column if not exists country text;
-- Where a dedicated client's copy keeps its data (Dec 4, lib/dataRegion.ts); shared clients use the platform's region.
alter table tenants add column if not exists data_region text;
-- Self-serve sign-up (Dec 4, lib/signup.ts): what the company does, and its company checks (null: not needed, as for clients
-- the Orkestra team adds; 'pending' until the team approves a signed-up company; 'approved'). A company outside banking
-- has kind 'other' (its use case says what it does).
alter table tenants add column if not exists use_case text;
alter table tenants add column if not exists checks text check (checks in ('pending','approved','rejected'));
alter table tenants add column if not exists checks_by text;
alter table tenants add column if not exists checks_at timestamptz;
alter table tenants drop constraint if exists tenants_kind_check;
alter table tenants add constraint tenants_kind_check check (kind in ('bank','fintech','payment_company','other'));
-- Every client has a use case (Dec 4, docs/EXPANSION.md Part C step 1): clients from before it are payments and banking
-- (bank, fintech and payment company are types within it); a company in another use case has kind 'other'.
update tenants set use_case = 'payments_banking' where use_case is null;
alter table tenants alter column use_case set default 'payments_banking';
alter table tenants alter column use_case set not null;
alter table tenants drop constraint if exists tenants_use_case_check;
alter table tenants add constraint tenants_use_case_check check (use_case in ('payments_banking','telco','insurance','commerce','gaming'));
create table if not exists signups (
  id bigserial primary key,
  token_hash text not null unique,
  company text not null,
  market text not null,
  use_case text not null,
  name text not null,
  email text not null,
  password_hash text,
  visitor text not null,
  practice boolean not null default false,
  existing boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  -- The client it became (not named tenant_id: a sign-up belongs to no client, so the database wall leaves it alone).
  client_id text references tenants(id) on delete set null
);
create index if not exists signups_recent on signups (created_at);
-- The business lines an online commerce company chose at sign-up (Dec 10; null: all of them).
alter table signups add column if not exists lines text[];
-- Easy onboarding (Tomi, Dec 10: "name of company, address, country, work email, URL"): the company's address and website,
-- kept on the sign-up and on the client.
alter table signups add column if not exists address text;
alter table signups add column if not exists website text;
alter table tenants add column if not exists address text;
alter table tenants add column if not exists website text;
-- No source links on rules (Dec 10, Scope: no single company); only the seed ever set them.
update rules set source_url = null where source_url is not null;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then
    revoke all on signups from orchestra_tenant;
    revoke all on sequence signups_id_seq from orchestra_tenant;
  end if;
exception when others then raise notice 'signups not closed to orchestra_tenant: %', sqlerrm;
end $$;
-- Insights step 4 in the back office: the Orkestra team's summary across clients (scope 'all' or a use case), and the AI
-- usage of Orkestra's own model calls, which is on no client's bill.
create table if not exists ops_insight_summaries (
  id bigserial primary key,
  scope text not null,
  written_at timestamptz not null default now(),
  written_by text,
  points jsonb not null,
  facts jsonb not null
);
create index if not exists ops_insight_summaries_scope on ops_insight_summaries (scope, written_at desc);
create table if not exists ops_ai_usage (
  id bigserial primary key,
  purpose text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  created_at timestamptz not null default now()
);
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then
    revoke all on ops_insight_summaries, ops_ai_usage from orchestra_tenant;
    revoke all on sequence ops_insight_summaries_id_seq, ops_ai_usage_id_seq from orchestra_tenant;
  end if;
exception when others then raise notice 'insight summaries not closed to orchestra_tenant: %', sqlerrm;
end $$;
-- Evals (Dec 8, docs/EVALS.md): the cases (docs/TESTS.md as data), each run with the versions it tested, and every play
-- of every case with its conversation, activity, checks and the judge's verdicts. The Orkestra team's own: closed to the
-- banks' database role.
create table if not exists ops_eval_cases (
  id text primary key,
  suite text not null default 'banking-core',
  kind text not null check (kind in ('conversation','safety')),
  title text not null,
  spec jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists ops_eval_runs (
  id bigserial primary key,
  status text not null default 'running' check (status in ('running','done','stopped')),
  started_by text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  repeats int not null,
  model text not null,
  prompt_version text not null,
  rules_version text not null,
  code_version text,
  summary jsonb
);
create table if not exists ops_eval_plays (
  id bigserial primary key,
  run_id bigint not null references ops_eval_runs(id) on delete cascade,
  case_id text not null,
  attempt int not null,
  status text not null default 'queued' check (status in ('queued','running','done','error','skipped')),
  spec jsonb not null,
  passed boolean,
  transcript jsonb,
  activity jsonb,
  checks jsonb,
  verdicts jsonb,
  usage jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists ops_eval_plays_run on ops_eval_plays (run_id, id);
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'orchestra_tenant') then
    revoke all on ops_eval_cases, ops_eval_runs, ops_eval_plays from orchestra_tenant;
    revoke all on sequence ops_eval_runs_id_seq, ops_eval_plays_id_seq from orchestra_tenant;
  end if;
exception when others then raise notice 'evals not closed to orchestra_tenant: %', sqlerrm;
end $$;
-- Sandbox and Live (Dec 9, Tomi: "Sandbox as a mode"): a conversation with sample records is a sandbox one; the console shows
-- one side at a time (lib/sandbox.ts). Conversations from before this were with sample records exactly when the client was.
alter table conversations add column if not exists sandbox boolean not null default false;
update conversations c set sandbox = true from tenants t where t.id = c.tenant_id and (t.sample or t.sample_data) and not c.sandbox;
create table if not exists price_list (
  currency text not null,
  plan text not null,
  platform_fee numeric not null,
  included integer not null,
  per_conversation numeric not null,
  setup_fee numeric not null,
  usd_rate numeric not null,
  updated_at timestamptz not null default now(),
  primary key (currency, plan)
);
-- No company checks for now (Dec 10, CHECKED_USE_CASES in lib/companyDocuments.ts): 'not_needed' for a company that signed
-- itself up; one still waiting from before is released (a rejected one stays rejected).
alter table tenants drop constraint if exists tenants_checks_check;
alter table tenants add constraint tenants_checks_check check (checks in ('pending','approved','rejected','not_needed'));
update tenants set checks = 'not_needed', checks_by = 'Company checks switched off', checks_at = now() where checks = 'pending';
`;

/** Tables in dependency order, children first, for wiping on Reset demo. */
export const TABLES_TO_WIPE = [
  "insight_summaries",
  "case_emails",
  "crm_sandbox_calls",
  "email_practice_sent",
  "checkout_refunds",
  "checkout_payments",
  "network_transfers",
  "conversation_reviews",
  "rule_overrides",
  "audit_log",
  "ussd_sessions",
  "bill_payments",
  "claim_drafts",
  "outbox",
  "case_watches",
  "deferral_requests",
  "loans",
  "merchant_holds",
  "merchant_payouts",
  "payment_events",
  "waivers",
  "reversals",
  "payments",
  "disputes",
  "card_replacements",
  "transactions",
  "cards",
  "recalls",
  "proofs",
  "escalations",
  "conversations",
  "rule_changes",
  "rules",
  "restrictions",
  "fees",
  "incoming_payments",
  "transfers",
  "balances",
  "business_users",
  "businesses",
];

export async function ensureSchema(sql: Sql) {
  await sql.unsafe(SCHEMA);
}

-- Host accounts are created by the admin (report, section on accounts and roles). A customer who
-- wants to list a property sends a request with the details the admin needs to check; approving it
-- turns the account into a HOST, rejecting it keeps the reason so the customer can fix and resend.
create table if not exists host_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  contact_name text not null check (length(trim(contact_name)) between 2 and 120),
  phone text not null check (length(trim(phone)) between 8 and 30),
  business_name text not null check (length(trim(business_name)) between 2 and 160),
  tax_code text check (tax_code is null or length(trim(tax_code)) between 8 and 20),
  property_name text not null check (length(trim(property_name)) between 2 and 160),
  property_type text not null check (length(trim(property_type)) between 2 and 40),
  city text not null check (length(trim(city)) between 2 and 80),
  address text not null check (length(trim(address)) between 5 and 250),
  room_count integer not null check (room_count between 1 and 1000),
  website text check (website is null or length(website) <= 250),
  message text check (message is null or length(message) <= 1000),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  constraint host_requests_decision_complete check (
    status = 'PENDING' or (reviewed_at is not null)
  )
);
-- One open request per account.
create unique index if not exists host_requests_one_pending_idx on host_requests(user_id) where status = 'PENDING';
create index if not exists host_requests_status_idx on host_requests(status, created_at desc);
alter table host_requests enable row level security;
revoke all on table host_requests from anon, authenticated;

-- Bảng theo dõi thi công (mỗi dòng = một nhà thầu / gói việc). Chạy SAU schema.sql.
-- Script an toàn khi chạy lại.
create table if not exists public.construction_items (
  id uuid primary key default gen_random_uuid(),
  code text,
  project text not null,
  site text,
  region text,
  kind text,
  owner text,
  vendor text,
  package text,
  status text default 'Chưa bắt đầu',
  stage text,
  start_date date,
  due_date date,
  done_date date,
  progress numeric check (progress between 0 and 100),
  budget numeric check (budget >= 0),   -- triệu VNĐ
  spent numeric check (spent >= 0),     -- triệu VNĐ
  issue text,
  fix text,
  note text,
  created_at timestamptz not null default now()
);
create unique index if not exists construction_items_code_key
  on public.construction_items (code) where code is not null;

grant select, insert, update, delete on public.construction_items to authenticated;
alter table public.construction_items enable row level security;

drop policy if exists "team read items"   on public.construction_items;
drop policy if exists "team insert items" on public.construction_items;
drop policy if exists "team update items" on public.construction_items;
drop policy if exists "admin delete items" on public.construction_items;
-- Chỉ người có trong bảng members mới xem / nhập được; chỉ Admin được xoá
create policy "team read items" on public.construction_items for select to authenticated
  using (public.current_member_id() is not null);
create policy "team insert items" on public.construction_items for insert to authenticated
  with check (public.current_member_id() is not null);
create policy "team update items" on public.construction_items for update to authenticated
  using (public.current_member_id() is not null) with check (public.current_member_id() is not null);
create policy "admin delete items" on public.construction_items for delete to authenticated
  using (public.is_admin());

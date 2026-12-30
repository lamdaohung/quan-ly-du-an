-- Bảng theo dõi Brand đầu tư quầy kệ. Chạy SAU schema.sql. An toàn khi chạy lại.
-- Các hạn D+7, D+10, D+20 do ứng dụng tự tính, không lưu trong bảng.
create table if not exists public.brand_items (
  id uuid primary key default gen_random_uuid(),
  project text not null,
  location text,
  brand_wall text,          -- Brand quầy VÁCH
  brand_island text,        -- Brand quầy ĐẢO
  d_date date not null,     -- ngày Brand xác nhận đầu tư
  design1_date date,        -- NCC khảo sát gửi thiết kế lần 1
  design2_date date,        -- lần 2
  confirm_date date,        -- I&D xác nhận thiết kế
  drawing_url text check (drawing_url is null or drawing_url ~* '^https?://'),
  build_date date,          -- Brand vào thi công
  done_date date,           -- hoàn thành lắp quầy kệ
  note text,
  created_at timestamptz not null default now()
);
-- Ngành hàng (bổ sung sau)
alter table public.brand_items add column if not exists category text
  check (category in ('AV', 'ICT', 'SDA', 'RAC', 'WM', 'REF'));

grant select, insert, update, delete on public.brand_items to authenticated;
alter table public.brand_items enable row level security;

drop policy if exists "team read brand"    on public.brand_items;
drop policy if exists "team insert brand"  on public.brand_items;
drop policy if exists "team update brand"  on public.brand_items;
drop policy if exists "admin delete brand" on public.brand_items;
create policy "team read brand" on public.brand_items for select to authenticated
  using (public.current_member_id() is not null);
create policy "team insert brand" on public.brand_items for insert to authenticated
  with check (public.current_member_id() is not null);
create policy "team update brand" on public.brand_items for update to authenticated
  using (public.current_member_id() is not null) with check (public.current_member_id() is not null);
create policy "admin delete brand" on public.brand_items for delete to authenticated
  using (public.is_admin());

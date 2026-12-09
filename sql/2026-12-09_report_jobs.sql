-- 메일 리포트 작업 (메이크 대체, 2026-12-09) — memox DB (ymghmfkqctckxxysxkvy)
-- 한 주문 = 한 작업. Claude 한 단계마다 한 번 호출하고, 중간 결과(ctx)를 여기 저장한 뒤 다음 단계를 다시 부른다.
create table if not exists report_jobs (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique,
  product text not null,                 -- light · premium · saju · saju_premium
  status text not null default 'queued', -- queued · running · done · failed · dry_done(메일 설정 전)
  pos int not null default 0,            -- 다음에 할 단계 번호
  ctx jsonb not null default '{}'::jsonb,-- 주문 값 · 변수 · 단계 결과
  attempts int not null default 0,
  error text,
  pdf_path text,
  mailed_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table report_jobs enable row level security;
revoke all on report_jobs from anon, authenticated;
grant all on report_jobs to service_role;
insert into storage.buckets (id, name, public) values ('reports', 'reports', false) on conflict (id) do nothing;
select 'ok';

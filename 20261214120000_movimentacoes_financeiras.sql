-- =====================================================================
-- RK Imports — Registro de Movimentações Financeiras
--
-- Migração ADITIVA: só cria tabelas, funções, bucket e permissões novas.
-- Não altera nenhuma tabela existente, nenhum cálculo do caixa, das vendas,
-- das despesas ou do dashboard. Os registros daqui NÃO mexem no saldo da
-- empresa (é um livro de anotações entre os sócios, separado do caixa).
--
-- Pode rodar no SQL Editor do Supabase de uma vez. Se rodar de novo, não
-- duplica nada (usa "if not exists" / "or replace").
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------

-- Movimentação (uma "anotação" completa da operação)
create table if not exists public.fin_records (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (length(trim(title)) > 0),
  description    text,
  occurred_on    date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  total_amount   numeric(12,2) check (total_amount is null or total_amount >= 0),
  purpose        text,                                   -- destino / finalidade
  responsible_id uuid not null default auth.uid() references public.owners(user_id) on delete restrict,
  status         text not null default 'pendente'
                 check (status in ('pendente', 'parcial', 'regularizado', 'concluido')),
  notes          text,                                   -- anotações complementares
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users(id) on delete restrict,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users(id) on delete restrict
);
create index if not exists fin_records_occurred_idx on public.fin_records (occurred_on desc, created_at desc);

comment on table public.fin_records is
  'Registro de movimentações financeiras entre os sócios (retiradas do caixa, dinheiro pessoal, pagamentos compartilhados). Não altera o caixa.';

-- Linhas da movimentação: de onde veio o dinheiro (origem) e para onde foi (destino).
-- Vários participantes = várias linhas de origem.
create table if not exists public.fin_record_lines (
  id          uuid primary key default gen_random_uuid(),
  record_id   uuid not null references public.fin_records(id) on delete cascade,
  kind        text not null check (kind in ('origem', 'destino')),
  party_type  text check (party_type in ('caixa', 'socio', 'outro')),     -- só na origem
  party_owner uuid references public.owners(user_id) on delete restrict,
  party_name  text,
  description text,
  amount      numeric(12,2) not null check (amount >= 0),
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete restrict,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete restrict,
  check (kind = 'destino' or party_type is not null),
  check (party_type is distinct from 'socio' or party_owner is not null)
);
create index if not exists fin_record_lines_record_idx on public.fin_record_lines (record_id, kind, sort);

-- Devoluções: quem deve devolver, para quem, e quanto.
create table if not exists public.fin_returns (
  id             uuid primary key default gen_random_uuid(),
  record_id      uuid not null references public.fin_records(id) on delete cascade,
  debtor_type    text not null check (debtor_type in ('caixa', 'socio', 'outro')),
  debtor_owner   uuid references public.owners(user_id) on delete restrict,
  debtor_name    text,
  creditor_type  text not null check (creditor_type in ('caixa', 'socio', 'outro')),
  creditor_owner uuid references public.owners(user_id) on delete restrict,
  creditor_name  text,
  amount_due     numeric(12,2) not null check (amount_due > 0),
  description    text,
  sort           int not null default 0,
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users(id) on delete restrict,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users(id) on delete restrict,
  check (debtor_type is distinct from 'socio' or debtor_owner is not null),
  check (creditor_type is distinct from 'socio' or creditor_owner is not null)
);
create index if not exists fin_returns_record_idx on public.fin_returns (record_id, sort);

-- Valores já devolvidos (cada devolução pode ser paga em partes).
create table if not exists public.fin_return_payments (
  id         uuid primary key default gen_random_uuid(),
  return_id  uuid not null references public.fin_returns(id) on delete cascade,
  amount     numeric(12,2) not null check (amount > 0),
  paid_on    date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  notes      text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete restrict
);
create index if not exists fin_return_payments_return_idx on public.fin_return_payments (return_id, paid_on);

-- Comprovantes (arquivos ficam no bucket privado "comprovantes").
create table if not exists public.fin_attachments (
  id         uuid primary key default gen_random_uuid(),
  record_id  uuid not null references public.fin_records(id) on delete cascade,
  path       text not null unique,
  file_name  text not null,
  mime_type  text,
  size_bytes bigint,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict
);
create index if not exists fin_attachments_record_idx on public.fin_attachments (record_id, created_at);

-- ---------------------------------------------------------------------
-- 2. Regras
-- ---------------------------------------------------------------------

-- Status automático pelas devoluções:
--   nada devolvido → pendente; parte → parcial; tudo → regularizado.
-- "Concluído" é escolhido à mão e encerra a movimentação (não muda sozinho).
-- Sem devoluções cadastradas, vale o status escolhido à mão.
create or replace function public.fin_refresh_status(p_record uuid)
returns void language plpgsql set search_path = '' as $$
declare v_due numeric; v_paid numeric; v_status text; v_new text;
begin
  select status into v_status from public.fin_records where id = p_record;
  if v_status is null or v_status = 'concluido' then return; end if;
  select coalesce(sum(r.amount_due), 0) into v_due from public.fin_returns r where r.record_id = p_record;
  if v_due = 0 then return; end if;
  select coalesce(sum(p.amount), 0) into v_paid
    from public.fin_return_payments p join public.fin_returns r on r.id = p.return_id
   where r.record_id = p_record;
  v_new := case when v_paid <= 0 then 'pendente' when v_paid < v_due then 'parcial' else 'regularizado' end;
  if v_new <> v_status then
    update public.fin_records set status = v_new where id = p_record;
  end if;
end $$;

-- Não deixa devolver mais do que o devido, nem baixar o devido abaixo do já devolvido.
create or replace function public.tg_fin_payments_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_due numeric; v_paid numeric;
begin
  select amount_due into v_due from public.fin_returns where id = new.return_id;
  select coalesce(sum(amount), 0) into v_paid from public.fin_return_payments
   where return_id = new.return_id and id <> new.id;
  if v_paid + new.amount > v_due + 0.004 then
    raise exception 'Valor maior que o pendente desta devolução (pendente: %).', 'R$ ' || replace(to_char(v_due - v_paid, 'FM999999990.00'), '.', ',');
  end if;
  return new;
end $$;

create or replace function public.tg_fin_returns_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_paid numeric;
begin
  select coalesce(sum(amount), 0) into v_paid from public.fin_return_payments where return_id = new.id;
  if new.amount_due + 0.004 < v_paid then
    raise exception 'O valor da devolução não pode ser menor que o já devolvido (%).', 'R$ ' || replace(to_char(v_paid, 'FM999999990.00'), '.', ',');
  end if;
  return new;
end $$;

create or replace function public.tg_fin_returns_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform public.fin_refresh_status(coalesce(new.record_id, old.record_id));
  return null;
end $$;

create or replace function public.tg_fin_payments_status()
returns trigger language plpgsql set search_path = '' as $$
declare v_record uuid;
begin
  select record_id into v_record from public.fin_returns where id = coalesce(new.return_id, old.return_id);
  if v_record is not null then perform public.fin_refresh_status(v_record); end if;
  return null;
end $$;

-- Salva a movimentação inteira (dados + origens + destinos + devoluções) de uma vez.
-- Roda com as permissões de quem chamou (RLS vale normalmente).
create or replace function public.fin_save_record(p jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_id   uuid := nullif(p->>'id', '')::uuid;
  v_keep uuid[];
  x      jsonb;
  i      int;
  v_rid  uuid;
begin
  if v_id is null then
    insert into public.fin_records (title, description, occurred_on, total_amount, purpose, responsible_id, status, notes)
    values (trim(p->>'title'), nullif(trim(p->>'description'), ''), (p->>'occurred_on')::date,
            nullif(p->>'total_amount', '')::numeric, nullif(trim(p->>'purpose'), ''),
            coalesce(nullif(p->>'responsible_id', '')::uuid, auth.uid()),
            coalesce(nullif(p->>'status', ''), 'pendente'), nullif(trim(p->>'notes'), ''))
    returning id into v_id;
  else
    update public.fin_records set
      title = trim(p->>'title'), description = nullif(trim(p->>'description'), ''),
      occurred_on = (p->>'occurred_on')::date, total_amount = nullif(p->>'total_amount', '')::numeric,
      purpose = nullif(trim(p->>'purpose'), ''), responsible_id = (p->>'responsible_id')::uuid,
      status = coalesce(nullif(p->>'status', ''), status), notes = nullif(trim(p->>'notes'), '')
    where id = v_id;
    if not found then raise exception 'Movimentação não encontrada.'; end if;
  end if;

  -- Origens e destinos
  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_keep
    from jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) e where nullif(e->>'id', '') is not null;
  delete from public.fin_record_lines where record_id = v_id and not (id = any(v_keep));
  i := 0;
  for x in select * from jsonb_array_elements(coalesce(p->'lines', '[]'::jsonb)) loop
    i := i + 1;
    if nullif(x->>'id', '') is not null then
      update public.fin_record_lines set kind = x->>'kind', party_type = nullif(x->>'party_type', ''),
        party_owner = nullif(x->>'party_owner', '')::uuid, party_name = nullif(trim(x->>'party_name'), ''),
        description = nullif(trim(x->>'description'), ''), amount = (x->>'amount')::numeric, sort = i
      where id = (x->>'id')::uuid and record_id = v_id;
    else
      insert into public.fin_record_lines (record_id, kind, party_type, party_owner, party_name, description, amount, sort)
      values (v_id, x->>'kind', nullif(x->>'party_type', ''), nullif(x->>'party_owner', '')::uuid,
              nullif(trim(x->>'party_name'), ''), nullif(trim(x->>'description'), ''), (x->>'amount')::numeric, i);
    end if;
  end loop;

  -- Devoluções (uma devolução que já tem valores devolvidos não pode ser removida)
  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_keep
    from jsonb_array_elements(coalesce(p->'returns', '[]'::jsonb)) e where nullif(e->>'id', '') is not null;
  if exists (select 1 from public.fin_returns r join public.fin_return_payments pp on pp.return_id = r.id
              where r.record_id = v_id and not (r.id = any(v_keep))) then
    raise exception 'Uma devolução removida já tem valores devolvidos. Exclua esses valores primeiro.';
  end if;
  delete from public.fin_returns where record_id = v_id and not (id = any(v_keep));
  i := 0;
  for x in select * from jsonb_array_elements(coalesce(p->'returns', '[]'::jsonb)) loop
    i := i + 1;
    v_rid := nullif(x->>'id', '')::uuid;
    if v_rid is not null then
      update public.fin_returns set
        debtor_type = x->>'debtor_type', debtor_owner = nullif(x->>'debtor_owner', '')::uuid, debtor_name = nullif(trim(x->>'debtor_name'), ''),
        creditor_type = x->>'creditor_type', creditor_owner = nullif(x->>'creditor_owner', '')::uuid, creditor_name = nullif(trim(x->>'creditor_name'), ''),
        amount_due = (x->>'amount_due')::numeric, description = nullif(trim(x->>'description'), ''), sort = i
      where id = v_rid and record_id = v_id;
    else
      insert into public.fin_returns (record_id, debtor_type, debtor_owner, debtor_name, creditor_type, creditor_owner, creditor_name, amount_due, description, sort)
      values (v_id, x->>'debtor_type', nullif(x->>'debtor_owner', '')::uuid, nullif(trim(x->>'debtor_name'), ''),
              x->>'creditor_type', nullif(x->>'creditor_owner', '')::uuid, nullif(trim(x->>'creditor_name'), ''),
              (x->>'amount_due')::numeric, nullif(trim(x->>'description'), ''), i);
    end if;
  end loop;

  perform public.fin_refresh_status(v_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 3. Triggers (quem criou/editou + auditoria + status)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['fin_records', 'fin_record_lines', 'fin_returns', 'fin_return_payments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit_fields', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tg_set_audit_fields()', t || '_audit_fields', t);
  end loop;
  foreach t in array array['fin_records', 'fin_record_lines', 'fin_returns', 'fin_return_payments', 'fin_attachments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.tg_audit_log()', t || '_audit', t);
  end loop;
end $$;

drop trigger if exists fin_attachments_created on public.fin_attachments;
create trigger fin_attachments_created before insert on public.fin_attachments
  for each row execute function public.tg_set_created_fields();

drop trigger if exists fin_payments_guard on public.fin_return_payments;
create trigger fin_payments_guard before insert or update on public.fin_return_payments
  for each row execute function public.tg_fin_payments_guard();
drop trigger if exists fin_returns_guard on public.fin_returns;
create trigger fin_returns_guard before update on public.fin_returns
  for each row execute function public.tg_fin_returns_guard();
drop trigger if exists fin_returns_status on public.fin_returns;
create trigger fin_returns_status after insert or update or delete on public.fin_returns
  for each row execute function public.tg_fin_returns_status();
drop trigger if exists fin_payments_status on public.fin_return_payments;
create trigger fin_payments_status after insert or update or delete on public.fin_return_payments
  for each row execute function public.tg_fin_payments_status();

-- ---------------------------------------------------------------------
-- 4. Segurança: só os dois sócios leem e escrevem
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['fin_records', 'fin_record_lines', 'fin_returns', 'fin_return_payments', 'fin_attachments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_owners_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_owners_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_owners_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_owners_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_owner()))', t || '_owners_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_owner()))', t || '_owners_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()))', t || '_owners_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_owner()))', t || '_owners_delete', t);
  end loop;
end $$;

revoke execute on function public.fin_save_record(jsonb) from public, anon;
revoke execute on function public.fin_refresh_status(uuid) from public, anon;
grant execute on function public.fin_save_record(jsonb) to authenticated;
grant execute on function public.fin_refresh_status(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Comprovantes: bucket PRIVADO "comprovantes" (só os sócios veem)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('comprovantes', 'comprovantes', false, 15728640,
            array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf',
                  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  'text/plain'])
    on conflict (id) do nothing;

    drop policy if exists comprovantes_owners_select on storage.objects;
    drop policy if exists comprovantes_owners_insert on storage.objects;
    drop policy if exists comprovantes_owners_update on storage.objects;
    drop policy if exists comprovantes_owners_delete on storage.objects;
    execute $p$create policy comprovantes_owners_select on storage.objects for select to authenticated
      using (bucket_id = 'comprovantes' and (select public.is_owner()))$p$;
    execute $p$create policy comprovantes_owners_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'comprovantes' and (select public.is_owner()))$p$;
    execute $p$create policy comprovantes_owners_update on storage.objects for update to authenticated
      using (bucket_id = 'comprovantes' and (select public.is_owner())) with check (bucket_id = 'comprovantes' and (select public.is_owner()))$p$;
    execute $p$create policy comprovantes_owners_delete on storage.objects for delete to authenticated
      using (bucket_id = 'comprovantes' and (select public.is_owner()))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Realtime (a tela de um sócio atualiza quando o outro salva)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['fin_records', 'fin_record_lines', 'fin_returns', 'fin_return_payments', 'fin_attachments'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

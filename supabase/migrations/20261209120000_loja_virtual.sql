-- =====================================================================
-- RK Imports — Loja Virtual (migração ADITIVA)
--
-- O que esta migração faz:
--   * Cria tabelas NOVAS (prefixo store_) para o site público.
--   * Cria funções públicas que expõem SOMENTE dados de vitrine
--     (nunca custo, margem, fornecedor, IMEI, vendas ou dados de clientes).
--   * Cria o bucket "loja" para as fotos dos produtos.
--
-- O que esta migração NÃO faz:
--   * Não altera nenhuma tabela, coluna, trigger, função ou cálculo existente.
--   * Não apaga nem modifica nenhum dado.
--
-- Integração com o sistema:
--   * Cada anúncio (store_listings) aponta para um produto de public.products.
--     Nome, marca, modelo, armazenamento, cor, condição e PREÇO vêm do cadastro
--     do produto (sem duplicar). O anúncio só guarda o que é de vitrine:
--     fotos, descrição, especificações, garantia, promoção.
--   * A disponibilidade é calculada na hora a partir do estoque real
--     (IMEIs "em_estoque" ou saldo por quantidade). Quando uma venda é
--     registrada no sistema, o site já mostra o novo saldo — sem sincronização.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Categorias da loja
-- ---------------------------------------------------------------------
create table public.store_categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name        text not null check (length(trim(name)) between 1 and 60),
  description text check (description is null or length(description) <= 300),
  sort        integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete restrict,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete restrict
);

insert into public.store_categories (slug, name, sort) values
  ('iphones-lacrados',  'iPhones lacrados',  10),
  ('iphones-seminovos', 'iPhones seminovos', 20),
  ('ipads',             'iPads',             30),
  ('apple-watch',       'Apple Watch',       40),
  ('airpods',           'AirPods',           50),
  ('macbooks',          'MacBooks',          60),
  ('jbl',               'JBL',               70),
  ('acessorios',        'Acessórios',        80),
  ('outros-importados', 'Outros importados', 90);

-- ---------------------------------------------------------------------
-- 2. Anúncios (produto do sistema publicado na loja)
-- ---------------------------------------------------------------------
create table public.store_listings (
  id                 uuid primary key default gen_random_uuid(),
  product_id         uuid not null unique references public.products(id) on delete restrict,
  category_id        uuid references public.store_categories(id) on delete set null,
  slug               text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  published          boolean not null default false,
  title              text check (title is null or length(title) <= 120),   -- vazio = nome do produto
  subtitle           text check (subtitle is null or length(subtitle) <= 160),
  description        text check (description is null or length(description) <= 4000),
  specs              jsonb not null default '[]'::jsonb check (jsonb_typeof(specs) = 'array'),
  colors             text[] not null default '{}',                          -- vazio = cor do produto
  photos             text[] not null default '{}' check (cardinality(photos) <= 12),
  warranty           text check (warranty is null or length(warranty) <= 200),
  conservation       text check (conservation is null or length(conservation) <= 200),
  battery_health     smallint check (battery_health between 0 and 100),     -- vazio = usa a dos IMEIs
  promo_price        numeric(12,2) check (promo_price is null or promo_price >= 0),
  promo_until        date,
  featured           boolean not null default false,  -- vitrine da página inicial
  is_launch          boolean not null default false,  -- "Lançamentos"
  show_when_sold_out boolean not null default true,   -- mostrar como "Esgotado / sob encomenda"
  sort               integer not null default 0,
  published_at       timestamptz,
  created_at         timestamptz not null default now(),
  created_by         uuid references auth.users(id) on delete restrict,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users(id) on delete restrict
);
create index store_listings_published_idx on public.store_listings (published, sort);
create index store_listings_category_idx  on public.store_listings (category_id);

comment on table public.store_listings is
  'Produtos do sistema publicados na loja. Preço e dados técnicos vêm de public.products; disponibilidade vem do estoque real.';

create or replace function public.tg_store_listings_published_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.published and (tg_op = 'INSERT' or not old.published) then
    new.published_at := now();
  end if;
  return new;
end $$;

create trigger store_listings_published_at
  before insert or update on public.store_listings
  for each row execute function public.tg_store_listings_published_at();

-- ---------------------------------------------------------------------
-- 3. Banners, depoimentos e configurações
-- ---------------------------------------------------------------------
create table public.store_banners (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (length(trim(title)) between 1 and 120),
  subtitle   text check (subtitle is null or length(subtitle) <= 200),
  image_url  text,
  cta_label  text check (cta_label is null or length(cta_label) <= 40),
  cta_link   text check (cta_link is null or length(cta_link) <= 300),
  sort       integer not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete restrict
);

-- Somente feedbacks REAIS cadastrados pelos sócios (nada é pré-preenchido).
create table public.store_testimonials (
  id            uuid primary key default gen_random_uuid(),
  customer_name text not null check (length(trim(customer_name)) between 1 and 80),
  city          text check (city is null or length(city) <= 80),
  product_label text check (product_label is null or length(product_label) <= 80),
  text          text not null check (length(trim(text)) between 1 and 800),
  rating        smallint not null default 5 check (rating between 1 and 5),
  photo_url     text,
  published     boolean not null default false,
  sort          integer not null default 0,
  created_at    timestamptz not null default now(),
  created_by    uuid references auth.users(id) on delete restrict,
  updated_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id) on delete restrict
);

create table public.store_settings (
  id                uuid primary key default gen_random_uuid(),
  singleton         boolean not null default true unique check (singleton),
  store_name        text not null default 'RK Imports',
  slogan            text not null default 'Tecnologia sem limites.',
  hero_title        text not null default 'Seu próximo iPhone está aqui.',
  hero_subtitle     text not null default 'Tecnologia, qualidade e confiança em cada compra.',
  whatsapp          text check (whatsapp is null or whatsapp ~ '^[0-9]{10,15}$'),  -- só dígitos, com DDI (55...)
  instagram         text default 'rkimportss0',
  email             text,
  address           text,
  opening_hours     text,
  about             text,
  warranty_text     text,
  provenance_text   text,
  differentials     jsonb not null default '[]'::jsonb check (jsonb_typeof(differentials) = 'array'),
  -- Simulador: installment_rates[n] = acréscimo TOTAL (%) para pagar em n parcelas.
  -- Ex.: {0,0,0,4.5,5.9,...} → 1x a 3x sem acréscimo, 4x com 4,5%...
  installment_rates numeric(6,2)[] not null default '{}' check (cardinality(installment_rates) <= 24),
  installment_note  text,
  seo_description   text,
  created_at        timestamptz not null default now(),
  created_by        uuid references auth.users(id) on delete restrict,
  updated_at        timestamptz not null default now(),
  updated_by        uuid references auth.users(id) on delete restrict
);

insert into public.store_settings (differentials) values ('[
  {"title": "Procedência garantida", "text": "Aparelhos originais, com nota e origem comprovada."},
  {"title": "Garantia", "text": "Todos os produtos saem com garantia e suporte da RK Imports."},
  {"title": "Atendimento próximo", "text": "Fale direto com a gente pelo WhatsApp, antes e depois da compra."},
  {"title": "Seu usado vale como entrada", "text": "Avaliamos seu iPhone para usar na troca por um novo."}
]'::jsonb);

-- ---------------------------------------------------------------------
-- 4. Solicitações vindas do site (encomenda, troca, compra)
--    Dados pessoais ficam só para os sócios (nunca públicos).
-- ---------------------------------------------------------------------
create table public.store_requests (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('encomenda', 'troca', 'compra')),
  name       text check (name is null or length(name) <= 120),
  phone      text check (phone is null or length(phone) <= 30),
  payload    jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and length(payload::text) <= 6000),
  status     text not null default 'nova' check (status in ('nova', 'em_atendimento', 'concluida', 'descartada')),
  notes      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete restrict
);
create index store_requests_created_idx on public.store_requests (created_at desc);

create or replace function public.tg_store_requests_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.created_at := old.created_at;
  new.kind := old.kind;
  new.payload := old.payload;
  return new;
end $$;

create trigger store_requests_touch
  before update on public.store_requests
  for each row execute function public.tg_store_requests_touch();

-- ---------------------------------------------------------------------
-- 5. Auditoria (reaproveita os triggers existentes, sem alterá-los)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['store_categories','store_listings','store_banners','store_testimonials','store_settings'] loop
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tg_set_audit_fields()', t || '_audit_fields', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.tg_audit_log()', t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. RLS: sócios gerenciam tudo; público NÃO acessa as tabelas diretamente
-- ---------------------------------------------------------------------
alter table public.store_categories   enable row level security;
alter table public.store_listings     enable row level security;
alter table public.store_banners      enable row level security;
alter table public.store_testimonials enable row level security;
alter table public.store_settings     enable row level security;
alter table public.store_requests     enable row level security;

do $$
declare t text;
begin
  foreach t in array array['store_categories','store_listings','store_banners','store_testimonials','store_settings','store_requests'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_owner()))', t || '_owners_select', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()))', t || '_owners_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_owner()))', t || '_owners_delete', t);
  end loop;
  -- Inserção pelos sócios (solicitações entram só pela função pública).
  foreach t in array array['store_categories','store_listings','store_banners','store_testimonials'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_owner()))', t || '_owners_insert', t);
  end loop;
end $$;

revoke all on table public.store_categories, public.store_listings, public.store_banners,
  public.store_testimonials, public.store_settings, public.store_requests from anon;
grant select, insert, update, delete on table public.store_categories, public.store_listings,
  public.store_banners, public.store_testimonials, public.store_requests to authenticated;
grant select, update on table public.store_settings to authenticated;

-- ---------------------------------------------------------------------
-- 7. Funções públicas (vitrine). SECURITY DEFINER com lista fechada de
--    campos: custo, margem, IMEI, fornecedor, vendas e clientes NUNCA saem.
-- ---------------------------------------------------------------------

-- Um anúncio no formato público.
create or replace function public._store_listing_json(l public.store_listings)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'slug',          l.slug,
    'title',         coalesce(nullif(trim(l.title), ''), p.name),
    'subtitle',      l.subtitle,
    'description',   l.description,
    'specs',         l.specs,
    'photos',        to_jsonb(l.photos),
    'warranty',      l.warranty,
    'conservation',  l.conservation,
    'brand',         p.brand,
    'model',         p.model,
    'storage',       p.storage,
    'colors',        to_jsonb(case when cardinality(l.colors) > 0 then l.colors
                                   when p.color is not null then array[p.color] else '{}'::text[] end),
    'condition',     p.condition,
    'category',      c.slug,
    'category_name', c.name,
    'price',         p.default_price,
    'promo_price',   case when l.promo_price is not null and l.promo_price < p.default_price
                           and (l.promo_until is null or l.promo_until >= (now() at time zone 'America/Sao_Paulo')::date)
                          then l.promo_price end,
    'promo_until',   l.promo_until,
    'available',     st.available,
    'battery_min',   coalesce(l.battery_health, st.battery_min),
    'battery_max',   coalesce(l.battery_health, st.battery_max),
    'featured',      l.featured,
    'is_launch',     l.is_launch,
    'sort',          l.sort,
    'published_at',  l.published_at
  )
  from public.products p
  left join public.store_categories c on c.id = l.category_id and c.active
  cross join lateral (
    select
      case when p.control = 'imei'
           then (select count(*)::int from public.product_units u where u.product_id = p.id and u.status = 'em_estoque')
           else p.stock_qty end as available,
      (select min(u.battery_health) from public.product_units u where u.product_id = p.id and u.status = 'em_estoque') as battery_min,
      (select max(u.battery_health) from public.product_units u where u.product_id = p.id and u.status = 'em_estoque') as battery_max
  ) st
  where p.id = l.product_id
$$;

-- Configurações seguras para o público.
create or replace function public._store_settings_json()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'store_name', s.store_name, 'slogan', s.slogan,
    'hero_title', s.hero_title, 'hero_subtitle', s.hero_subtitle,
    'whatsapp', s.whatsapp, 'instagram', s.instagram, 'email', s.email,
    'address', s.address, 'opening_hours', s.opening_hours, 'about', s.about,
    'warranty_text', s.warranty_text, 'provenance_text', s.provenance_text,
    'differentials', s.differentials,
    'installment_rates', to_jsonb(s.installment_rates), 'installment_note', s.installment_note,
    'seo_description', s.seo_description
  )
  from public.store_settings s
  limit 1
$$;

-- Catálogo completo publicado (produtos ativos e publicados).
create or replace function public.store_public_catalog()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by (x.j->>'available')::int > 0 desc, (x.j->>'sort')::int, x.j->>'title'), '[]'::jsonb)
  from (
    select public._store_listing_json(l) as j
    from public.store_listings l
    join public.products p on p.id = l.product_id
    where l.published and p.active
  ) x
  where (x.j->>'available')::int > 0
     or exists (select 1 from public.store_listings l2 where l2.slug = x.j->>'slug' and l2.show_when_sold_out)
$$;

-- Tudo o que a página inicial precisa, numa chamada.
create or replace function public.store_public_home()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'settings',     public._store_settings_json(),
    'categories',   coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'description', c.description) order by c.sort, c.name)
                              from public.store_categories c where c.active), '[]'::jsonb),
    'banners',      coalesce((select jsonb_agg(jsonb_build_object('title', b.title, 'subtitle', b.subtitle, 'image_url', b.image_url,
                                                                  'cta_label', b.cta_label, 'cta_link', b.cta_link) order by b.sort)
                              from public.store_banners b where b.active), '[]'::jsonb),
    'testimonials', coalesce((select jsonb_agg(jsonb_build_object('customer_name', t.customer_name, 'city', t.city,
                                                                  'product_label', t.product_label, 'text', t.text,
                                                                  'rating', t.rating, 'photo_url', t.photo_url) order by t.sort, t.created_at desc)
                              from public.store_testimonials t where t.published), '[]'::jsonb),
    'catalog',      public.store_public_catalog()
  )
$$;

-- Página de um produto.
create or replace function public.store_public_product(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public._store_listing_json(l)
  from public.store_listings l
  join public.products p on p.id = l.product_id
  where l.slug = p_slug and l.published and p.active
$$;

-- Solicitação enviada pelo site (encomenda / troca / compra).
-- Registra para os sócios acompanharem no painel; o atendimento segue no WhatsApp.
create or replace function public.store_submit_request(p_kind text, p_name text, p_phone text, p_payload jsonb)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '');
begin
  if p_kind not in ('encomenda', 'troca', 'compra') then
    raise exception 'Tipo de solicitação inválido.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or length(p_payload::text) > 6000 then
    raise exception 'Solicitação inválida.';
  end if;
  -- Proteção simples contra abuso: no máximo 30 solicitações por hora no total
  -- e 5 por hora para o mesmo telefone.
  if (select count(*) from public.store_requests r where r.created_at > now() - interval '1 hour') >= 30
     or (v_phone is not null and (select count(*) from public.store_requests r
                                   where r.phone = v_phone and r.created_at > now() - interval '1 hour') >= 5) then
    raise exception 'Muitas solicitações agora. Fale direto pelo WhatsApp.';
  end if;

  insert into public.store_requests (kind, name, phone, payload)
  values (p_kind, left(nullif(trim(p_name), ''), 120), left(v_phone, 30), p_payload)
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public._store_listing_json(public.store_listings) from public, anon, authenticated;
revoke execute on function public._store_settings_json() from public, anon, authenticated;
grant execute on function public.store_public_catalog()                     to anon, authenticated;
grant execute on function public.store_public_home()                        to anon, authenticated;
grant execute on function public.store_public_product(text)                 to anon, authenticated;
grant execute on function public.store_submit_request(text, text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Fotos: bucket público "loja" (leitura pública, escrita só dos sócios)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('loja', 'loja', true, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
    on conflict (id) do nothing;

    execute $p$create policy loja_owners_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'loja' and (select public.is_owner()))$p$;
    execute $p$create policy loja_owners_update on storage.objects for update to authenticated
      using (bucket_id = 'loja' and (select public.is_owner())) with check (bucket_id = 'loja' and (select public.is_owner()))$p$;
    execute $p$create policy loja_owners_delete on storage.objects for delete to authenticated
      using (bucket_id = 'loja' and (select public.is_owner()))$p$;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 9. Realtime (painel atualiza sozinho)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime
      add table public.store_listings, public.store_requests;
  end if;
end $$;

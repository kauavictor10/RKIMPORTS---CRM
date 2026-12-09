-- =====================================================================
-- RK Imports — Loja Virtual, parte 2 (migração ADITIVA)
--   * Modo de disponibilidade por anúncio:
--       'auto'      → usa o estoque real do sistema (padrão)
--       'consultar' → mostra "Disponível, consulte" até os sócios
--                     confirmarem o estoque real no painel
--   * Preço 0 no produto = "Consulte o valor" na loja.
-- Só mexe nas tabelas/funções da loja. Nada do sistema financeiro muda.
-- =====================================================================

alter table public.store_listings
  add column if not exists stock_mode text not null default 'auto'
  check (stock_mode in ('auto', 'consultar'));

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
    'price',         case when p.default_price > 0 then p.default_price end,   -- null = "Consulte o valor"
    'promo_price',   case when p.default_price > 0 and l.promo_price is not null and l.promo_price < p.default_price
                           and (l.promo_until is null or l.promo_until >= (now() at time zone 'America/Sao_Paulo')::date)
                          then l.promo_price end,
    'promo_until',   l.promo_until,
    'stock_mode',    l.stock_mode,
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

create or replace function public.store_public_catalog()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by
           ((x.j->>'available')::int > 0 or x.j->>'stock_mode' = 'consultar') desc,
           (x.j->>'sort')::int, x.j->>'title'), '[]'::jsonb)
  from (
    select public._store_listing_json(l) as j, l.show_when_sold_out, l.stock_mode
    from public.store_listings l
    join public.products p on p.id = l.product_id
    where l.published and p.active
  ) x
  where (x.j->>'available')::int > 0 or x.stock_mode = 'consultar' or x.show_when_sold_out
$$;

revoke execute on function public._store_listing_json(public.store_listings) from public, anon, authenticated;
grant execute on function public.store_public_catalog() to anon, authenticated;

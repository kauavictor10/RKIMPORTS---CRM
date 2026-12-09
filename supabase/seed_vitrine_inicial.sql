-- =====================================================================
-- RK Imports — Vitrine inicial (OPCIONAL, rode uma vez)
--
-- Cadastra os produtos principais da loja com:
--   * preço 0  → a loja mostra "Consulte o valor"
--   * estoque 0 → nada entra no financeiro (sem custo, sem valor em estoque)
--   * anúncio publicado em modo "consultar" → aparece como disponível
--     para consulta até vocês confirmarem preço e estoque no painel.
--
-- Depois, no painel: Estoque → produto → informe preço/estoque real
-- e, em Loja Virtual → Produtos → Editar, mude "Disponibilidade" para
-- "Estoque real do sistema".
-- Pode rodar de novo sem duplicar: produtos com o mesmo nome são ignorados.
-- =====================================================================
do $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select * from (values
      -- nome,                              categoria CRM, controle,     marca,   modelo,              armaz.,  condição,   categoria loja,        slug,                         destaque, lançamento, garantia
      ('iPhone 17 Pro Max 256GB',           'smartphone',  'imei',       'Apple', 'iPhone 17 Pro Max', '256GB', 'novo',     'iphones-lacrados',    'iphone-17-pro-max-256gb',     true,  true,  '1 ano Apple'),
      ('iPhone 17 Pro 256GB',               'smartphone',  'imei',       'Apple', 'iPhone 17 Pro',     '256GB', 'novo',     'iphones-lacrados',    'iphone-17-pro-256gb',         true,  true,  '1 ano Apple'),
      ('iPhone 17 256GB',                   'smartphone',  'imei',       'Apple', 'iPhone 17',         '256GB', 'novo',     'iphones-lacrados',    'iphone-17-256gb',             false, true,  '1 ano Apple'),
      ('iPhone 16 Pro Max 256GB',           'smartphone',  'imei',       'Apple', 'iPhone 16 Pro Max', '256GB', 'novo',     'iphones-lacrados',    'iphone-16-pro-max-256gb',     true,  false, '1 ano Apple'),
      ('iPhone 16 Pro 128GB',               'smartphone',  'imei',       'Apple', 'iPhone 16 Pro',     '128GB', 'novo',     'iphones-lacrados',    'iphone-16-pro-128gb',         false, false, '1 ano Apple'),
      ('iPhone 16 128GB',                   'smartphone',  'imei',       'Apple', 'iPhone 16',         '128GB', 'novo',     'iphones-lacrados',    'iphone-16-128gb',             false, false, '1 ano Apple'),
      ('iPhone 13 128GB',                   'smartphone',  'imei',       'Apple', 'iPhone 13',         '128GB', 'novo',     'iphones-lacrados',    'iphone-13-128gb',             false, false, '1 ano Apple'),
      ('iPhone 13 128GB Seminovo',          'smartphone',  'imei',       'Apple', 'iPhone 13',         '128GB', 'seminovo', 'iphones-seminovos',   'iphone-13-128gb-seminovo',    true,  false, '90 dias'),
      ('iPad 128GB Wi-Fi',                  'tablet',      'quantidade', 'Apple', 'iPad',              '128GB', 'novo',     'ipads',               'ipad-128gb-wifi',             false, false, '1 ano Apple'),
      ('iPad Air 128GB Wi-Fi',              'tablet',      'quantidade', 'Apple', 'iPad Air',          '128GB', 'novo',     'ipads',               'ipad-air-128gb-wifi',         false, false, '1 ano Apple'),
      ('Apple Watch SE 44mm',               'smartwatch',  'quantidade', 'Apple', 'Apple Watch SE',    null,    'novo',     'apple-watch',         'apple-watch-se-44mm',         false, false, '1 ano Apple'),
      ('Apple Watch Series 11 46mm',        'smartwatch',  'quantidade', 'Apple', 'Apple Watch Series 11', null, 'novo',    'apple-watch',         'apple-watch-series-11-46mm',  false, true,  '1 ano Apple'),
      ('AirPods 4',                         'áudio',       'quantidade', 'Apple', 'AirPods 4',         null,    'novo',     'airpods',             'airpods-4',                   false, false, '1 ano Apple'),
      ('AirPods Pro 3',                     'áudio',       'quantidade', 'Apple', 'AirPods Pro 3',     null,    'novo',     'airpods',             'airpods-pro-3',               false, true,  '1 ano Apple'),
      ('MacBook Air 13 M4 256GB',           'computador',  'quantidade', 'Apple', 'MacBook Air M4',    '256GB', 'novo',     'macbooks',            'macbook-air-13-m4-256gb',     false, false, '1 ano Apple'),
      ('JBL Flip 7',                        'áudio',       'quantidade', 'JBL',   'Flip 7',            null,    'novo',     'jbl',                 'jbl-flip-7',                  false, false, '1 ano JBL'),
      ('JBL Charge 6',                      'áudio',       'quantidade', 'JBL',   'Charge 6',          null,    'novo',     'jbl',                 'jbl-charge-6',                false, false, '1 ano JBL'),
      ('JBL Go 4',                          'áudio',       'quantidade', 'JBL',   'Go 4',              null,    'novo',     'jbl',                 'jbl-go-4',                    false, false, '1 ano JBL'),
      ('Carregador USB-C 20W',              'acessório',   'quantidade', 'Apple', 'Adaptador 20W',     null,    'novo',     'acessorios',          'carregador-usb-c-20w',        false, false, '90 dias'),
      ('Cabo USB-C 1m',                     'acessório',   'quantidade', 'Apple', 'Cabo USB-C',        null,    'novo',     'acessorios',          'cabo-usb-c-1m',               false, false, '90 dias'),
      ('Capa MagSafe para iPhone',          'acessório',   'quantidade', null,    'Capa MagSafe',      null,    'novo',     'acessorios',          'capa-magsafe-iphone',         false, false, '30 dias')
    ) as t(name, category, control, brand, model, storage, condition, store_cat, slug, featured, is_launch, warranty)
  loop
    select id into v_id from public.products where lower(name) = lower(r.name) limit 1;
    if v_id is null then
      insert into public.products (name, category, control, brand, model, storage, condition, default_cost, default_price, notes)
      values (r.name, r.category, r.control::public.stock_control, r.brand, r.model, r.storage, r.condition, 0, 0,
              'Cadastrado pela vitrine inicial da loja. Confirme custo, preço e estoque.')
      returning id into v_id;
    end if;

    insert into public.store_listings (product_id, category_id, slug, published, featured, is_launch, warranty, stock_mode, show_when_sold_out)
    values (v_id, (select id from public.store_categories where slug = r.store_cat), r.slug, true, r.featured, r.is_launch, r.warranty, 'consultar', true)
    on conflict do nothing;
  end loop;
end $$;

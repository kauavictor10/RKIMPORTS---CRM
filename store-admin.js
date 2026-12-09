// RK Imports — seção "Loja Virtual" do painel administrativo.
// Recebe as ferramentas do app (cliente Supabase, toast, dialog…) por
// parâmetro, para não duplicar nada do app.js.
//
// Integração: o anúncio aponta para o produto do estoque. Preço à vista é o
// "preço de venda padrão" do produto (um só lugar); a disponibilidade vem do
// estoque real, então toda venda registrada no sistema já reflete na loja.

import { STORE_URL } from './config.js';

const BUCKET = 'loja';
// Site da loja é outro projeto: os links usam o endereço configurado em config.js.
const storeLink = (path = '') => (STORE_URL ? STORE_URL.replace(/\/+$/, '') + '/' + path : '');

const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'produto';

// Reduz a foto antes de enviar (máx. 1600px, WebP): economiza o espaço gratuito do Supabase.
async function shrinkImage(file, max = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.86));
    return blob ? { blob, ext: 'webp', type: 'image/webp' } : { blob: file, ext: file.name.split('.').pop(), type: file.type };
  } catch {
    return { blob: file, ext: file.name.split('.').pop(), type: file.type };
  }
}

async function uploadPhoto(ctx, file, prefix) {
  const { blob, ext, type } = await shrinkImage(file);
  const path = `${prefix}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await ctx.sb.storage.from(BUCKET).upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false });
  if (error) throw error;
  return ctx.sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// Erro típico quando a migração da loja ainda não foi aplicada.
function missingTables(e) {
  return e && (e.code === '42P01' || e.code === '42703' || e.code === 'PGRST205' || e.code === 'PGRST204' || /store_/.test(e.message || '') && /(does not exist|schema cache)/i.test(e.message || ''));
}

// ---------------------------------------------------------------------
// Diálogo do anúncio ("Publicar na loja")
// ---------------------------------------------------------------------
export async function openListingDialog(ctx, product, onSaved) {
  const { sb, q, toast, fail, dialog, esc, brl, toNum, $, $$ } = ctx;
  let cats, listing;
  try {
    [cats, listing] = await Promise.all([
      q(sb.from('store_categories').select('id, name, slug, active').order('sort').order('name')),
      q(sb.from('store_listings').select('*').eq('product_id', product.id).maybeSingle()),
    ]);
  } catch (e) {
    return fail(missingTables(e) ? new Error('Falta rodar no Supabase o SQL da loja (loja_virtual e/ou loja_vitrine).') : e);
  }
  const isNew = !listing;
  const guessCat = () => {
    const n = `${product.name} ${product.category}`.toLowerCase();
    const by = (slug) => cats.find((c) => c.slug === slug)?.id;
    if (/iphone/.test(n)) return by(product.condition === 'novo' ? 'iphones-lacrados' : 'iphones-seminovos');
    if (/ipad|tablet/.test(n)) return by('ipads');
    if (/watch|smartwatch/.test(n)) return by('apple-watch');
    if (/airpods/.test(n)) return by('airpods');
    if (/macbook|computador/.test(n)) return by('macbooks');
    if (/jbl/.test(n)) return by('jbl');
    if (/acess/.test(n)) return by('acessorios');
    return by('outros-importados');
  };
  const L = listing || {
    slug: slugify([product.name, product.storage, product.color, product.condition !== 'novo' ? product.condition : ''].filter(Boolean).join(' ')),
    category_id: guessCat() || null, published: false, specs: [], colors: [], photos: [], featured: false, is_launch: false,
    show_when_sold_out: true, stock_mode: 'auto', sort: 0, warranty: product.condition === 'novo' ? '1 ano' : '90 dias',
  };
  let photos = [...(L.photos || [])];
  const specsText = (L.specs || []).map((s) => `${s.label}: ${s.value ?? ''}`).join('\n');
  const available = Number(product.available ?? 0);

  const d = dialog(`
    <div class="row"><h2 style="margin:0">${isNew ? 'Publicar na loja' : 'Anúncio na loja'}</h2><span class="spacer"></span><button data-close>Fechar</button></div>
    <p class="muted" style="margin:6px 0 14px"><b>${esc(product.name)}</b> · ${available} em estoque agora. Disponibilidade e preço vêm do cadastro do produto e se atualizam sozinhos a cada venda.</p>
    <form class="form" id="lf">
      <label>Categoria na loja<select name="category_id"><option value="">Sem categoria</option>${cats.map((c) => `<option value="${c.id}" ${c.id === L.category_id ? 'selected' : ''}>${esc(c.name)}${c.active ? '' : ' (oculta)'}</option>`).join('')}</select></label>
      <label>Endereço do anúncio<input name="slug" required value="${esc(L.slug)}" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Só letras minúsculas, números e hífen"></label>
      <label class="wide">Título na loja<input name="title" value="${esc(L.title || '')}" placeholder="${esc(product.name)}" maxlength="120"></label>
      <label class="wide">Chamada curta<input name="subtitle" value="${esc(L.subtitle || '')}" placeholder="Ex.: Lacrado, com nota fiscal." maxlength="160"></label>

      <label>Preço à vista<input name="price" inputmode="decimal" value="${product.default_price}"></label>
      <label>Preço promocional<input name="promo_price" inputmode="decimal" value="${L.promo_price ?? ''}" placeholder="Opcional"></label>
      <label>Promoção até<input type="date" name="promo_until" value="${L.promo_until || ''}"></label>
      <p class="muted hint wide" style="margin:-6px 0 0">Preço 0 mostra "Consulte o valor" na loja. O preço à vista é o mesmo "preço de venda padrão" do estoque: alterar aqui atualiza o produto no sistema. Custo e margem nunca aparecem na loja.</p>

      <label>Garantia<input name="warranty" value="${esc(L.warranty || '')}" placeholder="Ex.: 1 ano Apple, 90 dias"></label>
      <label>Estado de conservação<input name="conservation" value="${esc(L.conservation || '')}" placeholder="Ex.: Impecável"></label>
      <label>Saúde da bateria (%)<input type="number" min="0" max="100" name="battery_health" value="${L.battery_health ?? ''}" placeholder="Usa a dos IMEIs"></label>
      <label>Cores disponíveis<input name="colors" value="${esc((L.colors || []).join(', '))}" placeholder="${esc(product.color || 'Separe por vírgula')}"></label>

      <label class="wide">Descrição<textarea name="description" maxlength="4000" placeholder="O que vem na caixa, diferenciais, observações…">${esc(L.description || '')}</textarea></label>
      <label class="wide">Especificações técnicas (uma por linha, no formato "Item: valor")<textarea name="specs" placeholder="Tela: 6,1&quot; Super Retina XDR&#10;Chip: A17 Pro&#10;Câmera: 48 MP">${esc(specsText)}</textarea></label>

      <fieldset class="wide stock-box"><legend>Fotos (a primeira é a principal)</legend>
        <div id="photos" class="row" style="gap:10px"></div>
        <label style="margin-top:10px">Adicionar fotos<input type="file" id="ph-in" accept="image/*" multiple></label>
        <p class="muted hint" id="ph-status" style="margin:6px 0 0"></p>
      </fieldset>

      <label><span>Vitrine da página inicial</span><select name="featured"><option value="false">Não</option><option value="true" ${L.featured ? 'selected' : ''}>Sim, em destaque</option></select></label>
      <label><span>Lançamento</span><select name="is_launch"><option value="false">Não</option><option value="true" ${L.is_launch ? 'selected' : ''}>Sim</option></select></label>
      <label><span>Quando esgotar</span><select name="show_when_sold_out"><option value="true">Mostrar "sob encomenda"</option><option value="false" ${L.show_when_sold_out ? '' : 'selected'}>Esconder da loja</option></select></label>
      <label>Ordem<input type="number" name="sort" value="${L.sort || 0}"></label>
      <label class="wide"><span>Disponibilidade na loja</span><select name="stock_mode">
        <option value="auto">Estoque real do sistema (atualiza a cada venda)</option>
        <option value="consultar" ${L.stock_mode === 'consultar' ? 'selected' : ''}>Mostrar "Disponível, consulte" (estoque ainda não confirmado)</option></select></label>

      <div class="wide row">
        <button class="primary" type="submit" data-publish="true">${L.published ? 'Salvar e manter publicado' : 'Publicar na loja'}</button>
        <button type="submit" data-publish="false">${L.published ? 'Despublicar' : 'Salvar como rascunho'}</button>
        <span class="spacer"></span>
        ${!isNew && L.published && STORE_URL ? `<a class="muted" href="${esc(storeLink('#/p/' + L.slug))}" target="_blank" rel="noopener">Ver na loja</a>` : ''}
      </div>
    </form>`);

  const renderPhotos = () => {
    $('#photos', d).innerHTML = photos.length ? photos.map((u, i) => `
      <div style="position:relative;width:88px">
        <img src="${esc(u)}" alt="" style="width:88px;height:88px;object-fit:cover;border-radius:10px;border:1px solid var(--border)">
        <div class="row" style="gap:4px;margin-top:4px;justify-content:center">
          ${i > 0 ? `<button type="button" data-first="${i}" title="Tornar principal" style="padding:2px 6px;font-size:11px">Principal</button>` : '<span class="chip ok" style="font-size:10.5px">Principal</span>'}
          <button type="button" data-rm="${i}" title="Remover" style="padding:2px 6px;font-size:11px">✕</button>
        </div>
      </div>`).join('') : '<span class="muted">Nenhuma foto ainda. Sem foto, a loja mostra um ícone do produto.</span>';
  };
  renderPhotos();
  $('#photos', d).addEventListener('click', (ev) => {
    const rm = ev.target.closest('[data-rm]');
    const first = ev.target.closest('[data-first]');
    if (rm) photos.splice(Number(rm.dataset.rm), 1);
    if (first) { const [x] = photos.splice(Number(first.dataset.first), 1); photos.unshift(x); }
    renderPhotos();
  });
  $('#ph-in', d).addEventListener('change', async (ev) => {
    const files = [...ev.target.files];
    ev.target.value = '';
    if (!files.length) return;
    if (photos.length + files.length > 12) return toast('Máximo de 12 fotos por produto.', true);
    const status = $('#ph-status', d);
    try {
      for (const [i, f] of files.entries()) {
        status.textContent = `Enviando foto ${i + 1} de ${files.length}…`;
        photos.push(await uploadPhoto(ctx, f, `produtos/${slugify(d.querySelector('[name=slug]').value)}`));
        renderPhotos();
      }
      status.textContent = 'Fotos enviadas. Lembre de salvar o anúncio.';
    } catch (e) { status.textContent = ''; fail(e); }
  });

  const form = $('#lf', d);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const publish = ev.submitter?.dataset.publish === 'true';
    const f = Object.fromEntries(new FormData(form).entries());
    const price = toNum(f.price);
    const promo = f.promo_price.trim() ? toNum(f.promo_price) : null;
    if (price < 0) return toast('Preço inválido.', true);
    if (promo != null && (price <= 0 || promo >= price)) return toast('O preço promocional precisa ser menor que o preço à vista.', true);
    const specs = f.specs.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
      const i = line.indexOf(':');
      return i > 0 ? { label: line.slice(0, i).trim(), value: line.slice(i + 1).trim() } : { label: line, value: '' };
    });
    const row = {
      product_id: product.id,
      category_id: f.category_id || null,
      slug: slugify(f.slug),
      title: f.title.trim() || null,
      subtitle: f.subtitle.trim() || null,
      description: f.description.trim() || null,
      specs,
      colors: f.colors.split(',').map((c) => c.trim()).filter(Boolean),
      photos,
      warranty: f.warranty.trim() || null,
      conservation: f.conservation.trim() || null,
      battery_health: f.battery_health === '' ? null : Math.max(0, Math.min(100, Number(f.battery_health))),
      promo_price: promo,
      promo_until: promo != null && f.promo_until ? f.promo_until : null,
      featured: f.featured === 'true',
      is_launch: f.is_launch === 'true',
      show_when_sold_out: f.show_when_sold_out === 'true',
      sort: Number(f.sort) || 0,
      stock_mode: f.stock_mode === 'consultar' ? 'consultar' : 'auto',
      published: publish,
    };
    const btns = $$('button[type=submit]', form);
    btns.forEach((b) => (b.disabled = true));
    try {
      // Preço à vista = preço padrão do produto no sistema (sem duplicar).
      if (price !== Number(product.default_price)) {
        await q(sb.from('products').update({ default_price: price }).eq('id', product.id));
      }
      try {
        if (isNew) await q(sb.from('store_listings').insert(row));
        else await q(sb.from('store_listings').update(row).eq('id', listing.id));
      } catch (e) {
        if (e.code === '23505' && /slug/.test(e.message || e.details || '')) throw new Error('Já existe outro anúncio com esse endereço. Mude o "Endereço do anúncio".');
        throw e;
      }
      toast(publish ? 'Publicado na loja.' : (listing?.published ? 'Despublicado da loja.' : 'Rascunho salvo.'));
      d.close();
      onSaved?.();
    } catch (e) {
      fail(e);
    } finally {
      btns.forEach((b) => (b.disabled = false));
    }
  });
}

// ---------------------------------------------------------------------
// Tela "Loja Virtual"
// ---------------------------------------------------------------------
export async function viewStoreAdmin(el, ctx) {
  const { $, $$, fail } = ctx;
  let tab = 'produtos';
  el.innerHTML = `
    <div class="row" style="margin-bottom:6px"><h1 style="margin:0">Loja Virtual</h1><span class="spacer"></span>
      ${STORE_URL ? `<a href="${storeLink()}" target="_blank" rel="noopener"><button type="button">Abrir a loja</button></a>` : ''}</div>
    <p class="muted" style="margin:0 0 16px">O que aparece no site público. Custos, margens, IMEIs, fornecedores e dados de clientes nunca são exibidos.</p>
    <div class="tabs">
      <button data-tab="produtos" class="active">Produtos</button>
      <button data-tab="pedidos">Solicitações</button>
      <button data-tab="categorias">Categorias</button>
      <button data-tab="banners">Banners</button>
      <button data-tab="feedbacks">Feedbacks</button>
      <button data-tab="config">Configurações</button>
      <button data-tab="previa">Prévia</button>
    </div>
    <div id="stab"></div>`;
  $$('.tabs button', el).forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    $$('.tabs button', el).forEach((x) => x.classList.toggle('active', x === b));
    load().catch(fail);
  }));
  const TABS = { produtos: tabListings, pedidos: tabRequests, categorias: tabCategories, banners: tabBanners, feedbacks: tabTestimonials, config: tabSettings, previa: tabPreview };
  async function load() {
    const old = $('#stab', el);
    const fresh = old.cloneNode(false);
    old.replaceWith(fresh);
    try {
      await TABS[tab](fresh, ctx, load);
    } catch (e) {
      if (missingTables(e)) {
        fresh.innerHTML = `<div class="card"><h2 style="margin-top:0">Falta ativar a Loja Virtual no banco</h2>
          <p>Rode no <b>SQL Editor</b> do Supabase, nesta ordem, os arquivos de <code>supabase/migrations/</code> que ainda não rodou: <code>20261209120000_loja_virtual.sql</code> e <code>20261209150000_loja_vitrine.sql</code>. Eles só acrescentam itens da loja e não alteram nada do sistema atual.</p></div>`;
      } else throw e;
    }
  }
  await load();
  // Não recarrega sozinho em abas com formulário.
  return { refresh: () => (['produtos', 'pedidos'].includes(tab) ? load() : Promise.resolve()) };
}

async function tabListings(box, ctx, reload) {
  const { sb, q, esc, brl, $, $$ } = ctx;
  const [products, listings, cats] = await Promise.all([
    q(sb.from('v_stock').select('id, name, category, brand, model, storage, color, condition, control, default_cost, default_price, active, available').order('name')),
    q(sb.from('store_listings').select('id, product_id, slug, published, category_id, photos, promo_price, featured, is_launch, stock_mode')),
    q(sb.from('store_categories').select('id, name')),
  ]);
  const byProduct = Object.fromEntries(listings.map((l) => [l.product_id, l]));
  const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
  const pub = listings.filter((l) => l.published).length;
  const pubOut = products.filter((p) => byProduct[p.id]?.published && Number(p.available) === 0).length;
  const notPub = products.filter((p) => p.active && Number(p.available) > 0 && !byProduct[p.id]?.published).length;

  box.innerHTML = `
    <div class="grid kpis stock-kpis">
      <div class="kpi feature"><div class="kpi-top"><span class="label">Publicados na loja</span></div><div class="value">${pub}</div><div class="sub">de ${products.filter((p) => p.active).length} produtos ativos</div></div>
      <div class="kpi"><div class="kpi-top"><span class="label">Em estoque e fora da loja</span></div><div class="value">${notPub}</div><div class="sub">prontos para publicar</div></div>
      <div class="kpi"><div class="kpi-top"><span class="label">Publicados e esgotados</span></div><div class="value">${pubOut}</div><div class="sub">aparecem como "sob encomenda"</div></div>
    </div>
    <div class="toolbar glass"><label style="flex:1;min-width:200px">Buscar<input id="ls-search" placeholder="Nome, modelo…"></label>
      <label>Situação<select id="ls-status"><option value="">Todos</option><option value="pub">Publicados</option><option value="draft">Rascunho</option><option value="none">Fora da loja</option></select></label></div>
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Produto</th><th>Categoria na loja</th><th class="num">Em estoque</th><th class="num">Preço na loja</th><th>Na loja</th><th></th></tr></thead>
      <tbody>${products.map((p) => {
        const l = byProduct[p.id];
        const st = l ? (l.published ? 'pub' : 'draft') : 'none';
        const chip = st === 'pub' ? '<span class="chip ok">Publicado</span>' : st === 'draft' ? '<span class="chip warn">Rascunho</span>' : '<span class="chip">Fora da loja</span>';
        const price = Number(p.default_price) <= 0 ? '<span class="muted">Consulte o valor</span>'
          : l?.promo_price != null ? `<s class="muted">${brl(p.default_price)}</s> ${brl(l.promo_price)}` : brl(p.default_price);
        return `<tr class="${p.active ? '' : 'muted'}" data-id="${p.id}" data-st="${st}" data-search="${esc([p.name, p.model, p.storage, p.color].join(' ').toLowerCase())}">
          <td class="prod-name"><b>${esc(p.name)}</b><small>${esc([p.storage, p.color, p.condition !== 'novo' ? p.condition : ''].filter(Boolean).join(' · ') || p.category)}${l?.photos?.length ? ` · ${l.photos.length} foto(s)` : ''}</small></td>
          <td>${esc(l?.category_id ? catName[l.category_id] || '—' : '—')}</td>
          <td class="num">${Number(p.available)}</td>
          <td class="num">${price}</td>
          <td>${chip}${l?.featured ? ' <span class="chip">Destaque</span>' : ''}${l?.stock_mode === 'consultar' ? ' <span class="chip warn" title="Estoque ainda não confirmado">Consulte</span>' : ''}</td>
          <td style="text-align:right"><button type="button" data-edit="${p.id}" ${p.active ? '' : 'disabled title="Produto inativo"'}>${st === 'none' ? 'Publicar na loja' : 'Editar'}</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    ${products.length ? '' : '<p class="muted">Cadastre produtos em Estoque para publicá-los aqui.</p>'}</div>`;

  const apply = () => {
    const s = $('#ls-search', box).value.toLowerCase();
    const f = $('#ls-status', box).value;
    $$('tr[data-search]', box).forEach((tr) => (tr.hidden = !tr.dataset.search.includes(s) || (f && tr.dataset.st !== f)));
  };
  $('#ls-search', box).addEventListener('input', apply);
  $('#ls-status', box).addEventListener('change', apply);
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-edit]');
    if (b) openListingDialog(ctx, products.find((p) => p.id === b.dataset.edit), reload);
  });
}

const REQ_KIND = { encomenda: 'Encomenda', troca: 'Troca (entrada)', compra: 'Compra' };
const REQ_STATUS = { nova: 'Nova', em_atendimento: 'Em atendimento', concluida: 'Concluída', descartada: 'Descartada' };
const REQ_FIELD = { produto: 'Produto', detalhes: 'Detalhes', orcamento: 'Orçamento', prazo: 'Prazo', modelo: 'Aparelho', armazenamento: 'Armazenamento', bateria: 'Bateria (%)', estado: 'Estado', reparos: 'Reparos', quero: 'Quer adquirir' };

async function tabRequests(box, ctx, reload) {
  const { sb, q, esc, fmtDateTime, toast, fail } = ctx;
  const rows = await q(sb.from('store_requests').select('*').order('created_at', { ascending: false }).limit(200));
  box.innerHTML = `<div class="card">
    <p class="muted" style="margin-top:0">Pedidos de encomenda e de avaliação para troca enviados pelo site. O atendimento continua no WhatsApp; aqui fica o registro.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>Quando</th><th>Tipo</th><th>Cliente</th><th>Detalhes</th><th>Situação</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td>${fmtDateTime(r.created_at)}</td>
        <td><span class="chip">${REQ_KIND[r.kind] || r.kind}</span></td>
        <td><b>${esc(r.name || '—')}</b><br>${r.phone ? `<a href="https://wa.me/${r.phone.length <= 11 ? '55' + r.phone : r.phone}" target="_blank" rel="noopener">${esc(r.phone)}</a>` : ''}</td>
        <td style="max-width:420px">${Object.entries(r.payload || {}).filter(([, v]) => v).map(([k, v]) => `<div><span class="muted">${esc(REQ_FIELD[k] || k)}:</span> ${esc(v)}</div>`).join('')}</td>
        <td><select data-req="${r.id}">${Object.entries(REQ_STATUS).map(([v, l]) => `<option value="${v}" ${v === r.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      </tr>`).join('')}</tbody>
    </table></div>
    ${rows.length ? '' : '<p class="muted">Nenhuma solicitação ainda.</p>'}</div>`;
  box.addEventListener('change', async (ev) => {
    const s = ev.target.closest('[data-req]');
    if (!s) return;
    try { await q(sb.from('store_requests').update({ status: s.value }).eq('id', s.dataset.req)); toast('Situação atualizada.'); } catch (e) { fail(e); reload(); }
  });
}

async function tabCategories(box, ctx, reload) {
  const { sb, q, esc, toast, fail, $ } = ctx;
  const rows = await q(sb.from('store_categories').select('*').order('sort').order('name'));
  box.innerHTML = `<div class="card">
    <form class="form" id="cat-new" style="margin-bottom:18px">
      <label>Nova categoria<input name="name" required maxlength="60" placeholder="Ex.: Consoles"></label>
      <label>Ordem<input type="number" name="sort" value="${(rows.at(-1)?.sort || 0) + 10}"></label>
      <div class="row" style="align-self:end"><button class="primary" type="submit">Adicionar categoria</button></div>
    </form>
    <div class="table-wrap"><table>
      <thead><tr><th>Nome</th><th>Endereço</th><th class="num">Ordem</th><th>Na loja</th><th></th></tr></thead>
      <tbody>${rows.map((c) => `<tr data-id="${c.id}">
        <td><input data-f="name" value="${esc(c.name)}" maxlength="60"></td>
        <td class="muted">${esc(c.slug)}</td>
        <td class="num"><input data-f="sort" type="number" value="${c.sort}" style="width:80px"></td>
        <td><select data-f="active"><option value="true">Visível</option><option value="false" ${c.active ? '' : 'selected'}>Oculta</option></select></td>
        <td style="text-align:right"><button type="button" data-del="${c.id}" class="danger">Excluir</button></td>
      </tr>`).join('')}</tbody>
    </table></div>
    <p class="muted hint">As alterações são salvas assim que você sai do campo. Excluir uma categoria não apaga produtos: eles ficam sem categoria.</p></div>`;
  $('#cat-new', box).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target).entries());
    try {
      await q(sb.from('store_categories').insert({ name: f.name.trim(), slug: slugify(f.name), sort: Number(f.sort) || 0 }));
      toast('Categoria adicionada.');
      reload();
    } catch (e) { fail(e.code === '23505' ? new Error('Já existe uma categoria com esse nome.') : e); }
  });
  box.addEventListener('change', async (ev) => {
    const inp = ev.target.closest('[data-f]');
    if (!inp) return;
    const id = inp.closest('tr').dataset.id;
    const v = inp.dataset.f === 'active' ? inp.value === 'true' : inp.dataset.f === 'sort' ? Number(inp.value) || 0 : inp.value.trim();
    try { await q(sb.from('store_categories').update({ [inp.dataset.f]: v }).eq('id', id)); toast('Categoria salva.'); } catch (e) { fail(e); }
  });
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-del]');
    if (!b || !confirm('Excluir esta categoria? Os produtos dela ficam sem categoria.')) return;
    try { await q(sb.from('store_categories').delete().eq('id', b.dataset.del)); toast('Categoria excluída.'); reload(); } catch (e) { fail(e); }
  });
}

// Listas simples (banners e feedbacks) com o mesmo padrão: lista + diálogo.
async function tabBanners(box, ctx, reload) {
  const { sb, q, esc, toast, fail, dialog, $ } = ctx;
  const rows = await q(sb.from('store_banners').select('*').order('sort'));
  box.innerHTML = `<div class="card">
    <div class="row" style="margin-bottom:12px"><p class="muted" style="margin:0">Faixas promocionais exibidas na página inicial, logo após "Pronta entrega".</p><span class="spacer"></span><button class="primary" id="b-new">+ Novo banner</button></div>
    <div class="table-wrap"><table><thead><tr><th>Banner</th><th>Botão</th><th class="num">Ordem</th><th>Situação</th></tr></thead>
    <tbody>${rows.map((b) => `<tr class="clickable" data-id="${b.id}"><td><b>${esc(b.title)}</b><br><small class="muted">${esc(b.subtitle || '')}</small></td><td>${esc(b.cta_label || '—')}</td><td class="num">${b.sort}</td><td>${b.active ? '<span class="chip ok">Ativo</span>' : '<span class="chip">Inativo</span>'}</td></tr>`).join('')}</tbody></table></div>
    ${rows.length ? '' : '<p class="muted">Nenhum banner. A página inicial funciona normalmente sem eles.</p>'}</div>`;
  const open = (b) => {
    const isNew = !b;
    b = b || { title: '', active: true, sort: (rows.at(-1)?.sort || 0) + 10 };
    let image = b.image_url || '';
    const d = dialog(`
      <div class="row"><h2 style="margin:0">${isNew ? 'Novo banner' : 'Editar banner'}</h2><span class="spacer"></span><button data-close>Fechar</button></div>
      <form class="form" id="bf" style="margin-top:12px">
        <label class="wide">Título<input name="title" required maxlength="120" value="${esc(b.title)}" placeholder="Ex.: iPhone 16 chegou"></label>
        <label class="wide">Texto<input name="subtitle" maxlength="200" value="${esc(b.subtitle || '')}"></label>
        <label>Texto do botão<input name="cta_label" maxlength="40" value="${esc(b.cta_label || '')}" placeholder="Ex.: Ver ofertas"></label>
        <label>Link do botão<input name="cta_link" maxlength="300" value="${esc(b.cta_link || '')}" placeholder="#/loja?ofertas=1"></label>
        <label>Ordem<input type="number" name="sort" value="${b.sort}"></label>
        <label>Situação<select name="active"><option value="true">Ativo</option><option value="false" ${b.active ? '' : 'selected'}>Inativo</option></select></label>
        <label class="wide">Imagem de fundo (opcional)<input type="file" id="b-img" accept="image/*"></label>
        <div class="wide" id="b-prev">${image ? `<img src="${esc(image)}" style="max-height:120px;border-radius:10px">` : ''}</div>
        <div class="wide row"><button class="primary" type="submit">Salvar banner</button><span class="spacer"></span>${isNew ? '' : '<button type="button" class="danger" id="b-del">Excluir</button>'}</div>
      </form>`);
    $('#b-img', d).addEventListener('change', async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      try { image = await uploadPhoto(ctx, f, 'banners'); $('#b-prev', d).innerHTML = `<img src="${esc(image)}" style="max-height:120px;border-radius:10px">`; } catch (e) { fail(e); }
    });
    $('#bf', d).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target).entries());
      const row = { title: f.title.trim(), subtitle: f.subtitle.trim() || null, cta_label: f.cta_label.trim() || null, cta_link: f.cta_link.trim() || null, sort: Number(f.sort) || 0, active: f.active === 'true', image_url: image || null };
      try {
        if (isNew) await q(sb.from('store_banners').insert(row)); else await q(sb.from('store_banners').update(row).eq('id', b.id));
        toast('Banner salvo.'); d.close(); reload();
      } catch (e) { fail(e); }
    });
    $('#b-del', d)?.addEventListener('click', async () => {
      if (!confirm('Excluir este banner?')) return;
      try { await q(sb.from('store_banners').delete().eq('id', b.id)); toast('Banner excluído.'); d.close(); reload(); } catch (e) { fail(e); }
    });
  };
  $('#b-new', box).addEventListener('click', () => open(null));
  box.addEventListener('click', (ev) => { const tr = ev.target.closest('tr[data-id]'); if (tr) open(rows.find((r) => r.id === tr.dataset.id)); });
}

async function tabTestimonials(box, ctx, reload) {
  const { sb, q, esc, toast, fail, dialog, $ } = ctx;
  const rows = await q(sb.from('store_testimonials').select('*').order('sort').order('created_at', { ascending: false }));
  box.innerHTML = `<div class="card">
    <div class="row" style="margin-bottom:12px"><p class="muted" style="margin:0">Publique apenas feedbacks reais, com autorização do cliente. A seção só aparece na loja quando houver pelo menos um publicado.</p><span class="spacer"></span><button class="primary" id="t-new">+ Novo feedback</button></div>
    <div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Feedback</th><th>Nota</th><th>Situação</th></tr></thead>
    <tbody>${rows.map((t) => `<tr class="clickable" data-id="${t.id}"><td><b>${esc(t.customer_name)}</b><br><small class="muted">${esc([t.city, t.product_label].filter(Boolean).join(' · '))}</small></td><td style="max-width:420px">${esc(t.text)}</td><td>${'★'.repeat(t.rating)}</td><td>${t.published ? '<span class="chip ok">Publicado</span>' : '<span class="chip">Oculto</span>'}</td></tr>`).join('')}</tbody></table></div>
    ${rows.length ? '' : '<p class="muted">Nenhum feedback cadastrado.</p>'}</div>`;
  const open = (t) => {
    const isNew = !t;
    t = t || { customer_name: '', text: '', rating: 5, published: true, sort: 0 };
    let photo = t.photo_url || '';
    const d = dialog(`
      <div class="row"><h2 style="margin:0">${isNew ? 'Novo feedback' : 'Editar feedback'}</h2><span class="spacer"></span><button data-close>Fechar</button></div>
      <form class="form" id="tf" style="margin-top:12px">
        <label>Nome do cliente<input name="customer_name" required maxlength="80" value="${esc(t.customer_name)}" placeholder="Ex.: Ana P."></label>
        <label>Cidade<input name="city" maxlength="80" value="${esc(t.city || '')}"></label>
        <label>Produto comprado<input name="product_label" maxlength="80" value="${esc(t.product_label || '')}"></label>
        <label>Nota<select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${n === t.rating ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')}</select></label>
        <label class="wide">Feedback<textarea name="text" required maxlength="800">${esc(t.text)}</textarea></label>
        <label>Foto do cliente (opcional)<input type="file" id="t-img" accept="image/*"></label>
        <label>Situação<select name="published"><option value="true">Publicado</option><option value="false" ${t.published ? '' : 'selected'}>Oculto</option></select></label>
        <label>Ordem<input type="number" name="sort" value="${t.sort}"></label>
        <div class="wide row"><button class="primary" type="submit">Salvar feedback</button><span class="spacer"></span>${isNew ? '' : '<button type="button" class="danger" id="t-del">Excluir</button>'}</div>
      </form>`);
    $('#t-img', d).addEventListener('change', async (ev) => {
      const f = ev.target.files[0];
      if (f) try { photo = await uploadPhoto(ctx, f, 'feedbacks'); toast('Foto enviada.'); } catch (e) { fail(e); }
    });
    $('#tf', d).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target).entries());
      const row = { customer_name: f.customer_name.trim(), city: f.city.trim() || null, product_label: f.product_label.trim() || null, rating: Number(f.rating), text: f.text.trim(), published: f.published === 'true', sort: Number(f.sort) || 0, photo_url: photo || null };
      try {
        if (isNew) await q(sb.from('store_testimonials').insert(row)); else await q(sb.from('store_testimonials').update(row).eq('id', t.id));
        toast('Feedback salvo.'); d.close(); reload();
      } catch (e) { fail(e); }
    });
    $('#t-del', d)?.addEventListener('click', async () => {
      if (!confirm('Excluir este feedback?')) return;
      try { await q(sb.from('store_testimonials').delete().eq('id', t.id)); toast('Feedback excluído.'); d.close(); reload(); } catch (e) { fail(e); }
    });
  };
  $('#t-new', box).addEventListener('click', () => open(null));
  box.addEventListener('click', (ev) => { const tr = ev.target.closest('tr[data-id]'); if (tr) open(rows.find((r) => r.id === tr.dataset.id)); });
}

async function tabSettings(box, ctx, reload) {
  const { sb, q, esc, toast, fail, $ } = ctx;
  const s = await q(sb.from('store_settings').select('*').limit(1).single());
  const rates = s.installment_rates || [];
  const diffs = s.differentials || [];
  box.innerHTML = `<form class="card form" id="sf">
    <h2 class="wide" style="margin:0">Atendimento</h2>
    <label>WhatsApp da loja (com DDI e DDD)<input name="whatsapp" inputmode="numeric" value="${esc(s.whatsapp || '')}" placeholder="5585999999999"></label>
    <label>Instagram (sem @)<input name="instagram" value="${esc(s.instagram || '')}"></label>
    <label>E-mail<input name="email" type="email" value="${esc(s.email || '')}"></label>
    <label>Horário de atendimento<input name="opening_hours" value="${esc(s.opening_hours || '')}" placeholder="Seg. a sáb., 9h às 19h"></label>
    <label class="wide">Endereço<input name="address" value="${esc(s.address || '')}" placeholder="Opcional"></label>
    ${s.whatsapp ? '' : '<p class="wide neg" style="margin:0">Sem WhatsApp configurado, os botões de compra da loja não funcionam.</p>'}

    <h2 class="wide" style="margin:12px 0 0">Textos da página inicial</h2>
    <label class="wide">Chamada principal<input name="hero_title" value="${esc(s.hero_title)}"></label>
    <label class="wide">Subtítulo<input name="hero_subtitle" value="${esc(s.hero_subtitle)}"></label>
    <label>Slogan<input name="slogan" value="${esc(s.slogan)}"></label>
    <label>Nome da loja<input name="store_name" value="${esc(s.store_name)}"></label>
    <label class="wide">Garantia (texto da seção)<textarea name="warranty_text">${esc(s.warranty_text || '')}</textarea></label>
    <label class="wide">Procedência (texto da seção)<textarea name="provenance_text">${esc(s.provenance_text || '')}</textarea></label>
    <label class="wide">Diferenciais (um por linha, no formato "Título: texto")<textarea name="differentials" style="min-height:120px">${esc(diffs.map((x) => `${x.title}: ${x.text || ''}`).join('\n'))}</textarea></label>

    <h2 class="wide" style="margin:12px 0 0">Simulador de parcelamento</h2>
    <p class="wide muted" style="margin:0">Informe o acréscimo total (%) que o cliente paga em cada número de parcelas, de acordo com a sua maquininha. Use 0 para "sem acréscimo". Deixe vazio a partir da parcela que não quer oferecer. Sem taxas preenchidas, o simulador não aparece na loja.</p>
    <div class="wide" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:10px">
      ${Array.from({ length: 18 }, (_, i) => `<label>${i + 1}x (%)<input name="rate_${i + 1}" inputmode="decimal" value="${rates[i] ?? ''}" placeholder="—"></label>`).join('')}
    </div>
    <label class="wide">Observação do parcelamento<input name="installment_note" value="${esc(s.installment_note || '')}" placeholder="Ex.: Parcelamento no cartão de crédito. Valores sujeitos à aprovação."></label>

    <div class="wide row"><button class="primary" type="submit">Salvar configurações</button></div>
  </form>`;
  $('#sf', box).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target).entries());
    const wa = f.whatsapp.replace(/\D/g, '');
    if (wa && (wa.length < 12 || wa.length > 15)) return toast('WhatsApp: use DDI + DDD + número, ex.: 5585999999999.', true);
    const r = [];
    for (let i = 1; i <= 18; i++) {
      const v = String(f[`rate_${i}`] || '').trim();
      if (v === '') break;
      const n = Number(v.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 100) return toast(`Taxa inválida em ${i}x.`, true);
      r.push(n);
    }
    const row = {
      whatsapp: wa || null, instagram: f.instagram.replace(/^@/, '').trim() || null, email: f.email.trim() || null,
      opening_hours: f.opening_hours.trim() || null, address: f.address.trim() || null,
      hero_title: f.hero_title.trim() || 'Seu próximo iPhone está aqui.', hero_subtitle: f.hero_subtitle.trim(),
      slogan: f.slogan.trim() || 'Tecnologia sem limites.', store_name: f.store_name.trim() || 'RK Imports',
      warranty_text: f.warranty_text.trim() || null, provenance_text: f.provenance_text.trim() || null,
      differentials: f.differentials.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return i > 0 ? { title: l.slice(0, i).trim(), text: l.slice(i + 1).trim() } : { title: l, text: '' }; }),
      installment_rates: r, installment_note: f.installment_note.trim() || null,
    };
    try { await q(sb.from('store_settings').update(row).eq('id', s.id)); toast('Configurações salvas.'); reload(); } catch (e) { fail(e); }
  });
}

async function tabPreview(box) {
  if (!STORE_URL) {
    box.innerHTML = `<div class="card"><h2 style="margin-top:0">Informe o endereço do site</h2>
      <p>O site da loja é um projeto separado. Depois de publicá-lo, coloque o endereço em <code>config.js</code>, na linha <code>STORE_URL</code> (ex.: <code>https://rkimports.vercel.app</code>), e suba o arquivo de novo.</p></div>`;
    return;
  }
  box.innerHTML = `<div class="card">
    <div class="row" style="margin-bottom:12px"><span class="muted">Como o cliente vê a loja agora.</span><span class="spacer"></span>
      <button type="button" data-w="390">Celular</button><button type="button" data-w="100%">Computador</button>
      <a href="${storeLink()}" target="_blank" rel="noopener"><button type="button">Abrir em nova aba</button></a></div>
    <div style="display:flex;justify-content:center"><iframe id="pv" src="${storeLink()}" title="Prévia da loja" style="width:390px;max-width:100%;height:760px;border:1px solid var(--border);border-radius:18px;background:#000"></iframe></div>
  </div>`;
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-w]');
    if (b) box.querySelector('#pv').style.width = b.dataset.w === '100%' ? '100%' : `${b.dataset.w}px`;
  });
}

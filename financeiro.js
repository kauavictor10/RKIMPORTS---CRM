// RK Imports — Registro de Movimentações Financeiras
// Livro de anotações entre os sócios: retiradas do caixa, dinheiro pessoal,
// pagamentos compartilhados e devoluções. NÃO altera o caixa, as despesas
// nem o dashboard (as tabelas fin_* são separadas de tudo).

export const FIN_STATUS = {
  pendente: 'Pendente',
  parcial: 'Parcialmente devolvido',
  regularizado: 'Regularizado',
  concluido: 'Concluído',
};
const STATUS_CHIP = { pendente: 'bad', parcial: 'warn', regularizado: 'ok', concluido: '' };
const PERIODS = { todos: 'Todo o histórico', mes: 'Este mês', mes_ant: 'Mês anterior', '30d': 'Últimos 30 dias', ano: 'Este ano', custom: 'Personalizado' };
const BUCKET = 'comprovantes';
const MAX_FILE = 15 * 1024 * 1024;

const SELECT = '*, lines:fin_record_lines(*), returns:fin_returns(*, payments:fin_return_payments(*)), attachments:fin_attachments(*)';

const ICON = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  clip: '<path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l8-8"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  in: '<path d="M12 4v12M6 10l6 6 6-6"/><path d="M4 20h16"/>',
  out: '<path d="M12 20V8M6 14l6-6 6 6"/><path d="M4 4h16"/>',
  back: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  open: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
};
const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

// Aceita "1.344,00", "1344,5", "1344.50" e "R$ 1.344".
const parseMoney = (v) => {
  let t = String(v ?? '').replace(/[^\d,.-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const sum = (arr, f) => round2(arr.reduce((a, x) => a + Number(f(x) || 0), 0));

export async function viewFinRecords(el, ctx) {
  const { sb, q, toast, fail, esc, brl, $, $$ } = ctx;
  const f = { period: 'todos', from: '', to: '', resp: '', status: '', search: '' };
  let rows = [];

  el.innerHTML = `
    <div class="page-head fin-head">
      <div>
        <h1>Movimentações financeiras</h1>
        <p class="muted fin-lead">Retiradas do caixa, dinheiro pessoal dos sócios, pagamentos divididos e devoluções. Fica só registrado aqui: não altera o caixa, as despesas nem o dashboard.</p>
      </div>
      <span class="spacer"></span>
      <button class="primary" id="fin-new">${svg('plus')} Nova movimentação</button>
    </div>
    <div class="grid kpis fin-kpis" id="fin-kpis"></div>
    <div class="card fin-owed" id="fin-owed" hidden></div>
    <div class="toolbar glass fin-filters">
      <label>Período<select data-k="period">${opts(PERIODS, f.period)}</select></label>
      <label data-custom hidden>De<input type="date" data-k="from"></label>
      <label data-custom hidden>Até<input type="date" data-k="to"></label>
      <label>Responsável<select data-k="resp"><option value="">Todos</option>${ctx.owners.map((o) => `<option value="${o.user_id}">${esc(o.display_name)}</option>`).join('')}</select></label>
      <label>Status<select data-k="status"><option value="">Todos</option><option value="abertos">Em aberto (pendente ou parcial)</option>${opts(FIN_STATUS, '')}</select></label>
      <label class="fin-search">Buscar<input type="search" data-k="search" placeholder="Título, descrição, anotação…"></label>
    </div>
    <div id="fin-list" class="fin-list"></div>`;

  function opts(map, sel) { return Object.entries(map).map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join(''); }

  const onFilter = (ev) => {
    const k = ev.target.dataset?.k;
    if (!k) return;
    f[k] = ev.target.value;
    if (k === 'period') $$('[data-custom]', el).forEach((l) => (l.hidden = f.period !== 'custom'));
    render();
  };
  $('.fin-filters', el).addEventListener('change', onFilter);
  $('.fin-filters', el).addEventListener('input', (ev) => { if (ev.target.dataset?.k === 'search') onFilter(ev); });
  $('#fin-new', el).addEventListener('click', () => openEditor(ctx, null, load));

  function range() {
    const now = new Date();
    const d = (y, m, day) => ctx.isoDate(new Date(y, m, day));
    const y = now.getFullYear(), m = now.getMonth();
    switch (f.period) {
      case 'mes': return [d(y, m, 1), d(y, m + 1, 0)];
      case 'mes_ant': return [d(y, m - 1, 1), d(y, m, 0)];
      case '30d': return [d(y, m, now.getDate() - 29), d(y, m, now.getDate())];
      case 'ano': return [`${y}-01-01`, `${y}-12-31`];
      case 'custom': return [f.from || '0000-01-01', f.to || '9999-12-31'];
      default: return ['0000-01-01', '9999-12-31'];
    }
  }

  function filtered() {
    const [a, b] = range();
    const s = f.search.trim().toLowerCase();
    return rows.filter((r) => r.occurred_on >= a && r.occurred_on <= b
      && (!f.resp || r.responsible_id === f.resp)
      && (!f.status || (f.status === 'abertos' ? ['pendente', 'parcial'].includes(r.status) : r.status === f.status))
      && (!s || [r.title, r.description, r.notes, r.purpose, ...r.lines.map((l) => l.description), ...r.returns.map((x) => x.description)]
        .some((t) => String(t || '').toLowerCase().includes(s))));
  }

  function render() {
    const list = filtered();
    const open = rows.filter((r) => r.status !== 'concluido');
    const pendingAll = sum(open, (r) => calc(r).pending);
    const [a, b] = range();
    const returnedPeriod = sum(rows.flatMap((r) => r.returns.flatMap((x) => x.payments)).filter((p) => p.paid_on >= a && p.paid_on <= b), (p) => p.amount);
    const openCount = rows.filter((r) => ['pendente', 'parcial'].includes(r.status)).length;
    $('#fin-kpis', el).innerHTML = `
      ${kpi('Falta devolver', brl(pendingAll), 'somando tudo que está em aberto', 'back', pendingAll > 0)}
      ${kpi('Em aberto', String(openCount), openCount === 1 ? 'movimentação pendente ou parcial' : 'movimentações pendentes ou parciais', 'open')}
      ${kpi('Devolvido', brl(returnedPeriod), f.period === 'todos' ? 'em todo o histórico' : 'no período filtrado', 'check')}
      ${kpi('Registros', String(list.length), 'no filtro atual', 'file')}`;

    // Quem deve para quem (só o que ainda falta devolver)
    const owed = new Map();
    for (const r of open) for (const x of r.returns) {
      const pend = round2(x.amount_due - sum(x.payments, (p) => p.amount));
      if (pend <= 0) continue;
      const key = `${partyLabel(ctx, x, 'debtor')} → ${partyLabel(ctx, x, 'creditor')}`;
      owed.set(key, round2((owed.get(key) || 0) + pend));
    }
    const owedBox = $('#fin-owed', el);
    owedBox.hidden = owed.size === 0;
    owedBox.innerHTML = owed.size ? `<div class="section-title">Quem ainda precisa devolver</div>
      <div class="fin-owed-list">${[...owed].sort((x, y) => y[1] - x[1]).map(([k, v]) => `<div class="fin-owed-row"><span>${esc(k)}</span><b class="neg">${brl(v)}</b></div>`).join('')}</div>` : '';

    $('#fin-list', el).innerHTML = list.length ? list.map((r) => cardHtml(ctx, r)).join('') : `
      <div class="card fin-empty">
        <p><b>${rows.length ? 'Nada encontrado com esses filtros.' : 'Nenhuma movimentação registrada ainda.'}</b></p>
        <p class="muted">${rows.length ? 'Mude o período, o status ou a busca.' : 'Registre uma operação inteira em um só lugar: de onde saiu o dinheiro, para onde foi, quem pagou quanto e o que falta devolver.'}</p>
        ${rows.length ? '' : `<button class="primary" data-new>${svg('plus')} Registrar a primeira</button>`}
      </div>`;
  }

  function kpi(label, value, sub, ico, warn = false) {
    return `<div class="kpi"><div class="kpi-top"><span class="label">${esc(label)}</span><span class="ico">${svg(ico)}</span></div>
      <div class="value ${warn ? 'neg' : ''}">${esc(value)}</div><div class="sub">${esc(sub)}</div></div>`;
  }

  el.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-new]')) return openEditor(ctx, null, load);
    const c = ev.target.closest('[data-rec]');
    if (c) { const r = rows.find((x) => x.id === c.dataset.rec); if (r) openDetail(ctx, r, load); }
  });
  el.addEventListener('keydown', (ev) => {
    const c = ev.target.closest('[data-rec]');
    if (c && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); c.click(); }
  });

  async function load() {
    rows = (await q(sb.from('fin_records').select(SELECT).order('occurred_on', { ascending: false }).order('created_at', { ascending: false }).limit(3000)))
      .map(normalize);
    render();
    return rows;
  }

  await load();
  return { refresh: load };
}

// ---------------------------------------------------------------------
// Cálculos e rótulos
// ---------------------------------------------------------------------
function normalize(r) {
  r.lines = (r.lines || []).sort((a, b) => a.sort - b.sort);
  r.returns = (r.returns || []).sort((a, b) => a.sort - b.sort);
  for (const x of r.returns) x.payments = (x.payments || []).sort((a, b) => (a.paid_on < b.paid_on ? -1 : a.paid_on > b.paid_on ? 1 : String(a.created_at).localeCompare(String(b.created_at))));
  r.attachments = (r.attachments || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return r;
}

function calc(r) {
  const origins = r.lines.filter((l) => l.kind === 'origem');
  const dests = r.lines.filter((l) => l.kind === 'destino');
  const due = sum(r.returns, (x) => x.amount_due);
  const returned = sum(r.returns.flatMap((x) => x.payments), (p) => p.amount);
  return {
    origins, dests,
    inTotal: sum(origins, (l) => l.amount),
    outTotal: sum(dests, (l) => l.amount),
    fromCash: sum(origins.filter((l) => l.party_type === 'caixa'), (l) => l.amount),
    due, returned, pending: round2(Math.max(0, due - returned)),
  };
}

function partyLabel(ctx, obj, prefix) {
  const type = obj[`${prefix}_type`];
  if (type === 'caixa') return 'Caixa da empresa';
  if (type === 'socio') return ctx.ownerName(obj[`${prefix}_owner`]);
  return obj[`${prefix}_name`] || 'Outra pessoa';
}

function statusChip(ctx, s) {
  return `<span class="chip ${STATUS_CHIP[s] ?? ''} fin-status">${ctx.esc(FIN_STATUS[s] || s)}</span>`;
}

function cardHtml(ctx, r) {
  const { esc, brl, fmtDate, ownerName } = ctx;
  const c = calc(r);
  const main = r.total_amount != null ? Number(r.total_amount) : Math.max(c.inTotal, c.outTotal);
  const pct = c.due ? Math.min(100, Math.round(c.returned / c.due * 100)) : 0;
  const sources = c.origins.map((l) => partyLabel(ctx, l, 'party'));
  const uniq = [...new Set(sources)];
  return `<article class="card fin-card" data-rec="${r.id}" tabindex="0" role="button" aria-label="Abrir ${esc(r.title)}">
    <div class="fin-card-top">
      <div class="fin-card-title"><h3>${esc(r.title)}</h3>
        <div class="muted fin-meta">${fmtDate(r.occurred_on)} · ${esc(ownerName(r.responsible_id))}${r.attachments.length ? ` · ${svg('clip')} ${r.attachments.length}` : ''}</div></div>
      ${statusChip(ctx, r.status)}
    </div>
    <div class="fin-card-mid">
      <div><span class="muted">Valor da operação</span><b>${brl(main)}</b></div>
      ${c.fromCash ? `<div><span class="muted">Saiu do caixa</span><b>${brl(c.fromCash)}</b></div>` : ''}
      ${c.due ? `<div><span class="muted">Falta devolver</span><b class="${c.pending ? 'neg' : 'pos'}">${brl(c.pending)}</b></div>` : ''}
    </div>
    ${uniq.length ? `<div class="fin-parts">${uniq.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : ''}
    ${c.due ? `<div class="fin-progress" title="Devolvido ${pct}%"><i style="width:${pct}%"></i></div><div class="muted fin-progress-l">Devolvido ${brl(c.returned)} de ${brl(c.due)}</div>` : ''}
  </article>`;
}

// ---------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------
function openDetail(ctx, rec, reload) {
  const { esc, brl, fmtDate, fmtDateTime, ownerName, dialog, q, sb, toast, fail, $ } = ctx;
  const toNum = parseMoney;
  const d = dialog('<div class="fin-detail"><p class="loading">Carregando…</p></div>');
  d.classList.add('fin-dialog');
  let r = rec;

  async function refresh() {
    const all = await reload();
    r = all.find((x) => x.id === r.id);
    if (!r) { d.close(); return; }
    paint();
  }

  function paint() {
    const c = calc(r);
    const lineRows = (arr, withParty) => arr.map((l) => `<tr>
      ${withParty ? `<td><b>${esc(partyLabel(ctx, l, 'party'))}</b></td>` : ''}<td>${esc(l.description || '—')}</td><td class="num">${brl(l.amount)}</td></tr>`).join('');
    d.querySelector('.fin-detail').innerHTML = `
      <div class="fin-d-head">
        <div><div class="muted fin-meta">${fmtDate(r.occurred_on)} · responsável ${esc(ownerName(r.responsible_id))}</div>
          <h2 class="fin-d-title">${esc(r.title)}</h2></div>
        <span class="spacer"></span>${statusChip(ctx, r.status)}
        <button data-close aria-label="Fechar" class="fin-icon-btn">${svg('x')}</button>
      </div>

      <div class="fin-d-stats">
        <div><span class="muted">Valor da operação</span><b>${r.total_amount != null ? brl(r.total_amount) : '—'}</b></div>
        <div><span class="muted">Entrou (origens)</span><b>${brl(c.inTotal)}</b></div>
        <div><span class="muted">Saiu (destinos)</span><b>${brl(c.outTotal)}</b></div>
        <div><span class="muted">Falta devolver</span><b class="${c.pending ? 'neg' : c.due ? 'pos' : ''}">${c.due ? brl(c.pending) : '—'}</b></div>
      </div>

      ${r.purpose ? `<p class="fin-purpose"><span class="muted">Destino / finalidade:</span> ${esc(r.purpose)}</p>` : ''}
      ${r.description ? `<p class="fin-desc">${esc(r.description)}</p>` : ''}

      <div class="grid two fin-d-grid">
        <section class="fin-sec"><div class="section-title">${svg('in')} De onde veio o dinheiro</div>
          ${c.origins.length ? `<div class="table-wrap"><table><tbody>${lineRows(c.origins, true)}</tbody>
            <tfoot><tr><th colspan="2">Total</th><th class="num">${brl(c.inTotal)}</th></tr></tfoot></table></div>` : '<p class="muted">Nada informado.</p>'}
        </section>
        <section class="fin-sec"><div class="section-title">${svg('out')} Para onde foi</div>
          ${c.dests.length ? `<div class="table-wrap"><table><tbody>${lineRows(c.dests, false)}</tbody>
            <tfoot><tr><th>Total</th><th class="num">${brl(c.outTotal)}</th></tr></tfoot></table></div>` : '<p class="muted">Nada informado.</p>'}
        </section>
      </div>

      <section class="fin-sec"><div class="section-title">${svg('back')} Devoluções</div>
        ${r.returns.length ? r.returns.map((x) => {
          const paid = sum(x.payments, (p) => p.amount);
          const pend = round2(x.amount_due - paid);
          const pct = Math.min(100, Math.round(paid / x.amount_due * 100));
          return `<div class="fin-ret" data-ret="${x.id}">
            <div class="fin-ret-top">
              <div><b>${esc(partyLabel(ctx, x, 'debtor'))}</b> <span class="muted">devolve para</span> <b>${esc(partyLabel(ctx, x, 'creditor'))}</b>
                ${x.description ? `<div class="muted fin-meta">${esc(x.description)}</div>` : ''}</div>
              <span class="spacer"></span>
              <div class="fin-ret-nums"><span>Devido <b>${brl(x.amount_due)}</b></span><span>Devolvido <b class="pos">${brl(paid)}</b></span><span>Falta <b class="${pend > 0 ? 'neg' : 'pos'}">${brl(pend)}</b></span></div>
            </div>
            <div class="fin-progress"><i style="width:${pct}%"></i></div>
            ${x.payments.length ? `<ul class="fin-pays">${x.payments.map((p) => `<li data-pay="${p.id}"><span>${fmtDate(p.paid_on)}</span><b>${brl(p.amount)}</b><span class="muted">${esc(p.notes || '')}</span><span class="muted fin-by">por ${esc(ownerName(p.created_by))}</span><button class="small fin-icon-btn" data-del-pay title="Excluir este valor devolvido" aria-label="Excluir este valor devolvido">${svg('x')}</button></li>`).join('')}</ul>` : ''}
            ${pend > 0 ? `<form class="fin-pay-form" data-pay-form hidden>
                <label>Valor devolvido<input name="amount" inputmode="decimal" value="${String(pend).replace('.', ',')}" required></label>
                <label>Data<input type="date" name="paid_on" value="${ctx.isoDate(new Date())}" required></label>
                <label class="grow">Observação<input name="notes" placeholder="Ex.: Pix para a conta da empresa"></label>
                <div class="row"><button class="primary small" type="submit">Salvar</button><button class="small" type="button" data-pay-cancel>Cancelar</button></div>
              </form>
              <button class="small" data-pay-open>${svg('plus')} Registrar devolução</button>` : '<span class="chip ok">Devolvido</span>'}
          </div>`;
        }).join('') : '<p class="muted">Nenhuma devolução prevista. Para cadastrar quem deve devolver, toque em Editar.</p>'}
      </section>

      ${r.notes ? `<section class="fin-sec"><div class="section-title">Anotações</div><p class="fin-notes">${esc(r.notes)}</p></section>` : ''}

      <section class="fin-sec"><div class="section-title">${svg('clip')} Comprovantes</div>
        <div class="fin-files" id="fin-files">${r.attachments.length ? r.attachments.map((a) => fileHtml(ctx, a)).join('') : '<p class="muted">Nenhum comprovante.</p>'}</div>
        <label class="fin-upload"><input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" hidden>${svg('plus')} Anexar comprovante</label>
      </section>

      <div class="fin-d-foot">
        <span class="muted">Registrado por ${esc(ownerName(r.created_by))} em ${fmtDateTime(r.created_at)}${r.updated_at !== r.created_at ? ` · editado por ${esc(ownerName(r.updated_by))} em ${fmtDateTime(r.updated_at)}` : ''}</span>
        <span class="spacer"></span>
        <button class="danger small" data-delete>Excluir</button>
        <button class="primary" data-edit>Editar</button>
      </div>`;
    loadThumbs(ctx, d, r.attachments);
  }

  d.addEventListener('click', async (ev) => {
    const t = ev.target;
    if (t.closest('[data-edit]')) { d.close(); openEditor(ctx, r, reload); return; }
    if (t.closest('[data-delete]')) {
      if (!confirm(`Excluir "${r.title}"? Some da lista, mas continua registrado na Auditoria.`)) return;
      try {
        const paths = r.attachments.map((a) => a.path);
        await q(sb.from('fin_records').delete().eq('id', r.id));
        if (paths.length) await sb.storage.from(BUCKET).remove(paths);
        toast('Movimentação excluída.'); d.close(); reload().catch(fail);
      } catch (e) { fail(e); }
      return;
    }
    const ret = t.closest('[data-ret]');
    if (ret && t.closest('[data-pay-open]')) { $('[data-pay-form]', ret).hidden = false; t.closest('[data-pay-open]').hidden = true; $('[name=amount]', ret).focus(); return; }
    if (ret && t.closest('[data-pay-cancel]')) { $('[data-pay-form]', ret).hidden = true; $('[data-pay-open]', ret).hidden = false; return; }
    if (t.closest('[data-del-pay]')) {
      const li = t.closest('[data-pay]');
      if (!confirm('Excluir este valor devolvido?')) return;
      try { await q(sb.from('fin_return_payments').delete().eq('id', li.dataset.pay)); toast('Valor removido.'); await refresh(); } catch (e) { fail(e); }
      return;
    }
    const fileBtn = t.closest('[data-file]');
    if (fileBtn && t.closest('[data-del-file]')) {
      const a = r.attachments.find((x) => x.id === fileBtn.dataset.file);
      if (!confirm(`Excluir o comprovante "${a.file_name}"?`)) return;
      try {
        await q(sb.from('fin_attachments').delete().eq('id', a.id));
        await sb.storage.from(BUCKET).remove([a.path]);
        toast('Comprovante excluído.'); await refresh();
      } catch (e) { fail(e); }
      return;
    }
    if (fileBtn) {
      const a = r.attachments.find((x) => x.id === fileBtn.dataset.file);
      const win = window.open('', '_blank');
      try {
        const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(a.path, 600);
        if (error) throw error;
        if (win) win.location.href = data.signedUrl; else location.href = data.signedUrl;
      } catch (e) { win?.close(); fail(e); }
    }
  });

  d.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('[data-pay-form]');
    if (!form) return;
    ev.preventDefault();
    const ret = form.closest('[data-ret]');
    const amount = round2(toNum(form.elements.amount.value));
    if (amount <= 0) { toast('Informe o valor devolvido.', true); return; }
    try {
      await q(sb.from('fin_return_payments').insert({ return_id: ret.dataset.ret, amount, paid_on: form.elements.paid_on.value, notes: form.elements.notes.value.trim() || null }));
      toast('Devolução registrada.');
      await refresh();
    } catch (e) { fail(e); }
  });

  d.addEventListener('change', async (ev) => {
    if (!ev.target.matches('.fin-upload input[type=file]')) return;
    const files = [...ev.target.files];
    ev.target.value = '';
    if (!files.length) return;
    try {
      await uploadFiles(ctx, r.id, files);
      toast(files.length > 1 ? 'Comprovantes anexados.' : 'Comprovante anexado.');
      await refresh();
    } catch (e) { fail(e); }
  });

  paint();
}

function fileHtml(ctx, a) {
  const { esc } = ctx;
  const img = /^image\//.test(a.mime_type || '');
  return `<div class="fin-file" data-file="${a.id}" role="button" tabindex="0" title="Abrir ${esc(a.file_name)}">
    <div class="fin-thumb">${img ? `<img data-thumb="${esc(a.path)}" alt="">` : svg('file')}</div>
    <div class="fin-file-name">${esc(a.file_name)}</div>
    <button class="fin-icon-btn fin-file-del" data-del-file title="Excluir comprovante" aria-label="Excluir comprovante">${svg('x')}</button>
  </div>`;
}

async function loadThumbs(ctx, root, attachments) {
  const paths = attachments.filter((a) => /^image\//.test(a.mime_type || '')).map((a) => a.path);
  if (!paths.length) return;
  try {
    const { data } = await ctx.sb.storage.from(BUCKET).createSignedUrls(paths, 600);
    for (const s of data || []) {
      const img = [...root.querySelectorAll('img[data-thumb]')].find((i) => i.dataset.thumb === s.path);
      if (img && s.signedUrl) img.src = s.signedUrl;
    }
  } catch { /* miniatura é opcional */ }
}

async function uploadFiles(ctx, recordId, files) {
  for (const file of files) {
    if (file.size > MAX_FILE) throw new Error(`"${file.name}" passa de 15 MB.`);
    const clean = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-80);
    const path = `${recordId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${clean}`;
    const { error } = await ctx.sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
    if (error) throw error;
    await ctx.q(ctx.sb.from('fin_attachments').insert({ record_id: recordId, path, file_name: file.name, mime_type: file.type || null, size_bytes: file.size }));
  }
}

// ---------------------------------------------------------------------
// Editor (nova / editar)
// ---------------------------------------------------------------------
function partySelect(ctx, value, name) {
  const { esc } = ctx;
  return `<select name="${name}">
    <option value="caixa" ${value === 'caixa' ? 'selected' : ''}>Caixa da empresa</option>
    ${ctx.owners.map((o) => `<option value="socio:${o.user_id}" ${value === `socio:${o.user_id}` ? 'selected' : ''}>${esc(o.display_name)} (dinheiro pessoal)</option>`).join('')}
    <option value="outro" ${value === 'outro' ? 'selected' : ''}>Outra pessoa</option>
  </select>`;
}
const partyValue = (obj, prefix) => (obj[`${prefix}_type`] === 'socio' ? `socio:${obj[`${prefix}_owner`]}` : obj[`${prefix}_type`] || 'caixa');
const moneyIn = (v) => (v == null || v === '' ? '' : String(round2(v)).replace('.', ','));

function openEditor(ctx, rec, reload) {
  const { esc, brl, dialog, toast, fail, sb, q, $, $$ } = ctx;
  const toNum = parseMoney;
  const editing = !!rec;
  const r = rec || { title: '', occurred_on: ctx.isoDate(new Date()), responsible_id: ctx.me?.user_id, status: 'pendente', lines: [], returns: [], attachments: [] };
  const origins = r.lines.filter((l) => l.kind === 'origem');
  const dests = r.lines.filter((l) => l.kind === 'destino');
  const ownerOpts = ctx.owners.map((o) => `<option value="${o.user_id}" ${o.user_id === r.responsible_id ? 'selected' : ''}>${esc(o.display_name)}</option>`).join('');
  const stOpts = Object.entries(FIN_STATUS).map(([v, l]) => `<option value="${v}" ${v === r.status ? 'selected' : ''}>${esc(l)}</option>`).join('');

  const d = dialog(`
    <form class="fin-editor" novalidate>
      <div class="fin-d-head">
        <h2 class="fin-d-title">${editing ? 'Editar movimentação' : 'Nova movimentação'}</h2>
        <span class="spacer"></span><button type="button" data-close aria-label="Fechar" class="fin-icon-btn">${svg('x')}</button>
      </div>

      <div class="form fin-form">
        <label class="wide">Título<input name="title" required maxlength="140" value="${esc(r.title)}" placeholder="Ex.: Pagamento da mentoria empresarial"></label>
        <label>Data<input type="date" name="occurred_on" required value="${esc(r.occurred_on)}"></label>
        <label>Responsável<select name="responsible_id">${ownerOpts}</select></label>
        <label>Valor total da operação<input name="total_amount" inputmode="decimal" value="${moneyIn(r.total_amount)}" placeholder="0,00"></label>
        <label>Status<select name="status">${stOpts}</select></label>
        <label class="wide">Destino / finalidade<input name="purpose" maxlength="200" value="${esc(r.purpose || '')}" placeholder="Para que o dinheiro foi usado"></label>
        <label class="wide">Descrição<textarea name="description" rows="2" placeholder="Resumo da operação">${esc(r.description || '')}</textarea></label>
      </div>

      <section class="fin-sec">
        <div class="fin-sec-head"><div class="section-title">${svg('in')} De onde veio o dinheiro</div><span class="muted">Caixa, dinheiro pessoal de cada sócio ou outra pessoa. Use uma linha por participante.</span></div>
        <div class="fin-rows" data-list="origem"></div>
        <button type="button" class="small" data-add="origem">${svg('plus')} Adicionar origem</button>
      </section>

      <section class="fin-sec">
        <div class="fin-sec-head"><div class="section-title">${svg('out')} Para onde foi</div><span class="muted">Cada pagamento ou uso do dinheiro.</span></div>
        <div class="fin-rows" data-list="destino"></div>
        <button type="button" class="small" data-add="destino">${svg('plus')} Adicionar destino</button>
      </section>

      <section class="fin-sec">
        <div class="fin-sec-head"><div class="section-title">${svg('back')} Devoluções</div><span class="muted">Quem precisa devolver, para quem e quanto. Os valores devolvidos são registrados depois, na própria movimentação.</span></div>
        <div class="fin-rows" data-list="devolucao"></div>
        <button type="button" class="small" data-add="devolucao">${svg('plus')} Adicionar devolução</button>
      </section>

      <div class="fin-sum" id="fin-sum"></div>

      <section class="fin-sec">
        <label class="fin-full">Anotações<textarea name="notes" rows="4" placeholder="Detalhe a operação: combinados entre os sócios, prazos, contas usadas…">${esc(r.notes || '')}</textarea></label>
      </section>

      ${editing ? '' : `<section class="fin-sec"><div class="section-title">${svg('clip')} Comprovantes</div>
        <label class="fin-upload"><input type="file" name="files" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" hidden>${svg('plus')} Escolher arquivos</label>
        <div class="muted fin-picked" id="fin-picked"></div></section>`}

      <div class="fin-d-foot">
        <span class="muted">Não altera o saldo do caixa.</span><span class="spacer"></span>
        <button type="button" data-close>Cancelar</button>
        <button class="primary" type="submit">${editing ? 'Salvar alterações' : 'Registrar movimentação'}</button>
      </div>
    </form>`);
  d.classList.add('fin-dialog');
  const form = d.querySelector('form');

  const rowHtml = (kind, x = {}) => {
    if (kind === 'origem') {
      const pv = partyValue(x, 'party');
      return `<div class="fin-row fin-row-o" data-kind="origem" data-id="${x.id || ''}">
        <label>Fonte${partySelect(ctx, pv, 'party')}</label>
        <label class="fin-other" ${pv === 'outro' ? '' : 'hidden'}>Nome<input name="party_name" value="${esc(x.party_name || '')}" placeholder="Quem colocou"></label>
        <label class="grow">Descrição<input name="description" value="${esc(x.description || '')}" placeholder="Ex.: Retirada do caixa"></label>
        <label class="fin-amt">Valor<input name="amount" inputmode="decimal" value="${moneyIn(x.amount)}" placeholder="0,00"></label>
        <button type="button" class="fin-icon-btn" data-rm title="Remover linha" aria-label="Remover linha">${svg('x')}</button>
      </div>`;
    }
    if (kind === 'destino') {
      return `<div class="fin-row fin-row-d" data-kind="destino" data-id="${x.id || ''}">
        <label class="grow">Descrição<input name="description" value="${esc(x.description || '')}" placeholder="Ex.: Pagamento da mentoria"></label>
        <label class="fin-amt">Valor<input name="amount" inputmode="decimal" value="${moneyIn(x.amount)}" placeholder="0,00"></label>
        <button type="button" class="fin-icon-btn" data-rm title="Remover linha" aria-label="Remover linha">${svg('x')}</button>
      </div>`;
    }
    const dv = x.id ? partyValue(x, 'debtor') : (ctx.me ? `socio:${ctx.me.user_id}` : 'caixa');
    const cv = x.id ? partyValue(x, 'creditor') : 'caixa';
    const paid = sum(x.payments || [], (p) => p.amount);
    return `<div class="fin-row fin-row-r" data-kind="devolucao" data-id="${x.id || ''}" data-paid="${paid}">
      <label>Quem devolve${partySelect(ctx, dv, 'debtor')}</label>
      <label class="fin-other" data-for="debtor" ${dv === 'outro' ? '' : 'hidden'}>Nome<input name="debtor_name" value="${esc(x.debtor_name || '')}"></label>
      <label>Para quem${partySelect(ctx, cv, 'creditor')}</label>
      <label class="fin-other" data-for="creditor" ${cv === 'outro' ? '' : 'hidden'}>Nome<input name="creditor_name" value="${esc(x.creditor_name || '')}"></label>
      <label class="fin-amt">Valor<input name="amount_due" inputmode="decimal" value="${moneyIn(x.amount_due)}" placeholder="0,00"></label>
      <label class="grow">Motivo<input name="description" value="${esc(x.description || '')}" placeholder="Ex.: Restante para o caixa"></label>
      ${paid ? `<span class="chip ok fin-paid">Já devolvido ${brl(paid)}</span>` : ''}
      <button type="button" class="fin-icon-btn" data-rm title="Remover linha" aria-label="Remover linha">${svg('x')}</button>
    </div>`;
  };

  const lists = { origem: $('[data-list=origem]', d), destino: $('[data-list=destino]', d), devolucao: $('[data-list=devolucao]', d) };
  lists.origem.innerHTML = (origins.length ? origins : [{}]).map((x) => rowHtml('origem', x)).join('');
  lists.destino.innerHTML = (dests.length ? dests : [{}]).map((x) => rowHtml('destino', x)).join('');
  lists.devolucao.innerHTML = r.returns.map((x) => rowHtml('devolucao', x)).join('');

  const readRows = () => {
    const pick = (row, sel, prefix) => {
      const v = row.querySelector(`[name=${sel}]`).value;
      if (v === 'caixa') return { [`${prefix}_type`]: 'caixa', [`${prefix}_owner`]: null };
      if (v === 'outro') return { [`${prefix}_type`]: 'outro', [`${prefix}_owner`]: null };
      return { [`${prefix}_type`]: 'socio', [`${prefix}_owner`]: v.slice(6) };
    };
    const lines = [];
    for (const row of $$('.fin-row-o', d)) {
      const amount = row.querySelector('[name=amount]').value.trim();
      const desc = row.querySelector('[name=description]').value.trim();
      if (!amount && !desc) continue;
      lines.push({ id: row.dataset.id || null, kind: 'origem', ...pick(row, 'party', 'party'), party_name: row.querySelector('[name=party_name]').value.trim() || null, description: desc || null, amount: round2(toNum(amount)), _row: row });
    }
    for (const row of $$('.fin-row-d', d)) {
      const amount = row.querySelector('[name=amount]').value.trim();
      const desc = row.querySelector('[name=description]').value.trim();
      if (!amount && !desc) continue;
      lines.push({ id: row.dataset.id || null, kind: 'destino', description: desc || null, amount: round2(toNum(amount)), _row: row });
    }
    const returns = [];
    for (const row of $$('.fin-row-r', d)) {
      returns.push({ id: row.dataset.id || null, ...pick(row, 'debtor', 'debtor'), ...pick(row, 'creditor', 'creditor'),
        debtor_name: row.querySelector('[name=debtor_name]').value.trim() || null, creditor_name: row.querySelector('[name=creditor_name]').value.trim() || null,
        amount_due: round2(toNum(row.querySelector('[name=amount_due]').value)), description: row.querySelector('[name=description]').value.trim() || null,
        _paid: Number(row.dataset.paid || 0), _row: row });
    }
    return { lines, returns };
  };

  const updateSum = () => {
    const { lines, returns } = readRows();
    const inT = sum(lines.filter((l) => l.kind === 'origem'), (l) => l.amount);
    const outT = sum(lines.filter((l) => l.kind === 'destino'), (l) => l.amount);
    const due = sum(returns, (x) => x.amount_due);
    const paid = sum(returns, (x) => x._paid);
    const diff = round2(inT - outT);
    $('#fin-sum', d).innerHTML = `
      <div><span class="muted">Entrou</span><b>${brl(inT)}</b></div>
      <div><span class="muted">Saiu</span><b>${brl(outT)}</b></div>
      <div><span class="muted">Diferença</span><b class="${diff ? (diff > 0 ? 'pos' : 'neg') : ''}">${brl(diff)}</b></div>
      <div><span class="muted">A devolver</span><b class="${due - paid > 0 ? 'neg' : ''}">${brl(Math.max(0, due - paid))}</b></div>`;
  };

  d.addEventListener('click', (ev) => {
    const add = ev.target.closest('[data-add]');
    if (add) {
      lists[add.dataset.add].insertAdjacentHTML('beforeend', rowHtml(add.dataset.add));
      lists[add.dataset.add].lastElementChild.querySelector('input, select')?.focus();
      updateSum();
      return;
    }
    const rm = ev.target.closest('[data-rm]');
    if (rm) {
      const row = rm.closest('.fin-row');
      if (Number(row.dataset.paid || 0) > 0) { toast('Essa devolução já tem valores devolvidos. Exclua esses valores na movimentação antes de remover.', true); return; }
      row.remove();
      updateSum();
    }
  });
  d.addEventListener('input', updateSum);
  d.addEventListener('change', (ev) => {
    const s = ev.target;
    if (s.matches('select[name=party]')) s.closest('.fin-row').querySelector('.fin-other').hidden = s.value !== 'outro';
    if (s.matches('select[name=debtor], select[name=creditor]')) s.closest('.fin-row').querySelector(`[data-for=${s.name}]`).hidden = s.value !== 'outro';
    if (s.matches('input[name=files]')) {
      const fs = [...s.files];
      $('#fin-picked', d).textContent = fs.length ? fs.map((x) => x.name).join(', ') : '';
    }
    updateSum();
  });
  updateSum();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $$('.fin-invalid', d).forEach((x) => x.classList.remove('fin-invalid'));
    const bad = (node, msg) => { node.classList.add('fin-invalid'); node.focus(); toast(msg, true); };
    if (!form.elements.title.value.trim()) return bad(form.elements.title, 'Informe o título.');
    if (!form.elements.occurred_on.value) return bad(form.elements.occurred_on, 'Informe a data.');
    const total = form.elements.total_amount.value.trim();
    if (total && !(toNum(total) >= 0)) return bad(form.elements.total_amount, 'Valor total inválido.');
    const { lines, returns } = readRows();
    for (const l of lines) {
      const inp = l._row.querySelector('[name=amount]');
      if (!(l.amount > 0)) return bad(inp, 'Informe o valor de cada linha (ou apague a linha vazia).');
      if (l.kind === 'origem' && l.party_type === 'outro' && !l.party_name) return bad(l._row.querySelector('[name=party_name]'), 'Informe o nome de quem colocou o dinheiro.');
    }
    for (const x of returns) {
      const inp = x._row.querySelector('[name=amount_due]');
      if (!(x.amount_due > 0)) return bad(inp, 'Informe o valor de cada devolução.');
      if (x.amount_due + 0.004 < x._paid) return bad(inp, `Essa devolução já tem ${brl(x._paid)} devolvidos; o valor não pode ser menor.`);
      if (x.debtor_type === 'outro' && !x.debtor_name) return bad(x._row.querySelector('[name=debtor_name]'), 'Informe o nome de quem devolve.');
      if (x.creditor_type === 'outro' && !x.creditor_name) return bad(x._row.querySelector('[name=creditor_name]'), 'Informe para quem vai a devolução.');
      if (x.debtor_type === x.creditor_type && x.debtor_owner === x.creditor_owner && x.debtor_type !== 'outro') return bad(x._row.querySelector('[name=creditor]'), 'Quem devolve e quem recebe não podem ser o mesmo.');
    }
    const strip = (o) => { const c = { ...o }; delete c._row; delete c._paid; return c; };
    const payload = {
      id: rec?.id || null,
      title: form.elements.title.value.trim(), occurred_on: form.elements.occurred_on.value, responsible_id: form.elements.responsible_id.value,
      total_amount: total ? round2(toNum(total)) : null, status: form.elements.status.value,
      purpose: form.elements.purpose.value.trim(), description: form.elements.description.value.trim(), notes: form.elements.notes.value.trim(),
      lines: lines.map(strip), returns: returns.map(strip),
    };
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const id = await q(sb.rpc('fin_save_record', { p: payload }));
      const files = form.elements.files ? [...form.elements.files.files] : [];
      if (files.length) {
        try { await uploadFiles(ctx, id, files); } catch (e) { fail(e); toast('Movimentação salva, mas um comprovante não subiu. Anexe de novo pela movimentação.', true); }
      }
      toast(editing ? 'Movimentação atualizada.' : 'Movimentação registrada.');
      d.close();
      const all = await reload();
      const saved = all.find((x) => x.id === id);
      if (saved) openDetail(ctx, saved, reload);
    } catch (e) { fail(e); btn.disabled = false; }
  });

  setTimeout(() => form.elements.title.focus(), 50);
}

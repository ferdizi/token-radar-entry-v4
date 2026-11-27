// Token Launch Radar v4 — dashboard.
// Renders the ranked board, the detail pages and the Method tab from
// window.RADAR (written by main.ts as data.js). No network, no trackers.
// The reader's Capital and Airdrop-share controls recompute every slice, net,
// $/hour and verdict on the page — the numbers you see are the numbers at
// your capital, not a screenshot of someone else's.

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt$ = (x) => {
  if (x === null || x === undefined || !isFinite(x)) return '—';
  const neg = x < 0;
  const a = Math.abs(x);
  const s = a >= 1000 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2);
  return (neg ? '-$' : '$') + s;
};
const compact = (x) => {
  if (x === null || x === undefined || !isFinite(x)) return '—';
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(2) + 'M';
  if (x >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'K';
  return fmt$(x);
};
const pct = (x, d = 1) => (x === null || x === undefined || !isFinite(x) ? '—' : (x * 100).toFixed(d) + '%');
const days = (n) => {
  if (n === null || n === undefined) return '—';
  if (n < 365) return n + 'd';
  const y = Math.floor(n / 365);
  return y + 'y ' + (n % 365) + 'd';
};

const state = { tab: 'board', q: '', cat: '', chain: '', tier: '', verdict: '', minTvl: 0, capital: 1000, share: 0.1, seven: '', sort: 'implied' };

function econ(r, C, s) {
  const slice = (C / (r.tvl_usd + C)) * s * r.implied_value_usd;
  const tbill = C * 0.04 * (r.hold_days / 365);
  const net = slice - r.fees_usd - tbill;
  const hours = r.work_minutes / 60;
  const perHour = hours > 0 ? net / hours : 0;
  const verdict = net > 0 ? 'FARM' : slice > r.fees_usd ? 'THIN' : 'SKIP';
  const sliceLow = (C / (r.tvl_usd + C)) * s * r.band_low_usd;
  const robust = sliceLow - r.fees_usd - tbill > 0;
  return { slice, tbill, net, perHour, verdict, robust };
}

function tierOf(tvl) {
  if (tvl >= 1e8) return 'Whale';
  if (tvl >= 1e7) return 'Large';
  if (tvl >= 1e6) return 'Mid';
  return 'Small';
}

function filteredRows() {
  let rows = R.rows.filter((r) => {
    if (state.q && !(r.name + ' ' + r.slug).toLowerCase().includes(state.q)) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.tier && tierOf(r.tvl_usd) !== state.tier) return false;
    if (state.minTvl && r.tvl_usd < state.minTvl) return false;
    if (state.seven === 'up' && !(r.change_7d !== null && r.change_7d > 0)) return false;
    if (state.seven === 'down' && !(r.change_7d !== null && r.change_7d < 0)) return false;
    const e = econ(r, state.capital, state.share);
    if (state.verdict && e.verdict !== state.verdict) return false;
    return true;
  });
  const key =
    state.sort === 'net' ? (r) => econ(r, state.capital, state.share).net :
    state.sort === 'hour' ? (r) => econ(r, state.capital, state.share).perHour :
    state.sort === 'tvl' ? (r) => r.tvl_usd : (r) => r.implied_value_usd;
  return rows.sort((a, b) => key(b) - key(a));
}

// ---------- header / panels / kpis ----------

function renderChrome() {
  $('mastMeta').textContent = `Snapshot ${R.meta.snapshot_date} · Watchlist ${R.integrity.n_watchlist_found}/${R.meta.watchlist_size} found · Board ${R.rows.length}/${R.rows.length} rows`;
  $('footDate').textContent = R.meta.snapshot_date;
  const ig = R.integrity;
  $('integrity').innerHTML =
    `Snapshot ${R.meta.snapshot_date} · ${ig.n_protocols} protocols · ` +
    `7-day change reported on ${ig.pct_7d_reported}% of ranked rows · ` +
    `${ig.n_null_category} protocols with no category on record · ` +
    `curve fitted on ${ig.n_live_fit} live tokens (R² ${ig.r2}) · ` +
    `${ig.n_set_aside} protocols set aside, listed with reasons on their own tab`;
  const bt = R.backtest;
  const best = [...R.rows].filter((r) => r.verdict === 'FARM').sort((a, b) => b.per_hour_usd - a.per_hour_usd)[0];
  $('panels').innerHTML =
    `<div class="panel"><h2>How a launch is priced</h2>` +
    `<p>Implied value = curve(TVL) × family offset × growth × seasoning × sibling.</p>` +
    `<p class="big">ln(mcap) = ${R.fit.a.toFixed(2)} + ${R.fit.b.toFixed(3)} · ln(TVL)</p>` +
    `<p class="sub">Fitted on ${R.fit.n} live tokens. Leave-one-out miss ×${bt.loo.median_miss_x.toFixed(2)} — a flat multiple misses by ×${bt.loo_flat.median_miss_x.toFixed(2)}. ${pct(bt.loo.within_3x, 0)} of live tokens land within 3×.</p>` +
    `<p>${best ? `Best farm right now: <b>${esc(best.name)}</b>, +${fmt$(best.per_hour_usd)}/h at $1,000.` : 'No FARM row at $1,000.'}</p></div>` +
    `<div class="panel"><h2>Traded tokens and the curve</h2><div id="scatter"></div>` +
    `<p class="sub">Each dot is a live token; the line is the fitted curve. Dots far above the line are categories the market pays up for — the family offsets below capture that.</p></div>` +
    `<div class="panel"><h2>Farm next</h2><p>Top 5 by $/hour at $1,000, 10% airdrop share:</p><ol>` +
    R.top_farm.map((s) => { const r = R.rows.find((x) => x.slug === s); return `<li><a href="#/protocol/${r.slug}">${esc(r.name)}</a> — ${fmt$(r.per_hour_usd)}/h, ${esc(r.best_chain)}, ${r.hold_days}d hold</li>`; }).join('') +
    `</ol><p class="sub">${ig.counts.FARM} FARM · ${ig.counts.THIN} THIN · ${ig.counts.SKIP} SKIP of ${R.rows.length} ranked. ${ig.robust_count} stay profitable even at the low end of their band.</p></div>`;
  drawScatter($('scatter'));
  const w = R.rows.filter((r) => r.on_watchlist);
  $('kpis').innerHTML =
    `<div class="kpi"><div class="n">${ig.counts.FARM}</div><div class="l">Farm · net &gt; 0</div></div>` +
    `<div class="kpi"><div class="n">${ig.counts.THIN}</div><div class="l">Thin · beats fees only</div></div>` +
    `<div class="kpi"><div class="n">${ig.counts.SKIP}</div><div class="l">Skip · below fees</div></div>` +
    `<div class="kpi"><div class="n">${ig.robust_count}</div><div class="l">Robust · pays at band low</div></div>` +
    `<div class="kpi"><div class="n">${ig.watchlist_farm}/40</div><div class="l">Watchlist farm</div></div>` +
    `<div class="kpi"><div class="n">${best ? fmt$(best.per_hour_usd) + '/h' : '—'}</div><div class="l">Best $/hour · ${best ? esc(best.name) : ''}</div></div>` +
    `<div class="kpi"><div class="n">${pct(ig.median_odds, 0)}</div><div class="l">Median launch odds</div></div>`;
  const tabs = [
    ['board', `No token yet (${R.rows.length})`],
    ['live', `Token trades (${R.live.length})`],
    ['setaside', `Set aside (${R.set_aside.length})`],
    ['method', 'Method and backtest'],
  ];
  $('tabs').innerHTML = tabs.map(([t, label]) =>
    `<a class="tab${state.tab === t ? ' on' : ''}" href="${t === 'method' ? '#/method' : '#/'}${t === 'board' ? '' : t}" data-tab="${t}">${label}</a>`).join('');
}

// ---------- charts ----------

function svgOpen(w, h) { return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block;height:auto" role="img">`; }

function drawScatter(el) {
  if (!el) return;
  const pts = R.live.filter((p) => p.tvl_usd > 0 && p.mcap_usd !== null && p.mcap_usd > 0);
  const W = 520, H = 260, P = 34;
  const xs = pts.map((p) => Math.log10(p.tvl_usd));
  const ys = pts.map((p) => Math.log10(p.mcap_usd));
  const x0 = Math.min(...xs) - 0.2, x1 = Math.max(...xs) + 0.2;
  const y0 = Math.min(...ys) - 0.2, y1 = Math.max(...ys) + 0.2;
  const X = (v) => P + ((v - x0) / (x1 - x0)) * (W - 2 * P);
  const Y = (v) => H - P - ((v - y0) / (y1 - y0)) * (H - 2 * P);
  let s = svgOpen(W, H);
  s += `<line x1="${P}" y1="${H - P}" x2="${W - P}" y2="${H - P}" stroke="#ccc"/><line x1="${P}" y1="${P}" x2="${P}" y2="${H - P}" stroke="#ccc"/>`;
  const a = R.fit.a / Math.LN10, b = R.fit.b;
  s += `<line x1="${X(x0)}" y1="${Y(a + b * x0)}" x2="${X(x1)}" y2="${Y(a + b * x1)}" stroke="#166534" stroke-width="2"/>`;
  for (const p of pts) {
    s += `<circle cx="${X(Math.log10(p.tvl_usd)).toFixed(1)}" cy="${Y(Math.log10(p.mcap_usd)).toFixed(1)}" r="2.4" fill="#0b3d2e" opacity="0.55"/>`;
  }
  s += `<text x="${W / 2}" y="${H - 8}" font-size="11" text-anchor="middle" fill="#6b6b60">TVL (log scale)</text>`;
  s += `<text x="12" y="${H / 2}" font-size="11" text-anchor="middle" fill="#6b6b60" transform="rotate(-90 12 ${H / 2})">Market cap (log scale)</text></svg>`;
  el.innerHTML = s;
}

function drawOos(el) {
  if (!el) return;
  const pts = R.backtest.loo_points || [];
  if (!pts.length) { el.innerHTML = '<p class="note">Leave-one-out points not shipped with this build.</p>'; return; }
  const W = 520, H = 260, P = 34;
  const xs = pts.map((p) => Math.log10(p.actual));
  const ys = pts.map((p) => Math.log10(p.predicted));
  const lo = Math.min(...xs, ...ys) - 0.2, hi = Math.max(...xs, ...ys) + 0.2;
  const X = (v) => P + ((v - lo) / (hi - lo)) * (W - 2 * P);
  const Y = (v) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  let s = svgOpen(W, H);
  s += `<line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="#b45309" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  for (const p of pts) {
    s += `<circle cx="${X(Math.log10(p.actual)).toFixed(1)}" cy="${Y(Math.log10(p.predicted)).toFixed(1)}" r="2.4" fill="#0b3d2e" opacity="0.55"/>`;
  }
  s += `<text x="${W / 2}" y="${H - 8}" font-size="11" text-anchor="middle" fill="#6b6b60">Actual market cap (log scale)</text>`;
  s += `<text x="12" y="${H / 2}" font-size="11" text-anchor="middle" fill="#6b6b60" transform="rotate(-90 12 ${H / 2})">Predicted (log scale)</text></svg>`;
  el.innerHTML = s + '<p class="note">Dashed line: perfect prediction. Points above it were over-predicted; below, under-predicted.</p>';
}

function drawOffsets(el) {
  if (!el) return;
  const offs = R.offsets.filter((o) => o.n >= 3);
  const W = 520, rowH = 18, H = rowH * offs.length + 20;
  const max = Math.max(...offs.map((o) => Math.abs(o.offset)));
  let s = svgOpen(W, H);
  offs.forEach((o, i) => {
    const y = 10 + i * rowH;
    const cx = W / 2;
    const w = (Math.abs(o.offset) / max) * (W / 2 - 90);
    const x = o.offset >= 0 ? cx : cx - w;
    s += `<text x="${cx - 6}" y="${y + 4}" font-size="11" text-anchor="end" fill="#191914">${esc(o.category)} (${o.n})</text>`;
    s += `<rect x="${x.toFixed(1)}" y="${y - 4}" width="${Math.max(1, w).toFixed(1)}" height="9" fill="${o.offset >= 0 ? '#166534' : '#b45309'}"/>`;
    s += `<text x="${(o.offset >= 0 ? x + w + 4 : x - 4).toFixed(1)}" y="${y + 4}" font-size="11" fill="#6b6b60" text-anchor="${o.offset >= 0 ? 'start' : 'end'}">${o.offset >= 0 ? '+' : ''}${o.offset.toFixed(2)}</text>`;
  });
  s += '</svg>';
  el.innerHTML = s;
}

// ---------- filters ----------

function renderFilters() {
  const cats = [...new Set(R.rows.map((r) => r.category))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  $('filters').innerHTML =
    `<input id="fQ" type="search" placeholder="Search protocol…" value="${esc(state.q)}" style="min-width:180px">` +
    `<select id="fCat"><option value="">All categories</option>${cats.map((c) => `<option${state.cat === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>` +
    `<select id="fChain"><option value="">All chains</option>${chains.map((c) => `<option${state.chain === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>` +
    `<select id="fTier"><option value="">All tiers</option>${['Whale', 'Large', 'Mid', 'Small'].map((t) => `<option${state.tier === t ? ' selected' : ''}>${t}</option>`).join('')}</select>` +
    `<select id="fVerdict"><option value="">All verdicts</option>${['FARM', 'THIN', 'SKIP'].map((v) => `<option${state.verdict === v ? ' selected' : ''}>${v}</option>`).join('')}</select>` +
    `<select id="fTvl"><option value="0">Any TVL</option>${[[1e6, 'TVL ≥ $1M'], [1e7, 'TVL ≥ $10M'], [1e8, 'TVL ≥ $100M']].map(([v, l]) => `<option value="${v}"${state.minTvl === v ? ' selected' : ''}>${l}</option>`).join('')}</select>` +
    `<select id="fSeven"><option value="">7-day: any</option><option value="up"${state.seven === 'up' ? ' selected' : ''}>Rising only</option><option value="down"${state.seven === 'down' ? ' selected' : ''}>Falling only</option></select>` +
    `<label>Capital <select id="fCap">${[150, 1000, 10000].map((v) => `<option value="${v}"${state.capital === v ? ' selected' : ''}>$${v.toLocaleString('en-US')}</option>`).join('')}</select></label>` +
    `<label>Airdrop share <select id="fShare">${[0.05, 0.1, 0.2].map((v) => `<option value="${v}"${state.share === v ? ' selected' : ''}>${v * 100}%</option>`).join('')}</select></label>` +
    `<label>Sort <select id="fSort">${[['implied', 'Implied value'], ['net', 'Net'], ['hour', '$ per hour'], ['tvl', 'TVL']].map(([v, l]) => `<option value="${v}"${state.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  $('fQ').addEventListener('input', (e) => { state.q = e.target.value.toLowerCase(); renderView(); });
  $('fCat').addEventListener('change', (e) => { state.cat = e.target.value; renderView(); });
  $('fChain').addEventListener('change', (e) => { state.chain = e.target.value; renderView(); });
  $('fTier').addEventListener('change', (e) => { state.tier = e.target.value; renderView(); });
  $('fVerdict').addEventListener('change', (e) => { state.verdict = e.target.value; renderView(); });
  $('fTvl').addEventListener('change', (e) => { state.minTvl = Number(e.target.value); renderView(); });
  $('fSeven').addEventListener('change', (e) => { state.seven = e.target.value; renderView(); });
  $('fCap').addEventListener('change', (e) => { state.capital = Number(e.target.value); renderView(); });
  $('fShare').addEventListener('change', (e) => { state.share = Number(e.target.value); renderView(); });
  $('fSort').addEventListener('change', (e) => { state.sort = e.target.value; renderView(); });
}

// ---------- views ----------

function renderBoard() {
  const rows = filteredRows();
  const maxImp = Math.max(...R.rows.map((r) => r.implied_value_usd));
  const capLabel = `$${state.capital.toLocaleString('en-US')}`;
  let h = `<p class="note">Showing ${rows.length} of ${R.rows.length} protocols · slice and net recomputed at ${capLabel} capital, ${(state.share * 100).toFixed(0)}% airdrop share.</p>`;
  h += `<table><thead><tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">7D</th><th>No token for</th><th>Implied value</th><th class="num">${capLabel} slice</th><th class="num">Net of all costs</th><th>Farm · Fees · Hold</th></tr></thead><tbody>`;
  for (const r of rows) {
    const e = econ(r, state.capital, state.share);
    const w = Math.max(2, (r.implied_value_usd / maxImp) * 100);
    h += `<tr><td>${r.rank}</td><td><div class="pname"><a href="#/protocol/${r.slug}">${esc(r.name)}</a></div><div class="pcat">${esc(r.category)} · ${r.chains.map(esc).join(', ')}</div>${r.on_watchlist ? '<span class="tag wl">Watchlist</span>' : ''}${r.robust ? '<span class="tag">Robust</span>' : ''}</td>` +
      `<td class="num">${compact(r.tvl_usd)}</td>` +
      `<td class="num">${r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%'}</td>` +
      `<td>${days(r.age_days)}</td>` +
      `<td><b>${compact(r.implied_value_usd)}</b><div class="range"><i style="width:${w.toFixed(1)}%"></i></div><div class="pcat">${compact(r.band_low_usd)} – ${compact(r.band_high_usd)}</div></td>` +
      `<td class="num">${fmt$(e.slice)}</td>` +
      `<td class="num"><b>${fmt$(e.net)}</b><div class="pcat">${fmt$(e.perHour)}/h</div></td>` +
      `<td><span class="v ${e.verdict}">${e.verdict}</span> · ${fmt$(r.fees_usd)} · ${r.hold_days}d</td></tr>`;
  }
  h += '</tbody></table>';
  $('view').innerHTML = h;
}

function renderLive() {
  let h = `<p class="note">${R.live.length} protocols already have a token trading. The curve is fitted on the ${R.fit.n} of them with a market cap above zero; this tab shows the whole traded set.</p>`;
  h += `<table><thead><tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Multiple</th><th class="num">Curve says</th><th class="num">Residual</th></tr></thead><tbody>`;
  R.live.forEach((p, i) => {
    const res = p.mcap_usd !== null && p.curve_usd ? p.mcap_usd / p.curve_usd : null;
    h += `<tr><td>${i + 1}</td><td><div class="pname">${esc(p.name)}</div><div class="pcat">${esc(p.category)} · ${p.chains.map(esc).join(', ')}</div></td>` +
      `<td class="num">${compact(p.tvl_usd)}</td><td class="num">${compact(p.mcap_usd)}</td>` +
      `<td class="num">${p.multiple === null ? '—' : p.multiple.toFixed(2) + '×'}</td>` +
      `<td class="num">${compact(p.curve_usd)}</td><td class="num">${res === null ? '—' : res.toFixed(2) + '×'}</td></tr>`;
  });
  h += '</tbody></table>';
  $('view').innerHTML = h;
}

function renderSetAside() {
  const counts = {};
  for (const p of R.set_aside) counts[p.reason] = (counts[p.reason] || 0) + 1;
  let h = `<p class="note">${R.set_aside.length} no-token protocols are set aside, not ranked. A bridge, a staking wrapper or an exchange listing is not a fresh launch — ranking it would double-count value that already trades elsewhere. ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(' · ')}.</p>`;
  h += `<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Why it is set aside</th></tr></thead><tbody>`;
  R.set_aside.forEach((p, i) => {
    h += `<tr><td>${i + 1}</td><td><div class="pname">${esc(p.name)}</div><div class="pcat">${p.chains.map(esc).join(', ')}</div></td><td>${esc(p.category)}</td><td class="num">${compact(p.tvl_usd)}</td><td>${esc(p.reason)}</td></tr>`;
  });
  h += '</tbody></table>';
  $('view').innerHTML = h;
}

function renderDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) { $('view').innerHTML = '<p>Protocol not found on this board.</p>'; return; }
  const e = econ(r, state.capital, state.share);
  const peers = R.live.filter((p) => p.category === r.category && p.mcap_usd !== null).slice(0, 8);
  const sens = r.sensitivity;
  const caps = [1000, 10000, 100000];
  const shares = [0.05, 0.1, 0.2];
  let sensHtml = '<div class="sens">';
  caps.forEach((c, ci) => {
    shares.forEach((s, si) => {
      const v = sens[ci * 3 + si];
      sensHtml += `<div>$${c.toLocaleString('en-US')} × ${(s * 100).toFixed(0)}%: <span class="${v > 0 ? 'pos' : 'neg'}">${fmt$(v)}</span></div>`;
    });
  });
  sensHtml += '</div>';
  $('view').innerHTML = `<div class="detail"><p><a class="back" href="#/">&larr; Back to the board</a></p>` +
    `<h2>${esc(r.name)}</h2><p>${esc(r.category)} · ${r.chains.map(esc).join(', ')} · Rank #${r.rank} of ${R.rows.length}${r.on_watchlist ? ' · <span class="tag wl">Watchlist</span>' : ''}${r.robust ? ' · <span class="tag">Robust</span>' : ''}</p>` +
    `<div class="dcards">` +
    `<div class="dcard"><div class="n">${compact(r.implied_value_usd)}</div><div class="l">Implied value</div><div class="note">Band ${compact(r.band_low_usd)} – ${compact(r.band_high_usd)}</div></div>` +
    `<div class="dcard"><div class="n">${fmt$(e.slice)}</div><div class="l">$${state.capital.toLocaleString('en-US')} slice</div><div class="note">${(state.share * 100).toFixed(0)}% airdrop share</div></div>` +
    `<div class="dcard"><div class="n">${fmt$(e.net)}</div><div class="l">Net of all costs</div><div class="note">Fees ${fmt$(r.fees_usd)} · T-bill ${fmt$(e.tbill)}</div></div>` +
    `<div class="dcard"><div class="n">${fmt$(e.perHour)}/h</div><div class="l">Per hour of work</div><div class="note">${r.work_minutes} min over ${r.hold_days} days</div></div>` +
    `<div class="dcard"><div class="n">${pct(r.odds, 0)}</div><div class="l">Launch odds</div><div class="note">From peers in its category and age band</div></div></div>` +
    `<div class="dgrid"><div class="dbox"><h3>How ${fmt$(r.implied_value_usd)} is built</h3>` +
    `<p>Curve: <b>${compact(r.curve_usd)}</b> from ln(mcap) = ${R.fit.a.toFixed(2)} + ${R.fit.b.toFixed(3)} · ln($${Math.round(r.tvl_usd).toLocaleString('en-US')} TVL).</p>` +
    `<p>Family offset (${esc(r.category)}): <b>×${r.family_mult.toFixed(2)}</b> · Growth (7d ${r.change_7d === null ? 'not reported' : r.change_7d.toFixed(1) + '%'}): <b>×${r.growth_mult.toFixed(2)}</b> · Seasoning (${days(r.age_days)} on record): <b>×${r.maturity_mult.toFixed(2)}</b>${r.sibling_mult < 1 ? ` · Sibling of a watchlist name: <b>×${r.sibling_mult}</b>` : ''}.</p>` +
    `<p>Multiply them and you get ${compact(r.implied_value_usd)}. The band is the middle half of the leave-one-out errors: ${compact(r.band_low_usd)} – ${compact(r.band_high_usd)}.</p>` +
    `<h3>Peers that already trade</h3>` +
    (peers.length ? `<table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Multiple</th></tr></thead><tbody>${peers.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${compact(p.tvl_usd)}</td><td class="num">${compact(p.mcap_usd)}</td><td class="num">${p.multiple === null ? '—' : p.multiple.toFixed(2) + '×'}</td></tr>`).join('')}</tbody></table>` : '<p class="note">No traded peer in this category.</p>') +
    `</div><div class="dbox"><h3>Farm plan — ${esc(r.best_chain)}, ${r.hold_days}-day hold</h3>` +
    `<table><thead><tr><th>Step</th><th class="num">Cost</th><th class="num">Time</th></tr></thead><tbody>` +
    r.farm_steps.map((s, i) => `<tr><td>${i + 1}. ${esc(s)}</td><td class="num">${fmt$(r.step_costs[i])}</td><td class="num">${r.step_minutes[i]} min</td></tr>`).join('') +
    `</tbody></table><p>Gas: ${fmt$(r.gas_usd)} across ${r.n_tx} transactions on ${esc(r.best_chain)} at $${r.gas_usd_per_tx.toFixed(2)} per tx, plus a $${r.bridge_usd.toFixed(2)} bridge. Total fees <b>${fmt$(r.fees_usd)}</b>. Work <b>${r.work_minutes} minutes</b> (${r.work_hours}h).</p>` +
    `<p>At $${state.capital.toLocaleString('en-US')} capital and ${(state.share * 100).toFixed(0)}% share: slice ${fmt$(e.slice)} − fees ${fmt$(r.fees_usd)} − T-bill ${fmt$(e.tbill)} = <b>${fmt$(e.net)}</b> (${fmt$(e.perHour)}/h). Verdict: <span class="v ${e.verdict}">${e.verdict}</span>${e.robust ? ' · robust at the band low' : ''}.</p>` +
    `<p class="note">Change Capital and Airdrop share on the board and this page recomputes — the slice, net and verdict above are live at your settings, not fixed text.</p>` +
    `</div></div>` +
    `<div class="dbox"><h3>Sensitivity — net of all costs</h3>${sensHtml}<p class="note">Rows: capital. Columns: airdrop share. The breakeven implied value at $1,000 / 10% is ${compact(r.breakeven_usd)} — below that, the farm loses money even if the token launches.</p></div>` +
    `</div>`;
}

function renderMethod() {
  const bt = R.backtest;
  const ig = R.integrity;
  const gasRows = Object.entries(R.gas_table).sort((a, b) => a[1] - b[1]).map(([c, g]) => `<tr><td>${esc(c)}</td><td class="num">$${g.toFixed(2)}</td></tr>`).join('');
  const holdRows = [
    ['Dexs, Yield, Basis Trading, Prediction Market', '30 days'],
    ['Lending, CDP, RWA, Indexes, Yield Aggregator, Risk Curators', '60 days'],
    ['Everything else', '90 days'],
  ].map(([c, h]) => `<tr><td>${c}</td><td>${h}</td></tr>`).join('');
  $('view').innerHTML = `<div class="method"><h2>Method and backtest</h2>` +
    `<h3>1. The universe</h3><p>The snapshot holds ${ig.n_protocols} protocols above a $${R.meta.floor_usd.toLocaleString('en-US')} TVL floor, dated ${R.meta.snapshot_date}. ${R.live.length} already have a token trading; ${R.rows.length} record no token and pass the exclusion filters, so they are ranked here; ${ig.n_set_aside} no-token protocols are set aside — bridges, staking wrappers, exchange products and version listings — and are listed with their reasons on the Set aside tab instead of being ranked.</p>` +
    `<h3>2. The curve</h3><p>We fit ln(mcap) = a + b · ln(TVL) on the ${R.fit.n} live tokens with a market cap above zero, winsorised at the 1st and 99th percentiles. The fit is <b>a = ${R.fit.a.toFixed(4)}, b = ${R.fit.b.toFixed(4)}, R² = ${R.fit.r2.toFixed(3)}</b>. The median live token trades at <b>${bt.flat_multiple.toFixed(2)}× TVL</b>; the curve says a token's value grows with the square root of TVL, not in proportion to it.</p><div id="offsets"></div>` +
    `<p>Family offsets are the mean log-residual per category, shrunk by n/(n+50) and clipped to ±0.693 (a factor of 2 either way); categories with fewer than 3 live tokens get no offset. Green pays above the curve, amber below it.</p>` +
    `<h3>3. Growth, seasoning and siblings</h3><p>Growth: implied × (1 + clamp(7-day change, −60%, +120%) / 100 × 0.5). Seasoning: × (0.6 + min(age, 1095 days) / 1095 × 0.4); a protocol with no listing date on record gets 0.8, the middle of the range. A sibling — a protocol sharing its name's first word with a watchlist name — is halved, because it is likely the same team's second listing, not a separate launch. In this snapshot the sibling rule binds on ${R.rows.filter((r) => r.sibling_mult < 1).length} row(s). Factor check on the leave-one-out residuals: correlation with growth <b>${bt.corr_growth.toFixed(2)}</b>, with seasoning <b>${bt.corr_maturity.toFixed(2)}</b>. Neither factor leaks the answer; both are small, and the backtest below is what justifies keeping them.</p>` +
    `<h3>4. The tests</h3>` +
    `<table><thead><tr><th>Test</th><th class="num">Median miss</th><th class="num">Within 3×</th><th class="num">Within 10×</th><th class="num">n</th></tr></thead><tbody>` +
    `<tr><td>Full model (curve + family + growth + seasoning)</td><td class="num">×${bt.loo.median_miss_x.toFixed(2)}</td><td class="num">${pct(bt.loo.within_3x, 0)}</td><td class="num">${pct(bt.loo.within_10x, 0)}</td><td class="num">${bt.loo.n}</td></tr>` +
    `<tr><td>Curve alone</td><td class="num">×${bt.loo_curve_only.median_miss_x.toFixed(2)}</td><td class="num">${pct(bt.loo_curve_only.within_3x, 0)}</td><td class="num">${pct(bt.loo_curve_only.within_10x, 0)}</td><td class="num">${bt.loo_curve_only.n}</td></tr>` +
    `<tr><td>Flat multiple (${bt.flat_multiple.toFixed(2)}× TVL)</td><td class="num">×${bt.loo_flat.median_miss_x.toFixed(2)}</td><td class="num">${pct(bt.loo_flat.within_3x, 0)}</td><td class="num">${pct(bt.loo_flat.within_10x, 0)}</td><td class="num">${bt.loo_flat.n}</td></tr></tbody></table>` +
    `<p>Time split — fit on the ${bt.time_split.n_fit} tokens listed before 2024-01-01, tested on the ${bt.time_split.n_test} listed after: median miss <b>×${bt.time_split.median_miss_x.toFixed(2)}</b> against <b>×${bt.time_split.flat_median_miss_x.toFixed(2)}</b> for the flat multiple. The band on every row is the middle half of the leave-one-out log-residuals: ×${bt.band_low_mult.toFixed(2)} to ×${bt.band_high_mult.toFixed(2)}.</p><div id="oos"></div>` +
    `<h3>5. Farm plans</h3><p>Each plan is 8 kinds of action — setup, deposit, a second qualifying action, one weekly action per hold week, claim, and a two-tranche exit. Cost is gas per transaction on the protocol's cheapest chain plus a $5.00 bridge when the reader's USDC sits on another chain. Gas per transaction, November 2026:</p>` +
    `<table><thead><tr><th>Chain</th><th class="num">USD / tx</th></tr></thead><tbody>${gasRows}</tbody></table>` +
    `<p>Chains not listed cost $0.20 per transaction. Hold days by play family:</p><table><thead><tr><th>Categories</th><th>Hold</th></tr></thead><tbody>${holdRows}</tbody></table>` +
    `<p>Slice = capital / (TVL + capital) × airdrop share × implied value, at $1,000 and 10% by default. T-bill = capital × 4% × hold / 365 — the yield the capital gives up while it waits. Net = slice − fees − T-bill. FARM pays net positive; THIN beats fees but not the T-bill; SKIP does not beat fees. ROBUST pays even at the low end of the implied-value band. Breakeven is the implied value at which the net is exactly zero.</p>` +
    `<h3>6. Launch odds</h3><p>For each protocol, the share of protocols in the same category and age band (under 1 year, 1–2 years, over 2 years) that already have a token. Cells with fewer than 5 protocols fall back to the category rate, then the overall rate. The median across the board is ${pct(ig.median_odds, 0)}. Odds are a base rate from the peers' record, not a prediction about any one team.</p>` +
    `<h3>7. Limits</h3><ul><li>The curve explains ${pct(R.fit.r2, 0)} of the variance in log market cap. More than half is something else — team, tokenomics, timing — and none of it is in this snapshot.</li><li>7-day change is missing on ${(100 - ig.pct_7d_reported).toFixed(1)}% of ranked rows; those rows price at growth ×1.00.</li><li>Gas moves. A chain that costs $0.01 today can cost $0.50 in a congested week; the $5 bridge is a flat assumption.</li><li>An airdrop share of 10% is a convention, not a promise. Use the controls to see 5% and 20%.</li><li>A launch may never happen. The odds say how often peers launched, not that this one will.</li></ul></div>`;
  drawOos($('oos'));
  drawOffsets($('offsets'));
}

// ---------- routing ----------

function renderView() {
  renderChrome();
  if (state.tab === 'board') { renderFilters(); renderBoard(); }
  else { $('filters').innerHTML = ''; }
  if (state.tab === 'live') renderLive();
  if (state.tab === 'setaside') renderSetAside();
  if (state.tab === 'method') renderMethod();
}

function route() {
  const h = location.hash || '#/';
  if (h.startsWith('#/protocol/')) {
    const slug = decodeURIComponent(h.slice(11));
    state.tab = 'board';
    renderChrome();
    $('filters').innerHTML = '';
    renderDetail(slug);
    window.scrollTo(0, 0);
    return;
  }
  if (h === '#/method') { state.tab = 'method'; }
  else if (h === '#/live') { state.tab = 'live'; }
  else if (h === '#/setaside') { state.tab = 'setaside'; }
  else { state.tab = 'board'; }
  renderView();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();

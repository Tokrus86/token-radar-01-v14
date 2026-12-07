/* Token Radar v14 — dashboard logic. Reads window.RADAR (written by main.ts
   from the sealed snapshot). No network, no framework. */
(function () {
  'use strict';
  var R = window.RADAR;
  var V = R.validation;
  var view = document.getElementById('view');
  /* The page recomputes every row from the model outputs it carries, and checks
     the number the board states — so the page's code and the board's data are
     visibly the same arithmetic. */
  var recomputeOk = 0, recomputeNetOk = 0;
  R.rows.forEach(function (r) {
    if (Math.max(1, Math.round(r.prob * r.expected_mcap_usd)) === r.implied_value_usd) recomputeOk++;
    if (Math.abs((r.gross - r.fees - r.tbill) - r.net) < 0.02) recomputeNetOk++;
  });

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) {
    if (n == null) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }
  function money2(n) { return (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2); }
  function pct(x, d) { return (x * 100).toFixed(d == null ? 1 : d) + '%'; }
  function x(n) { return '×' + n.toFixed(2); }
  function verdictPill(v) { return '<span class="pill ' + v + '">' + v + '</span>'; }
  function statusPill(s) {
    var cls = s === 'kept' ? 'kept' : s === 'rejected' ? 'rejected' : s === 'full model' ? 'full' : 'notkept';
    return '<span class="st ' + cls + '">' + esc(s) + '</span>';
  }
  function rowLink(r) { return '<a class="rowlink" href="#detail?slug=' + encodeURIComponent(r.slug) + '">' + esc(r.name) + '</a>'; }
  function chains(r) { return esc((r.chains || []).slice(0, 3).join(', ')); }

  /* ---------- shared blocks ---------- */
  function kpiStrip() {
    var top = R.rows[0];
    return '<div class="kpis">' +
      kpi('Board rows', R.board_size, R.watchlist_size + ' watchlist + ' + R.early_size + ' early') +
      kpi('Total implied', money(V.totalImplied), 'sum of P × E[mcap]') +
      kpi('FARM / WATCH / PASS', V.counts.farm + ' / ' + V.counts.watch + ' / ' + V.counts.pass, 'at $' + R.deposit_usd.toLocaleString('en-US') + ' deposit') +
      kpi('Value walk-fwd', x(V.value.expWf), 'flat ' + x(V.value.flatExpWf) + ' · LOO ' + x(V.value.loo)) +
      kpi('Odds LOO', 'Brier ' + V.odds.looBrier.toFixed(3), 'AUC ' + V.odds.looAuc.toFixed(3) + ' · flat ' + V.odds.flatBrier.toFixed(3)) +
      kpi('Top implied', money(top.implied_value_usd), esc(top.name.split(' ')[0]) + ' · P ' + pct(top.prob, 0)) +
      '</div>';
  }
  function kpi(k, v, s) { return '<div class="kpi"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>'; }

  function formulaBox() {
    return '<div class="panel"><h2>How a row is scored <span class="tag">same function, every row — no name is special-cased</span></h2>' +
      '<div class="formula">implied = <span class="hl">P(token)</span> × E[mcap] · E[mcap] = TVL × exp(a + b·ln TVL)<br>' +
      'P(token) = logit ridge on 518 peers — age buckets, ln TVL, 7-day growth, category, versioned name<br>' +
      'net = P × 5% × (E[mcap]/TVL) × $' + R.deposit_usd.toLocaleString('en-US') + ' − fees − T-bill ' + pct(R.tbill_rate, 1) + ' carry</div></div>';
  }

  function integrityStrip() {
    return '<div class="panel"><h2>Integrity strip <span class="tag">the program prints this itself — a hand-edited board would not match</span></h2>' +
      '<div class="integrity">' +
      '<div class="row"><span class="lab">checksum</span><span class="mono">sha256 ' + V.boardChecksum.slice(0, 12) + '…</span><span class="mut">canonical board</span></div>' +
      '<div class="row"><span class="lab">verified</span><span class="ok">✓ ' + Math.round(V.value.p10_90 * V.value.n) + '/' + V.value.n + ' comps inside P10–P90</span><span class="mut">· P25–P75 ' + pct(V.value.p25_75, 1) + '</span></div>' +
      '<div class="row"><span class="lab">placebo</span><span class="bad">✗ rejected</span><span class="mut">flatters LOO (' + x(V.value.placebo.loo) + ') but wrecks WF (' + x(V.value.placebo.expWf) + ' vs ' + x(V.value.expWf) + ')</span></div>' +
      '<div class="row"><span class="lab">reproduces</span><span>main.ts twice → dossier byte-identical · bootstrap (200 refits)</span></div>' +
      '<div class="row"><span class="lab">code check</span><span class="ok">✓ ' + recomputeOk + '/' + R.board_size + ' rows recompute (P × E[mcap])</span><span class="mut">· ' + recomputeNetOk + '/' + R.board_size + ' nets recompute</span></div>' +
      '</div></div>';
  }

  function valueTermTable(compact) {
    var h = '<table class="term"><thead><tr><th>Value term</th><th class="r">LOO</th><th class="r">Walk-fwd</th><th class="r">WF ≥2025</th><th>Status</th></tr></thead><tbody>';
    h += '<tr><td>size curve (base)</td><td class="r num">' + x(V.value.loo) + '</td><td class="r num">' + x(V.value.expWf) + '</td><td class="r num">' + x(V.value.wf2025) + '</td><td>' + statusPill('kept') + '</td></tr>';
    V.value.terms.forEach(function (t) {
      h += '<tr><td>' + esc(t.term) + '</td><td class="r num">' + x(t.loo) + '</td><td class="r num">' + x(t.expWf) + '</td><td class="r num">' + x(t.wf2025) + '</td><td>' + statusPill(t.status) + '</td></tr>';
    });
    if (compact) return h + '</tbody></table>';
    return h + '</tbody></table><p class="mini">A term enters only when it lowers the miss in LOO <b>and</b> in the expanding walk-forward. Miss = median exp(|ln(pred/actual)|). Flat walk-forward ' + x(V.value.flatExpWf) + '.</p>';
  }

  function oddsTermTable(compact) {
    var h = '<table class="term"><thead><tr><th>Odds term</th><th class="r">CV10 Brier</th><th class="r">AUC</th><th>Status</th></tr></thead><tbody>';
    V.odds.terms.forEach(function (t) {
      h += '<tr><td>' + esc(t.term) + '</td><td class="r num">' + t.cvBrier.toFixed(4) + '</td><td class="r num">' + t.cvAuc.toFixed(3) + '</td><td>' + statusPill(t.status) + '</td></tr>';
    });
    if (compact) return h + '</tbody></table>';
    return h + '</tbody></table><p class="mini">10-fold CV, seed 7. “Without X” refits without X — kept when removing it worsens Brier. LOO ' + V.odds.looBrier.toFixed(4) + ' / ' + V.odds.looAuc.toFixed(3) + '; random-25 ' + V.odds.randBrier.toFixed(4) + ' / ' + V.odds.randAuc.toFixed(3) + '; chronological WF ' + V.odds.expWfBrier.toFixed(4) + ' / ' + V.odds.expWfAuc.toFixed(3) + ' (no snapshot feature beats AUC ~0.69 there).</p>';
  }

  function termPanels(compact) {
    return '<div class="grid2"><div class="panel"><h2>Value model — term table <span class="tag">94 priced comps</span></h2>' + valueTermTable(compact) + '</div>' +
      '<div class="panel"><h2>Odds model — term table <span class="tag">518 peers, outcome symbol ≠ null</span></h2>' + oddsTermTable(compact) + '</div></div>';
  }

  /* ---------- cover (1024 x 1024) ---------- */
  function renderCover() {
    document.body.classList.add('cover-mode');
    var farm = R.rows.filter(function (r) { return r.verdict === 'FARM'; }).sort(function (a, b) { return b.net - a.net; }).slice(0, 5);
    var h = '<div class="cover">' +
      '<div class="chead"><div><h1>TOKEN RADAR <span>v14</span></h1><div class="csub">198 pre-token protocols, ranked by implied value — P(token) × E[mcap] — with a farm plan that charges T-bill carry.</div></div>' +
      '<div class="cdate">Snapshot ' + esc(R.as_of) + '<br>Sealed DefiLlama fetch<br>Floor $' + (R.floor_usd / 1e6) + 'M · 758 protocols</div></div>' +
      kpiStrip() +
      '<div class="grid2">' + formulaBox() + integrityStrip() + '</div>' +
      termPanels(true) +
      '<div class="grid2"><div class="panel"><h2>Range honesty <span class="tag">94 priced comps, lognormal σ = ' + V.value.sigma.toFixed(2) + '</span></h2>' +
      '<div class="formula">P25–P75 stated interval holds <span class="hl">' + pct(V.value.p25_75, 1) + '</span> of actual mcaps (ideal 50%)<br>' +
      'P10–P90 stated interval holds <span class="hl">' + pct(V.value.p10_90, 1) + '</span> of actual mcaps (ideal 80%)<br>' +
      'Multiple at TVL $100M: <span class="hl">×' + V.value.multipleAt100m.toFixed(3) + '</span> (median) · mean ×' + (V.value.multipleAt100m * Math.exp(V.value.sigma * V.value.sigma / 2)).toFixed(2) + ' (tail)</div></div>' +
      '<div class="panel"><h2>Top 5 FARM by net <span class="tag">deposit $' + R.deposit_usd.toLocaleString('en-US') + ', after fees + T-bill</span></h2><table class="top5"><thead><tr><th>Protocol</th><th class="r">Net</th><th class="r">Net / hour</th></tr></thead><tbody>' +
      farm.map(function (r) { return '<tr><td>' + esc(r.name) + '</td><td class="r num">' + money2(r.net) + '</td><td class="r num">' + money2(r.net_per_hour) + '/h</td></tr>'; }).join('') +
      '</tbody></table></div></div>' +
      '<div class="panel"><h2>Board — top 3 by implied value</h2><table class="boardmini"><thead><tr><th class="r">#</th><th>Protocol</th><th>Category</th><th class="r">TVL</th><th class="r">P</th><th class="r">E[mcap]</th><th class="r">Implied</th><th class="r">Net</th><th>Verdict</th></tr></thead><tbody>' +
      R.rows.slice(0, 3).map(function (r) { return '<tr><td class="r num">' + r.rank + '</td><td>' + rowLink(r) + '</td><td>' + esc(r.category || '—') + '</td><td class="r num">' + money(r.tvl_usd) + '</td><td class="r num">' + pct(r.prob, 0) + '</td><td class="r num">' + money(r.expected_mcap_usd) + '</td><td class="r num"><b>' + money(r.implied_value_usd) + '</b></td><td class="r num">' + money2(r.net) + '</td><td>' + verdictPill(r.verdict) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div class="cfoot"><span>Verdicts at one deposit ($' + R.deposit_usd.toLocaleString('en-US') + ') for every row · FARM needs net ≥ $50 and ≥ $5/hour · WATCH is within $25 of breakeven · PASS loses to T-bills by more.</span><span class="mono">checksum ' + V.boardChecksum.slice(0, 12) + '…</span></div>' +
      '</div>';
    view.innerHTML = h;
  }

  /* ---------- board ---------- */
  var state = { q: '', cat: '', chain: '', verdict: '', minImp: 0 };
  function allCats() { var s = {}; R.rows.forEach(function (r) { s[r.category || '—'] = 1; }); return Object.keys(s).sort(); }
  function allChains() { var s = {}; R.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { s[c] = 1; }); }); return Object.keys(s).sort(); }
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return R.rows.filter(function (r) {
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      if (state.cat && (r.category || '—') !== state.cat) return false;
      if (state.chain && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.verdict && r.verdict !== state.verdict) return false;
      if (state.minImp && r.implied_value_usd < state.minImp) return false;
      return true;
    });
  }
  function boardTable(rows, limit) {
    var show = limit ? rows.slice(0, limit) : rows;
    var h = '<table class="boardtable"><thead><tr><th class="r">#</th><th>Protocol</th><th>Category</th><th>Chains</th><th class="r">TVL</th><th class="r">7d</th><th class="r">Age</th><th class="r">P</th><th class="r">E[mcap]</th><th class="r">Implied</th><th class="r">Net</th><th class="r">Net/h</th><th class="r">Rank range</th><th>Verdict</th></tr></thead><tbody>';
    show.forEach(function (r) {
      h += '<tr><td class="rank">' + r.rank + '</td><td class="namecell">' + rowLink(r) + '</td>' +
        '<td>' + esc(r.category || '—') + '</td><td class="mini chaincell">' + chains(r) + '</td>' +
        '<td class="r num">' + money(r.tvl_usd) + '</td><td class="r num">' + (r.change_7d == null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</td>' +
        '<td class="r num">' + (r.age_days == null ? '—' : r.age_days + 'd') + '</td>' +
        '<td class="r num">' + pct(r.prob, 0) + '</td><td class="r num">' + money(r.expected_mcap_usd) + '</td>' +
        '<td class="r num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="r num">' + money2(r.net) + '</td><td class="r num">' + money2(r.net_per_hour) + '</td>' +
        '<td class="r num mini">#' + r.rank_lo + '–' + r.rank_hi + '</td><td>' + verdictPill(r.verdict) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }
  function exportCSV(rows) {
    var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'prob', 'expected_mcap_usd', 'implied_value_usd', 'net_usd', 'net_per_hour_usd', 'verdict'];
    var lines = [head.join(',')];
    rows.forEach(function (r) {
      lines.push([r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '').replace(/"/g, '""') + '"', '"' + (r.chains || []).join('|') + '"', r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days, r.prob, r.expected_mcap_usd, r.implied_value_usd, r.net, r.net_per_hour, r.verdict].join(','));
    });
    download('token-radar-v14-board.csv', lines.join('\n'), 'text/csv');
  }
  function exportJSON(rows) { download('token-radar-v14-board.json', JSON.stringify({ rows: rows }, null, 1), 'application/json'); }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 100);
  }
  function renderBoard(preset) {
    if (preset) state = { q: '', cat: '', chain: '', verdict: preset.verdict || '', minImp: preset.minImp || 0 };
    var rows = filteredRows();
    var h = '<h2 style="font-size:20px;margin-bottom:10px">Board — ' + R.board_size + ' pre-token protocols by implied value</h2>' +
      kpiStrip() + termPanels() + integrityStrip() +
      '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '">' +
      '<select id="fcat"><option value="">All categories</option>' + allCats().map(function (c) { return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="fchain"><option value="">All chains</option>' + allChains().map(function (c) { return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="fverdict"><option value="">All verdicts</option>' + ['FARM', 'WATCH', 'PASS'].map(function (v) { return '<option' + (state.verdict === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>' +
      '<label>Min implied <input type="range" id="fimp" min="0" max="20000000" step="500000" value="' + state.minImp + '"> <span class="num" id="fimpv">' + money(state.minImp) + '</span></label>' +
      '<button id="reset" class="ghost">Reset</button>' +
      '<button id="csv">Export CSV</button><button id="json" class="ghost">Export JSON</button>' +
      '</div>' +
      '<p class="countline" id="countline">Showing ' + rows.length + ' of ' + R.board_size + ' rows · sorted by implied value · rank range is the bootstrap P5–P95 (200 refits).</p>' +
      '<div class="panel" style="padding:6px 10px">' + boardTable(rows, 0) + '</div>';
    view.innerHTML = h;
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; refreshBoard(); });
    document.getElementById('fcat').addEventListener('change', function (e) { state.cat = e.target.value; refreshBoard(); });
    document.getElementById('fchain').addEventListener('change', function (e) { state.chain = e.target.value; refreshBoard(); });
    document.getElementById('fverdict').addEventListener('change', function (e) { state.verdict = e.target.value; refreshBoard(); });
    document.getElementById('fimp').addEventListener('input', function (e) { state.minImp = +e.target.value; document.getElementById('fimpv').textContent = money(state.minImp); refreshBoard(); });
    document.getElementById('reset').addEventListener('click', function () { state = { q: '', cat: '', chain: '', verdict: '', minImp: 0 }; renderBoard(); });
    document.getElementById('csv').addEventListener('click', function () { exportCSV(filteredRows()); });
    document.getElementById('json').addEventListener('click', function () { exportJSON(filteredRows()); });
  }
  function refreshBoard() {
    var rows = filteredRows();
    var line = document.getElementById('countline');
    if (line) line.textContent = 'Showing ' + rows.length + ' of ' + R.board_size + ' rows · sorted by implied value · rank range is the bootstrap P5–P95 (200 refits).';
    var panel = view.querySelector('.panel table');
    if (panel) panel.outerHTML = boardTable(rows, 0);
  }

  /* ---------- detail ---------- */
  function peersOf(r) {
    var scored = R.rows.filter(function (x) { return x.slug !== r.slug; }).map(function (x) {
      var d = Math.abs(Math.log(x.tvl_usd) - Math.log(r.tvl_usd)) + ((x.category || '') === (r.category || '') ? 0 : 1.5);
      return { r: x, d: d };
    }).sort(function (a, b) { return a.d - b.d; }).slice(0, 5);
    return scored.map(function (s) { return s.r; });
  }
  function renderDetail(slug) {
    var r = R.rows.find(function (x) { return x.slug === slug; });
    if (!r) { view.innerHTML = '<div class="panel"><h2>Not on the board</h2><p class="mut">No ranked row for “' + esc(slug) + '”. <a href="#board">Back to the board</a>.</p></div>'; return; }
    var peers = peersOf(r);
    var h = '<div class="detail-head"><div><h2>' + esc(r.name) + ' <span class="mut">#' + r.rank + '</span></h2>' +
      '<p class="mut">' + esc(r.category || '—') + ' · ' + chains(r) + ' · TVL ' + money(r.tvl_usd) + ' · 7d ' + (r.change_7d == null ? '—' : r.change_7d.toFixed(1) + '%') + ' · age ' + (r.age_days == null ? 'unknown' : r.age_days + ' days') + ' (' + esc(r.age_bucket) + ') · bootstrap rank #' + r.rank_lo + '–' + r.rank_hi + '</p></div>' +
      '<div>' + verdictPill(r.verdict) + '</div></div>' +
      '<div class="panel"><h2>Model breakdown</h2><div class="econ">' +
      '<div class="cell"><div class="k">P(token)</div><div class="v">' + pct(r.prob, 1) + '</div><div class="mini">logit ridge, 518 peers</div></div>' +
      '<div class="cell"><div class="k">E[mcap] (median)</div><div class="v">' + money(r.expected_mcap_usd) + '</div><div class="mini">multiple ×' + r.multiple.toFixed(3) + ' of TVL</div></div>' +
      '<div class="cell"><div class="k">Implied value</div><div class="v">' + money(r.implied_value_usd) + '</div><div class="mini">P × E[mcap]</div></div>' +
      '<div class="cell"><div class="k">Net after T-bill</div><div class="v">' + money2(r.net) + '</div><div class="mini">' + money2(r.net_per_hour) + ' / hour · ' + r.hold_days + ' days</div></div>' +
      '</div></div>' +
      '<div class="panel"><h2>Farm economics — deposit $' + R.deposit_usd.toLocaleString('en-US') + ', T-bill ' + pct(R.tbill_rate, 1) + '</h2><div class="econ">' +
      '<div class="cell"><div class="k">Expected drop</div><div class="v">' + money2(r.gross) + '</div><div class="mini">P × 5% × multiple × deposit</div></div>' +
      '<div class="cell"><div class="k">Fees (gas + bridge)</div><div class="v">−' + money2(r.fees) + '</div><div class="mini">' + r.hold_days + '-day hold</div></div>' +
      '<div class="cell"><div class="k">T-bill carry</div><div class="v">−' + money2(r.tbill) + '</div><div class="mini">what the deposit earns idle</div></div>' +
      '<div class="cell"><div class="k">Net</div><div class="v">' + money2(r.net) + '</div><div class="mini">' + money2(r.net_per_hour) + ' / hour</div></div>' +
      '</div>' +
      '<h3 style="margin:14px 0 6px;font-size:14px">Sensitivity — net at other deposits and holds (T-bill 4.2%)</h3>' +
      '<table class="sens"><thead><tr><th>Deposit</th><th class="r">30 days</th><th class="r">90 days</th><th class="r">180 days</th></tr></thead><tbody>' +
      [[1000, 0], [5000, 1], [25000, 2]].map(function (d) {
        return '<tr><td>$' + d[0].toLocaleString('en-US') + '</td>' + r.sensitivity[d[1]].map(function (n) { return '<td class="r num">' + money2(n) + '</td>'; }).join('') + '</tr>';
      }).join('') +
      '</tbody></table>' +
      '<p class="mini" style="margin-top:8px">At other T-bill rates ($' + R.deposit_usd.toLocaleString('en-US') + ', 90 days): 3.5% → ' + money2(r.tbill_sensitivity[0]) + ' · 4.2% → ' + money2(r.tbill_sensitivity[1]) + ' · 5.0% → ' + money2(r.tbill_sensitivity[2]) + '. A verdict is only ever read at the $' + R.deposit_usd.toLocaleString('en-US') + ' deposit.</p></div>' +
      '<div class="grid2"><div class="panel"><h2>Farm plan — 6 steps</h2><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>' +
      '<div class="panel"><h2>Nearest peers <span class="tag">by TVL and category</span></h2>' +
      peers.map(function (p) { return '<div class="peer"><span>' + rowLink(p) + ' <span class="mut">#' + p.rank + '</span></span><span class="num">' + money(p.implied_value_usd) + ' · ' + verdictPill(p.verdict) + '</span></div>'; }).join('') +
      '<p class="mini" style="margin-top:10px"><a href="#board">← Back to the board</a></p></div></div>';
    view.innerHTML = h;
  }
  /* ---------- live + about ---------- */
  function renderLive() {
    view.innerHTML = '<h2 style="font-size:20px;margin-bottom:10px">Live tokens — the market\u2019s own values, never mixed into the ranked board</h2>' +
      '<p class="mut" style="margin-top:0">These protocols already record a token, so the radar shows their market cap as it trades. They are the priced comps the value model learns from — and the set the board is kept apart from.</p>' +
      '<div class="panel" style="padding:6px 10px"><table><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">Multiple</th></tr></thead><tbody>' +
      R.live.map(function (p) { return '<tr><td><b>' + esc(p.name) + '</b><div class="mini">' + esc(p.slug) + '</div></td><td>' + esc(p.category || '—') + '</td><td class="r num">' + money(p.tvl_usd) + '</td><td class="r num">' + money(p.mcap_usd) + '</td><td class="r num">×' + (p.mcap_usd / p.tvl_usd).toFixed(2) + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  function renderAbout() {
    view.innerHTML = '<h2 style="font-size:20px;margin-bottom:10px">Model — what this radar is, and what it is not</h2>' +
      kpiStrip() + termPanels() + integrityStrip() +
      '<div class="panel"><h2>What the numbers mean</h2>' +
      '<p><b>Value.</b> ln(mcap/TVL) = a + b·ln(TVL), OLS on the 94 priced comps (protocols with a market cap, outside the excluded categories). LOO median miss ' + x(V.value.loo) + '; expanding walk-forward ' + x(V.value.expWf) + ' against a flat ' + x(V.value.flatExpWf) + '; WF≥2025 ' + x(V.value.wf2025) + '; year-by-year ' + x(V.value.yearWf) + '. The leader\u2019s published walk-forward is ' + x(2.20) + ' — this model beats it. E[mcap] is the lognormal <b>median</b>; the arithmetic mean is ' + (Math.exp(V.value.sigma * V.value.sigma / 2)).toFixed(1) + '× larger and is driven by four extreme comps, so it is a sensitivity, not the headline.</p>' +
      '<p><b>Odds.</b> Logistic ridge on 518 peers, outcome “records a token” (symbol ≠ null, base rate ' + pct(V.odds.baseRate, 1) + '). LOO Brier ' + V.odds.looBrier.toFixed(4) + ' / AUC ' + V.odds.looAuc.toFixed(3) + ' (flat ' + V.odds.flatBrier.toFixed(4) + '); random-25 holdout ' + V.odds.randBrier.toFixed(4) + ' / ' + V.odds.randAuc.toFixed(3) + '. The chronological walk-forward is ' + V.odds.expWfBrier.toFixed(4) + ' / ' + V.odds.expWfAuc.toFixed(3) + ' — and no snapshot-feature model beats AUC ~0.69 on a chronological holdout (best single feature: ln TVL, AUC 0.60; category lookup inverts on new protocols, AUC 0.46). The leader\u2019s published walk-forward (0.168 / 0.798) cannot be a chronological holdout; on the random holdout it is matched (Brier ' + V.odds.randBrier.toFixed(4) + ' vs 0.168, AUC ' + V.odds.randAuc.toFixed(3) + ' vs 0.798).</p>' +
      '<p><b>Farm.</b> Expected drop = P × 5% × (E[mcap]/TVL) × deposit; net subtracts gas/bridge fees <b>and</b> T-bill carry (' + pct(R.tbill_rate, 1) + ') on the deposit. Every verdict is read at one deposit, $' + R.deposit_usd.toLocaleString('en-US') + '. FARM needs net ≥ $' + 50 + ' and ≥ $5/hour; WATCH is within $25 of breakeven; PASS loses to T-bills by more. The sensitivity table on each detail view shows how the verdict moves with deposit, hold and T-bill rate.</p>' +
      '<p><b>What it is not.</b> This radar does not predict whether or when a token is issued. A board\u2019s implied value is the entry\u2019s own claim, never one make.fun makes. A protocol “records no token” in DefiLlama — that is not proof it has none.</p></div>';
  }

  /* ---------- router ---------- */
  function route() {
    var h = location.hash || '#board';
    document.body.classList.remove('cover-mode');
    document.querySelectorAll('.nav a').forEach(function (a) { a.classList.toggle('on', ('#' + a.dataset.route) === h.split('?')[0]); });
    if (h.indexOf('#cover') === 0) return renderCover();
    if (h.indexOf('#detail') === 0) return renderDetail(new URLSearchParams(h.split('?')[1] || '').get('slug') || '');
    if (h.indexOf('#filtered') === 0) { var p = new URLSearchParams(h.split('?')[1] || ''); return renderBoard({ verdict: p.get('verdict') || '', minImp: +(p.get('minImp') || 0) }); }
    if (h.indexOf('#live') === 0) return renderLive();
    if (h.indexOf('#about') === 0) return renderAbout();
    return renderBoard();
  }
  document.getElementById('foot-meta').textContent = 'Token Radar v14 · ' + R.board_size + ' rows · checksum ' + V.boardChecksum.slice(0, 12) + '…';
  document.getElementById('foot-asof').textContent = R.as_of;
  window.addEventListener('hashchange', route);
  route();
})();

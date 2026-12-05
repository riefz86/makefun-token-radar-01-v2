/* Token Radar radar-4 — renders window.RADAR, no network. */
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) {
    document.body.insertAdjacentHTML('afterbegin', '<p style="padding:20px">Data file missing: data.js did not load.</p>');
    return;
  }

  // ---------------------------------------------------------------- formatting
  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + Math.round(n).toLocaleString('en-US');
  }
  function money2(n) {
    if (n == null || isNaN(n)) return '—';
    var sign = n < 0 ? '−' : '';
    return sign + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function pct(x, d) {
    if (x == null || isNaN(x)) return '—';
    return (x * 100).toFixed(d == null ? 1 : d) + '%';
  }
  function growth(x) {
    if (x == null || isNaN(x)) return '—';
    var cls = x > 0 ? 'pos' : x < 0 ? 'neg' : '';
    return '<span class="' + cls + '">' + (x > 0 ? '+' : '') + x.toFixed(1) + '%</span>';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---------------------------------------------------------------- header + KPIs
  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }
  setText('meta-snapshot',
    'Snapshot ' + R.as_of + ' · ' + R.counts.protocols + ' protocols · floor ' + money(R.floor_usd));
  setText('foot-source', 'Source: ' + R.source + '.');

  var keptTerms = R.terms.filter(function (t) { return t.kept; }).length;
  var seg = R.curve.two_segment;
  var tested = 4 + (seg ? 1 : 0) + 1; // 4 terms + two-segment + growth-clip variant
  var survived = keptTerms + (seg && seg.kept ? 1 : 0) + (R.odds.growth_clip === 15 ? 1 : 0);
  setText('kpi-walk', '×' + R.curve.walk_miss.toFixed(2));
  setText('kpi-walk-sub', 'size curve, vs flat ×' + R.curve.flat_walk.toFixed(2));
  setText('kpi-range', pct(R.range.in_p25_p75, 1));
  setText('kpi-range-sub', 'residuals inside the stated 50% band');
  setText('kpi-brier', R.odds.cv_brier.toFixed(3));
  setText('kpi-brier-sub', '10-fold, vs base ' + R.odds.base_cv_brier.toFixed(3));
  setText('kpi-terms', survived + ' / ' + tested);
  setText('kpi-terms-sub', 'variants kept of those tested');
  setText('kpi-farm', String(R.verdict_counts.FARM));
  setText('kpi-farm-sub',
    'FARM verdicts · ' + R.verdict_counts.MARGINAL + ' marginal · ' + R.verdict_counts.SKIP + ' skip');
  setText('kpi-watchlist',
    R.rows.filter(function (r) { return r.watchlist; }).length + ' / ' + R.counts.watchlist);

  // ---------------------------------------------------------------- ledger + chips
  var ledgerBody = document.querySelector('#ledger-table tbody');
  R.ledger.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + esc(row.label) + '</td><td class="num">' + row.count + '</td>';
    ledgerBody.appendChild(tr);
  });

  function setChip(id, ok, text) {
    var el = document.getElementById(id);
    el.textContent = text;
    el.classList.add(ok ? 'ok' : 'bad');
  }
  // Rank order: ranks 1..N, implied value never rises with rank.
  var rankOk = R.rows.every(function (r, i) {
    return r.rank === i + 1 && (i === 0 || r.implied_value_usd <= R.rows[i - 1].implied_value_usd);
  });
  setChip('chip-rank', rankOk, rankOk ? 'rank order ✓ 1–' + R.rows.length : 'rank order ✗');
  var ledgerOk = R.counts.ledger_total === R.counts.protocols;
  setChip('chip-ledger', ledgerOk, ledgerOk ? 'ledger ✓ ' + R.counts.ledger_total + ' = ' + R.counts.protocols : 'ledger ✗');
  var wlOk = R.rows.filter(function (r) { return r.watchlist; }).length === R.counts.watchlist;
  setChip('chip-watchlist', wlOk, wlOk ? 'watchlist ✓ ' + R.counts.watchlist + '/' + R.counts.watchlist : 'watchlist ✗');

  // Board checksum: canonical JSON of the rows, sha-256, compared with data.js.
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  function hex(buf) {
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  if (window.crypto && crypto.subtle) {
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon(R.rows))).then(function (buf) {
      var ok = hex(buf) === R.board_sha256;
      setChip('chip-board', ok, ok ? 'board checksum ✓ matches' : 'board checksum ✗ mismatch');
    }).catch(function () {
      setChip('chip-board', false, 'board checksum unavailable');
    });
  } else {
    setChip('chip-board', false, 'board checksum unavailable');
  }

  // ---------------------------------------------------------------- validation table
  function vrow(check, result, ok) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + esc(check) + '</td><td>' + esc(result) + '</td><td>' + (ok ? 'PASS' : 'shown') + '</td>';
    document.querySelector('#validation-table tbody').appendChild(tr);
  }
  vrow('Size curve beats flat baseline (LOO)',
    'curve ×' + R.curve.loo_miss.toFixed(2) + ' vs flat ×' + R.curve.flat_loo.toFixed(2),
    R.curve.loo_miss < R.curve.flat_loo);
  vrow('Size curve beats flat baseline (walk-forward)',
    'curve ×' + R.curve.walk_miss.toFixed(2) + ' vs flat ×' + R.curve.flat_walk.toFixed(2),
    R.curve.walk_miss < R.curve.flat_walk);
  if (seg) {
    vrow('Two-segment size curve (split at $1B TVL)',
      'LOO ×' + seg.loo.toFixed(2) + ', walk ×' + seg.walk.toFixed(2) + ' vs base ×' + R.curve.loo_miss.toFixed(2) + ' / ×' + R.curve.walk_miss.toFixed(2),
      seg.kept);
  }
  R.terms.forEach(function (t) {
    vrow('Term +' + t.name,
      'LOO ×' + t.loo.toFixed(2) + ', walk ×' + t.walk.toFixed(2) + ' vs base ×' + t.baseLoo.toFixed(2) + ' / ×' + t.baseWalk.toFixed(2),
      t.kept);
  });
  vrow('Negative control: shuffled growth (seed 42)',
    'LOO ×' + R.shuffled_loo.toFixed(2) + ' vs base ×' + R.curve.loo_miss.toFixed(2) + ' — no signal expected',
    R.shuffled_loo >= R.curve.loo_miss * 0.99);
  R.odds.candidates.forEach(function (c) {
    vrow('Odds set ' + c.set.join(' + '),
      'CV ' + c.cv.toFixed(3) + ', walk ' + c.walk.toFixed(3) + ' vs base ' + c.baseCv.toFixed(3) + ' / ' + c.baseWalk.toFixed(3) + (c.selected ? ' — selected' : ''),
      c.beatsBoth);
  });
  vrow('Odds growth clip ±15% vs ±25%',
    '±15%: CV ' + R.odds.clip15.cv.toFixed(3) + ' / walk ' + R.odds.clip15.walk.toFixed(3) +
    '; ±25%: CV ' + R.odds.clip25.cv.toFixed(3) + ' / walk ' + R.odds.clip25.walk.toFixed(3) +
    ' — final clip ±' + R.odds.growth_clip + '%',
    R.odds.growth_clip === 15);
  vrow('Odds second walk-forward (listed before 2024-06-01)',
    'Brier ' + R.odds.walk2024_brier.toFixed(3) + ' vs base ' + R.odds.base_walk2024_brier.toFixed(3),
    R.odds.walk2024_brier < R.odds.base_walk2024_brier);
  vrow('Range calibration',
    pct(R.range.in_p25_p75, 1) + ' inside the stated 50% band; ' + pct(R.range.in_p10_p90, 1) + ' inside the stated 80% band',
    Math.abs(R.range.in_p25_p75 - 0.5) < 0.1 && Math.abs(R.range.in_p10_p90 - 0.8) < 0.1);
  vrow('Ledger adds up', R.counts.ledger_total + ' of ' + R.counts.protocols + ' protocols', ledgerOk);
  vrow('Board covers the watchlist',
    R.rows.filter(function (r) { return r.watchlist; }).length + ' of ' + R.counts.watchlist + ' watchlist slugs',
    wlOk);
  vrow('Board size', R.rows.length + ' rows (100–4000 required)', R.rows.length >= 100 && R.rows.length <= 4000);

  // ---------------------------------------------------------------- controls + board
  var state = { q: '', cat: '', chain: '', sort: 'implied', watchOnly: false, verdict: '', token: 'pre' };

  var catSel = document.getElementById('cat');
  var cats = Array.from(new Set(R.rows.map(function (r) { return r.category; }).filter(Boolean))).sort();
  cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });
  var chainSel = document.getElementById('chain');
  var chains = Array.from(new Set(R.rows.flatMap(function (r) { return r.chains; }))).sort();
  chains.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    chainSel.appendChild(o);
  });

  var boardBody = document.querySelector('#board-table tbody');
  var liveBody = document.querySelector('#live-table tbody');
  var countEl = document.getElementById('count');

  function sortRows(rows) {
    var arr = rows.slice();
    var key = state.sort;
    function desc(a, b, f) { return (f(b) == null ? -Infinity : f(b)) - (f(a) == null ? -Infinity : f(a)); }
    if (key === 'odds') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.odds; }); });
    else if (key === 'launch') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.launch_value_usd; }); });
    else if (key === 'tvl') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.tvl_usd; }); });
    else if (key === 'growth') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.change_7d; }); });
    else if (key === 'net') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.net_per_hour_usd; }); });
    else if (key === 'age') arr.sort(function (a, b) { return desc(a, b, function (r) { return r.age_days; }); });
    else if (key === 'name') arr.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else arr.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1); });
    return arr;
  }

  function filteredRows() {
    var rows = R.rows.filter(function (r) {
      if (state.verdict && r.verdict !== state.verdict) return false;
      if (state.watchOnly && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) === -1 && r.slug.toLowerCase().indexOf(q) === -1) return false;
      }
      return true;
    });
    return sortRows(rows);
  }

  function renderBoard() {
    var rows = filteredRows();
    boardBody.innerHTML = '';
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.dataset.slug = r.slug;
      var plan = r.farm_steps[1] ? r.farm_steps[1].split(' Cost:')[0] : '';
      if (plan.length > 60) plan = plan.slice(0, 57) + '…';
      var chainList = r.chains.length > 3 ? r.chains.slice(0, 3).join(', ') + ' +' + (r.chains.length - 3) + ' more' : r.chains.join(', ');
      tr.innerHTML =
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong>' + (r.watchlist ? ' ★' : '') + '<br><span style="color:var(--muted);font-size:12px">' + esc(r.category || 'No category') + ' · ' + esc(chainList) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + growth(r.change_7d) + '</td>' +
        '<td class="num">' + (r.age_days == null ? '—' : r.age_days + 'd') + '</td>' +
        '<td class="num">' + pct(r.odds) + '</td>' +
        '<td class="num">' + money(r.launch_value_usd) + '</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong></td>' +
        '<td><span class="verdict ' + r.verdict + '">' + r.verdict + '</span> · ' + money2(r.net_usd) + '</td>' +
        '<td class="num">' + money2(r.net_per_hour_usd) + '/h</td>' +
        '<td class="wrap">' + esc(plan) + '</td>';
      tr.addEventListener('click', function () { showDetail(r); });
      tr.tabIndex = 0;
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r); }
      });
      boardBody.appendChild(tr);
    });
    countEl.textContent = 'Showing ' + rows.length + ' of ' + R.rows.length + ' pre-token rows' +
      (state.verdict ? ' · verdict ' + state.verdict : '') +
      (state.watchOnly ? ' · watchlist only' : '');
  }

  function renderLive() {
    liveBody.innerHTML = '';
    R.live.forEach(function (r, i) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + (i + 1) + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><br><span style="color:var(--muted);font-size:12px">' + esc(r.category || 'No category') + ' · ' + esc(r.chains.join(', ')) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + growth(r.change_7d) + '</td>' +
        '<td class="num">' + (r.age_days == null ? '—' : r.age_days + 'd') + '</td>' +
        '<td class="num">' + money(r.mcap_usd) + '</td>' +
        '<td class="num">' + money(r.predicted_usd) + '</td>' +
        '<td class="num">×' + r.multiple.toFixed(2) + '</td>';
      liveBody.appendChild(tr);
    });
    countEl.textContent = 'Showing ' + R.live.length + ' live-token rows (top 30 by market cap, exchanges excluded)';
  }

  function render() {
    var live = state.token === 'live';
    document.getElementById('board-table').closest('.table-wrap').hidden = live;
    document.getElementById('live-wrap').hidden = !live;
    if (live) renderLive();
    else renderBoard();
  }

  // ---------------------------------------------------------------- detail
  function fact(dt, dd) { return '<dt>' + esc(dt) + '</dt><dd>' + dd + '</dd>'; }
  function showDetail(r) {
    document.querySelectorAll('#board-table tbody tr').forEach(function (tr) {
      tr.classList.toggle('selected', tr.dataset.slug === r.slug);
    });
    document.getElementById('detail-empty').hidden = true;
    document.getElementById('detail-body').hidden = false;
    document.getElementById('d-name').textContent = '#' + r.rank + ' ' + r.name;
    document.getElementById('d-sub').textContent =
      (r.category || 'No category') + ' · ' + r.chains.join(', ') +
      (r.watchlist ? ' · on the watchlist' : ' · below the watchlist floor');
    document.getElementById('d-model').innerHTML =
      fact('TVL', money(r.tvl_usd)) +
      fact('7-day change', r.change_7d == null ? '—' : ((r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%')) +
      fact('Age', r.age_days == null ? 'no listing date' : r.age_days + ' days') +
      fact('Launch value', money(r.launch_value_usd)) +
      fact('Launch odds', pct(r.odds)) +
      fact('Implied value', '<strong>' + money(r.implied_value_usd) + '</strong>') +
      fact('Range P25–P75', money(r.range_lo_usd) + ' – ' + money(r.range_hi_usd)) +
      fact('Range P10–P90', money(r.range_p10_usd) + ' – ' + money(r.range_p90_usd));
    document.getElementById('d-budget').innerHTML =
      fact('Plan size', money(r.plan_usd)) +
      fact('Hold', r.hold_days + ' days') +
      fact('Gas (6 tx)', money2(r.gas_usd)) +
      fact('Pool drop (5%)', money(r.pool_drop_usd)) +
      fact('Share of pool', (r.share_of_pool * 100).toFixed(4) + '%') +
      fact('Expected drop', money2(r.expected_drop_usd)) +
      fact('Capital charge', money2(r.capital_charge_usd)) +
      fact('Hours', r.hours.toFixed(2)) +
      fact('Net', money2(r.net_usd)) +
      fact('Net / hour', money2(r.net_per_hour_usd) + '/h') +
      fact('Verdict', '<span class="verdict ' + r.verdict + '">' + r.verdict + '</span>');
    var ol = document.getElementById('d-steps');
    ol.innerHTML = '';
    r.farm_steps.forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      ol.appendChild(li);
    });
  }

  // ---------------------------------------------------------------- events
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  // Click a column header to sort by it; the select follows.
  document.querySelectorAll('#board-table thead th[data-sort]').forEach(function (th) {
    th.classList.add('sortable');
    th.addEventListener('click', function () {
      state.sort = th.dataset.sort;
      document.getElementById('sort').value = state.sort;
      renderBoard();
    });
  });
  document.getElementById('watch-only').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
  // Download the currently filtered board as CSV.
  document.getElementById('csv').addEventListener('click', function () {
    var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'odds', 'launch_value_usd', 'implied_value_usd', 'range_lo_usd', 'range_hi_usd', 'verdict', 'net_usd', 'net_per_hour_usd'];
    function cell(v) {
      var s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var lines = [head.join(',')];
    filteredRows().forEach(function (r) {
      lines.push(head.map(function (k) {
        if (k === 'chains') return cell(r.chains.join(';'));
        if (k === 'odds') return r.odds.toFixed(4);
        return cell(r[k]);
      }).join(','));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-board.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  document.querySelectorAll('[data-verdict]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('[data-verdict]').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.verdict = btn.dataset.verdict;
      state.token = 'pre';
      syncTokenTabs();
      render();
    });
  });
  function syncTokenTabs() {
    document.querySelectorAll('[data-token]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.token === state.token);
    });
  }
  document.querySelectorAll('[data-token]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.token = btn.dataset.token;
      syncTokenTabs();
      render();
    });
  });

  render();
})();

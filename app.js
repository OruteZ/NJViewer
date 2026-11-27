// 화면 설계: docs/design/README.md
const DD = 'https://ddragon.leagueoflegends.com';
const LANES = ['탑', '정글', '미드', '원딜', '서폿'];
const MINUTES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const MIN_STABLE = 3; // 이 판 수 미만은 리더보드에서 흐리게. 표본이 작으면 승률이 크게 흔들린다.
const app = document.getElementById('app');
let matches = [], players = [], chart = null, icons = null, ratings = new Map();

// ---------- 공용 헬퍼 ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const avg = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = x => x == null ? '-' : `${Math.round(x * 100)}%`;
const fmt = n => n == null ? '-' : Math.round(n).toLocaleString();
const signed = n => n == null ? '-' : `<span class="${n >= 0 ? 'up' : 'down'}">${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n)).toLocaleString()}</span>`;
const byLane = (a, b) => LANES.indexOf(a['라인']) - LANES.indexOf(b['라인']);
const wins = rows => rows.filter(r => r['승패'] === '승').length;
const kdaNum = rows => { const d = sum(rows, '데스'); return d ? (sum(rows, '킬') + sum(rows, '어시')) / d : null; };
const kdaRatio = rows => kdaNum(rows)?.toFixed(2) ?? 'Perfect'; // 데스 0이면 Perfect
const record = rows => `<span class="num">${wins(rows)}승 ${rows.length - wins(rows)}패</span>`;
const resultTag = r => r === '승' ? '<span class="tag win">승</span>' : '<span class="tag lose">패</span>';
const sideTag = s => `<span class="tag ${s === '블루' ? 'blue' : 'red'}">${esc(s)}</span>`;
const laneLabel = r => `${esc(r['라인'])}${r['라인 판정'] === '자동 추정' ? '<sup class="muted">*</sup>' : ''}`;
const mostChamp = rows => [...groupBy(rows, '챔피언')].sort((a, b) => b[1].length - a[1].length);

// rating.js의 rateAll 결과 표기: "A · 31.2", "배치 중 (6/10) · 12.3", 휴면이면 "(휴면)". 근거: docs/statistics/05-tier-cutoff.md §3
function tierBadge(r) {
  if (!r) return '<span class="muted">-</span>';
  const tier = r.provisional ? `<span class="muted">배치 중 (${r.games}/${MIN_GAMES})</span>` : r.tier ? `<b class="tier">${r.tier}</b>` : '';
  return `${tier}${r.dormant ? ' <span class="muted small">(휴면)</span>' : ''} <span class="muted small num">${tier ? '· ' : ''}${r.score.toFixed(1)}</span>`;
}

function groupBy(rows, key) {
  const g = new Map();
  for (const r of rows) g.set(r[key], [...(g.get(r[key]) ?? []), r]);
  return g;
}

function winBar(rows) {
  const r = wins(rows) / rows.length;
  return `<div class="row" style="gap:8px"><b class="num" style="width:3em;text-align:right">${pct(r)}</b>
    <div class="bar" style="width:60px"><i style="width:${r * 100}%"></i></div>
    <span class="muted small">${record(rows)}</span></div>`;
}

// "송 영 찬#0407" → 이름 + 흐린 태그. 링크 안에 넣을 땐 link=false.
function rid(id, link = true) {
  const [name, tag] = String(id).split('#');
  const label = `${esc(name)}<span class="id-tag">#${esc(tag ?? '')}</span>`;
  return link ? `<a href="#/p/${encodeURIComponent(id)}">${label}</a>` : label;
}

// Data Dragon: 한글 이름 → 영문 id. 실패하면 아이콘 대신 글자 네모.
async function loadIcons() {
  try {
    const v = (await (await fetch(`${DD}/api/versions.json`)).json())[0];
    const [c, i] = await Promise.all(['champion', 'item'].map(n => fetch(`${DD}/cdn/${v}/data/ko_KR/${n}.json`).then(r => r.json())));
    const champ = Object.fromEntries(Object.values(c.data).map(x => [x.name, x.id]));
    const item = {};
    // 숫자 키는 오름차순으로 돈다. 같은 이름이면 낮은 id(소환사의 협곡 아이템)를 쓴다.
    for (const [id, x] of Object.entries(i.data)) item[x.name] ??= id;
    icons = { v, champ, item };
  } catch { icons = null; }
}

function champ(name, size = '') {
  const id = icons?.champ[name];
  return id
    ? `<img class="ic ${size}" src="${DD}/cdn/${icons.v}/img/champion/${id}.png" alt="${esc(name)}" title="${esc(name)}" loading="lazy">`
    : `<span class="ic txt ${size}" title="${esc(name)}">${esc(String(name ?? '?').slice(0, 2))}</span>`;
}

function items(list) {
  return `<span class="items">${String(list ?? '').split(', ').filter(Boolean).map(n => {
    const id = icons?.item[n];
    return id ? `<img class="ic s" src="${DD}/cdn/${icons.v}/img/item/${id}.png" alt="${esc(n)}" title="${esc(n)}" loading="lazy">`
              : `<span class="ic s txt" title="${esc(n)}">${esc(n.slice(0, 1))}</span>`;
  }).join('')}</span>`;
}

// ---------- 경기 목록 ----------
function matchList() {
  const blueWins = matches.filter(m => m['승리 진영'] === '블루').length;
  const b = blueWins / matches.length;
  const team = (m, s) => players.filter(r => r.game_id === m.game_id && r['진영'] === s).sort(byLane)
    .map(r => `<div>${champ(r['챔피언'])}<span>${rid(r['라이엇ID'], false)}</span></div>`).join('');

  const cards = [...matches].reverse().map(m => {
    const blueWon = m['승리 진영'] === '블루';
    return `<a class="card match stripe ${blueWon ? 'side-blue' : 'side-red'}" href="#/m/${m.game_id}">
      <div class="meta small">
        <div><b>${esc(m['날짜'].slice(5))}</b> ${esc(m['시작 시각'])}</div>
        <div class="muted num">${Math.floor(m['게임 시간(분)'])}분 · ${m['패치']}</div>
      </div>
      <div class="team">${team(m, '블루')}</div>
      <div class="score">
        <span class="${blueWon ? 'blue' : 'lo'}">${m['블루 킬']}</span> <span class="muted">:</span> <span class="${blueWon ? 'lo' : 'red'}">${m['레드 킬']}</span>
        <div class="small ${blueWon ? 'blue' : 'red'}" style="font-weight:600">${m['승리 진영']} 승리</div>
      </div>
      <div class="team redside">${team(m, '레드')}</div>
    </a>`;
  }).join('');

  return `
    <div class="card summary">
      <div><div class="muted small">경기 수</div><div class="v num">${matches.length}판</div></div>
      <div><div class="muted small">평균 게임 시간</div><div class="v num">${avg(matches, '게임 시간(분)').toFixed(1)}분</div></div>
      <div><div class="muted small">마지막 경기</div><div class="v num">${esc(matches.at(-1)['날짜'])}</div></div>
      <div class="side">
        <div class="muted small">진영 승률</div>
        <div class="vs"><b class="l blue num">${pct(b)}</b>
          <div class="track"><span class="b" style="width:${b * 100}%"></span><span class="r" style="flex:1"></span></div>
          <b class="red num">${pct(1 - b)}</b></div>
        <div class="muted small" style="text-align:center">블루 ${blueWins}승 · 레드 ${matches.length - blueWins}승</div>
      </div>
    </div>
    <h2>경기 기록</h2>
    ${cards}`;
}

// ---------- 경기 상세 ----------
// 블루 팀 골드 합 - 레드 팀 골드 합. 한 명이라도 값이 없으면 그 시점은 뺀다.
function goldDiff(rows) {
  return MINUTES.map(t => rows.some(r => r[`${t}분 골드`] == null) ? null
    : rows.reduce((s, r) => s + (r['진영'] === '블루' ? 1 : -1) * r[`${t}분 골드`], 0));
}

function drawGold(diff) {
  const n = diff.findLastIndex(v => v != null) + 1;
  const css = getComputedStyle(document.documentElement);
  const c = k => css.getPropertyValue(k).trim();
  chart = new Chart(document.getElementById('gold'), {
    type: 'line',
    data: {
      labels: MINUTES.slice(0, n).map(t => `${t}분`),
      datasets: [{ data: diff.slice(0, n), borderColor: c('--muted'), borderWidth: 2, pointRadius: 3, tension: .3,
        fill: { target: 'origin', above: c('--blue') + '55', below: c('--red') + '55' } }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => `${x.raw >= 0 ? '블루' : '레드'} +${Math.abs(x.raw).toLocaleString()}` } } },
      scales: {
        x: { grid: { color: c('--line') }, ticks: { color: c('--muted') } },
        y: { grid: { color: c('--line') }, ticks: { color: c('--muted'), maxTicksLimit: 6, callback: v => `${v > 0 ? '+' : ''}${v / 1000}k` } },
      },
    },
  });
}

function matchDetail(id) {
  const m = matches.find(x => String(x.game_id) === id);
  if (!m) return '<p>경기를 찾을 수 없습니다.</p>';
  const rows = players.filter(r => String(r.game_id) === id);
  const blue = rows.filter(r => r['진영'] === '블루').sort(byLane);
  const red = rows.filter(r => r['진영'] === '레드').sort(byLane);
  const blueWon = m['승리 진영'] === '블루';
  const maxDmg = Math.max(...rows.map(r => r['챔피언 피해']));

  const vs = (label, b, r, show = fmt) => {
    const t = (b + r) || 1;
    return `<div class="vs">
      <b class="l blue num">${show(b)}</b>
      <div class="track left"><span class="b" style="width:${b / t * 100}%"></span></div>
      <div class="k">${label}</div>
      <div class="track"><span class="r" style="width:${r / t * 100}%"></span></div>
      <b class="red num">${show(r)}</b></div>`;
  };

  const player = (r, s) => `<div class="p side-${s}">
    ${champ(r['챔피언'], 'm')}
    <div class="who">
      <div>${rid(r['라이엇ID'])}</div>
      <div class="small muted num">${r['킬']}/${r['데스']}/${r['어시']} · CS ${r['CS']} · ${fmt(r['챔피언 피해'])}</div>
      <div class="bar"><i style="width:${r['챔피언 피해'] / maxDmg * 100}%"></i></div>
    </div></div>`;

  const lanes = blue.map((b, i) => {
    const r = red[i], d = b['15분 골드차'];
    const lead = d == null ? '<span class="muted">-</span>'
      : `<span class="num small ${d >= 0 ? 'blue' : 'red'}">${d >= 0 ? '◀ ' : ''}${Math.abs(d).toLocaleString()}${d < 0 ? ' ▶' : ''}</span>`;
    return `<div class="lane">${player(b, 'blue')}
      <div class="mid"><div class="ln">${laneLabel(b)}</div><div class="muted small">15분 골드차</div>${lead}</div>
      ${r ? player(r, 'red') : '<div></div>'}</div>`;
  }).join('');

  const detail = [...blue, ...red].map(r => `<tr>
    <td class="sticky">${champ(r['챔피언'], 's')} ${rid(r['라이엇ID'])}</td>
    <td>${sideTag(r['진영'])}</td><td>${laneLabel(r)}</td>
    <td class="r">${r['킬']}/${r['데스']}/${r['어시']}</td><td class="r">${kdaRatio([r])}</td>
    <td class="r">${r['CS']}</td><td class="r">${r['분당 CS']}</td><td class="r">${fmt(r['골드'])}</td>
    <td class="r">${fmt(r['챔피언 피해'])}</td><td class="r">${pct(r['피해 비중'])}</td><td class="r">${pct(r['킬 관여'])}</td>
    <td class="r">${r['시야 점수']}</td><td class="r">${r['제어 와드']}</td><td class="r">${r['레벨']}</td>
    <td>${items(r['아이템'])}</td></tr>`).join('');

  const first = (label, s) => s ? `<span class="tag ${s === '블루' ? 'blue' : 'red'}">${label} · ${esc(s)}</span>` : '';
  const bans = s => String(m[`${s} 밴`] ?? '').split(', ').filter(Boolean).map(c => champ(c, 'ban')).join('');

  setTimeout(() => drawGold(goldDiff(rows)));
  return `
    <div class="muted small" style="margin-bottom:8px">${esc(m['날짜'])} ${esc(m['시작 시각'])} · <span class="num">${m['게임 시간(분)']}분</span> · 패치 ${m['패치']}</div>
    <div class="card">
      <div class="board">
        <div class="side blue">블루 ${blueWon ? resultTag('승') : resultTag('패')}</div>
        <div class="big"><span class="${blueWon ? 'blue' : 'lo'}">${m['블루 킬']}</span> : <span class="${blueWon ? 'lo' : 'red'}">${m['레드 킬']}</span></div>
        <div class="side red">${blueWon ? resultTag('패') : resultTag('승')} 레드</div>
      </div>
      <div class="badges">${first('선취점', m['선취점'])}${first('첫 타워', m['첫 타워'])}</div>
      <div class="compare">
        ${vs('팀 골드', m['블루 골드'], m['레드 골드'], v => `${(v / 1000).toFixed(1)}k`)}
        ${vs('타워', m['블루 타워'], m['레드 타워'])}
        ${vs('용', m['블루 용'], m['레드 용'])}
        ${vs('바론', m['블루 바론'], m['레드 바론'])}
        ${vs('전령', m['블루 전령'], m['레드 전령'])}
      </div>
    </div>

    <h2>팀 골드 격차 <span class="small">(위쪽이 블루 우세)</span></h2>
    <div class="card" style="height:220px"><canvas id="gold"></canvas></div>

    <h2>라인 맞대결</h2>
    <div class="card" style="padding:0">${lanes}</div>

    <h2>밴</h2>
    <div class="grid2">
      <div class="card row"><span class="tag blue">블루</span><div class="bans">${bans('블루')}</div></div>
      <div class="card row"><span class="tag red">레드</span><div class="bans">${bans('레드')}</div></div>
    </div>

    <details>
      <summary>상세 기록 펼치기</summary>
      <div class="scroll"><table>
        <thead><tr><th class="sticky">선수</th><th>진영</th><th>라인</th><th class="r">K/D/A</th><th class="r">KDA</th>
          <th class="r">CS</th><th class="r">분당 CS</th><th class="r">골드</th><th class="r">피해량</th><th class="r">피해 비중</th>
          <th class="r">킬 관여</th><th class="r">시야</th><th class="r">제어 와드</th><th class="r">레벨</th><th>아이템</th></tr></thead>
        <tbody>${detail}</tbody></table></div>
    </details>
    <p class="muted small">* 라인은 자동 추정값입니다.</p>`;
}

// ---------- 인원 목록 ----------
let sortKey = 'games', minGames = 1;

// 정렬 키 → [헤더, 값]. 동점이면 판 수, 승률 순.
const COLS = {
  games: ['판', s => s.games], score: ['티어 · 점수', s => s.score], rate: ['승률', s => s.rate], kda: ['KDA', s => s.kda],
  kp: ['킬 관여', s => s.kp], cspm: ['분당 CS', s => s.cspm], dmg: ['피해 비중', s => s.dmg],
};

function playerStats() {
  return [...groupBy(players, '라이엇ID')].map(([id, rs]) => {
    const n = rs.length;
    return {
      id, rows: rs, games: n, rate: wins(rs) / n, kda: kdaNum(rs) ?? 99,
      rating: ratings.get(id), score: ratings.get(id)?.score ?? -Infinity,
      avgKda: ['킬', '데스', '어시'].map(k => (sum(rs, k) / n).toFixed(1)).join('/'),
      kp: avg(rs, '킬 관여'), cspm: avg(rs, '분당 CS'), dmg: avg(rs, '피해 비중'),
      lanes: LANES.map(l => [l, rs.filter(r => r['라인'] === l).length]).filter(x => x[1])
        .sort((a, b) => b[1] - a[1]).map(([l, c]) => `<span>${l} ${c}</span>`).join(''),
      most: mostChamp(rs).slice(0, 3).map(([c]) => champ(c)).join(''),
    };
  });
}

function boardTable() {
  const rows = playerStats().filter(s => s.games >= minGames)
    .sort((a, b) => COLS[sortKey][1](b) - COLS[sortKey][1](a) || b.games - a.games || b.rate - a.rate);
  const th = (k, cls = 'r') => `<th class="${cls} sort" data-k="${k}">${COLS[k][0]}${sortKey === k ? ' ▼' : ''}</th>`;
  const body = rows.map((s, i) => `<tr class="${s.games < MIN_STABLE ? 'dim' : ''}">
    <td class="r muted">${i + 1}</td>
    <td class="sticky">${rid(s.id)}</td>
    <td class="r">${s.games}</td>
    <td>${tierBadge(s.rating)}</td>
    <td>${winBar(s.rows)}</td>
    <td class="r"><b>${kdaRatio(s.rows)}</b> <span class="muted small">${s.avgKda}</span></td>
    <td class="r">${pct(s.kp)}</td>
    <td class="r">${s.cspm.toFixed(1)}</td>
    <td class="r">${pct(s.dmg)}</td>
    <td><span class="lanes">${s.lanes}</span></td>
    <td><span class="most">${s.most}</span></td></tr>`).join('');
  return `<table>
    <thead><tr><th class="r">#</th><th class="sticky">라이엇 ID</th>${th('games')}${th('score', '')}${th('rate', '')}${th('kda')}${th('kp')}${th('cspm')}${th('dmg')}
      <th>주 라인</th><th>모스트</th></tr></thead><tbody>${body}</tbody></table>`;
}

function playerList() {
  const opt = n => `<option value="${n}" ${minGames === n ? 'selected' : ''}>${n}판</option>`;
  return `
    <div class="controls">
      <h1 style="font-size:20px;margin-right:auto">인원 <span class="muted" style="font-weight:500">${groupBy(players, '라이엇ID').size}명</span></h1>
      <label class="muted small">최소 판 수 <select id="min">${[1, 3, 5].map(opt).join('')}</select></label>
    </div>
    <div class="scroll" id="board">${boardTable()}</div>
    <p class="muted small">${MIN_STABLE}판 미만은 흐리게 표시합니다. 판 수가 적으면 승률이 크게 흔들립니다. 헤더를 누르면 정렬합니다.</p>`;
}

app.addEventListener('click', e => {
  const k = e.target.closest('#board th[data-k]')?.dataset.k;
  if (k) { sortKey = k; document.getElementById('board').innerHTML = boardTable(); }
});
app.addEventListener('change', e => {
  if (e.target.id === 'min') { minGames = +e.target.value; document.getElementById('board').innerHTML = boardTable(); }
});

// ---------- 인원 상세 ----------
function playerDetail(id) {
  const rs = players.filter(r => r['라이엇ID'] === id);
  if (!rs.length) return '<p>인원을 찾을 수 없습니다.</p>';
  const n = rs.length;

  // 내전 평균 대비. ratio=true면 0~1 값이라 %p로 비교한다.
  const tile = (label, mine, all, { ratio = false, digits = 1 } = {}) => {
    const show = v => v == null ? '-' : ratio ? pct(v) : v.toFixed(digits);
    const diff = mine == null || all == null ? null : (mine - all) * (ratio ? 100 : 1);
    const d = diff == null ? '' : `<span class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(1)}${ratio ? '%p' : ''}</span>`;
    return `<div class="tile"><div class="k">${label}</div><div class="v">${show(mine)}</div>
      <div class="d muted">평균 ${show(all)} ${d}</div></div>`;
  };

  const lanes = LANES.map(l => rs.filter(r => r['라인'] === l)).filter(x => x.length).map(lr => `<tr>
    <td>${laneLabel(lr[0])}</td><td class="r">${lr.length}</td><td>${winBar(lr)}</td>
    <td class="r">${kdaRatio(lr)}</td><td class="r">${signed(avg(lr, '15분 골드차'))}</td></tr>`).join('');

  const champs = mostChamp(rs).map(([c, cr]) => `<tr>
    <td>${champ(c)} ${esc(c)}</td><td class="r">${cr.length}</td><td>${winBar(cr)}</td><td class="r">${kdaRatio(cr)}</td></tr>`).join('');

  // 같은 판의 다른 9명을 팀원/상대로 나눠, 그 판의 내 승패를 모은다.
  const mate = new Map(), opp = new Map();
  for (const me of rs) for (const o of players) {
    if (o.game_id !== me.game_id || o['라이엇ID'] === id) continue;
    const g = o['진영'] === me['진영'] ? mate : opp;
    g.set(o['라이엇ID'], [...(g.get(o['라이엇ID']) ?? []), me]);
  }
  const rel = g => [...g].sort((a, b) => b[1].length - a[1].length || wins(b[1]) - wins(a[1])).map(([o, mine]) => `<tr>
    <td class="sticky">${rid(o)}</td><td class="r">${mine.length}</td><td>${winBar(mine)}</td></tr>`).join('');

  const recent = [...rs].reverse().map(r => {
    const m = matches.find(x => x.game_id === r.game_id);
    return `<a class="card game stripe ${r['승패'] === '승' ? 'win' : ''}" href="#/m/${r.game_id}">
      <div class="small"><div>${resultTag(r['승패'])} <b>${esc(r['날짜'].slice(5))}</b></div>
        <div class="muted num">${m ? Math.floor(m['게임 시간(분)']) + '분' : ''}</div></div>
      ${champ(r['챔피언'], 'm')}
      <div><div><b class="num">${r['킬']} / ${r['데스']} / ${r['어시']}</b></div>
        <div class="small muted">${sideTag(r['진영'])} ${laneLabel(r)} · KDA ${kdaRatio([r])}</div></div>
      <div class="small num">CS ${r['CS']} <span class="muted">(${r['분당 CS']})</span><br>킬관여 ${pct(r['킬 관여'])}</div>
      <div class="opp small row" style="gap:6px"><span class="muted">vs</span>${champ(r['맞라이너 챔피언'], 's')}${rid(r['맞라이너'], false)}</div>
      <div class="its">${items(r['아이템'])}</div>
    </a>`;
  }).join('');

  // μ ± 2σ 구간을 전원 공통 축 위에 그린다. 흐린 눈금은 다른 사람들의 μ.
  const me = ratings.get(id), all = [...ratings.values()];
  let range = '';
  if (me) {
    const lo = Math.min(...all.map(r => r.mu - 2 * r.sigma)), hi = Math.max(...all.map(r => r.mu + 2 * r.sigma));
    const x = v => `${(v - lo) / (hi - lo) * 100}%`;
    range = `<div class="card" style="margin-top:10px">
      <div class="row small" style="justify-content:space-between"><span class="muted">실력 추정 구간 (μ ± 2σ)</span>
        <span class="num">${(me.mu - 2 * me.sigma).toFixed(1)} ~ ${(me.mu + 2 * me.sigma).toFixed(1)} <span class="muted">· μ ${me.mu.toFixed(1)}</span></span></div>
      <div class="range">${all.filter(r => r !== me).map(r => `<s style="left:${x(r.mu)}"></s>`).join('')}
        <i style="left:${x(me.mu - 2 * me.sigma)};width:calc(${x(me.mu + 2 * me.sigma)} - ${x(me.mu - 2 * me.sigma)})"></i><b style="left:${x(me.mu)}"></b></div>
      <div class="muted small">판이 쌓일수록 구간이 좁아집니다. 흐린 눈금은 다른 인원의 μ입니다.</div></div>`;
  }

  const [name, tag] = id.split('#');
  return `
    <div class="card head">
      ${champ(mostChamp(rs)[0][0], 'l')}
      <div><h1>${esc(name)}<span class="id-tag">#${esc(tag ?? '')}</span></h1>
        <div class="muted num">${n}판 · ${record(rs)} · KDA ${kdaRatio(rs)}</div>
        <div style="margin-top:4px">${tierBadge(me)}</div></div>
      <div class="rate"><div class="muted small">승률</div><b>${pct(wins(rs) / n)}</b></div>
    </div>
    ${range}

    <h2>내전 평균과 비교</h2>
    <div class="tiles">
      ${tile('KDA', kdaNum(rs), kdaNum(players), { digits: 2 })}
      ${tile('킬 관여', avg(rs, '킬 관여'), avg(players, '킬 관여'), { ratio: true })}
      ${tile('분당 CS', avg(rs, '분당 CS'), avg(players, '분당 CS'))}
      ${tile('피해 비중', avg(rs, '피해 비중'), avg(players, '피해 비중'), { ratio: true })}
      ${tile('시야 점수', avg(rs, '시야 점수'), avg(players, '시야 점수'))}
      ${tile('15분 골드차', avg(rs, '15분 골드차'), avg(players, '15분 골드차'), { digits: 0 })}
    </div>

    <div class="grid2">
      <div><h2>라인</h2><div class="scroll"><table>
        <thead><tr><th>라인</th><th class="r">판</th><th>승률</th><th class="r">KDA</th><th class="r">15분 골드차</th></tr></thead>
        <tbody>${lanes}</tbody></table></div></div>
      <div><h2>챔피언</h2><div class="scroll"><table>
        <thead><tr><th>챔피언</th><th class="r">판</th><th>승률</th><th class="r">KDA</th></tr></thead>
        <tbody>${champs}</tbody></table></div></div>
    </div>

    <div class="grid2">
      <div><h2>팀원 궁합 <span class="small">— 같은 팀일 때 내 승률</span></h2><div class="scroll"><table>
        <thead><tr><th class="sticky">팀원</th><th class="r">판</th><th>승률</th></tr></thead><tbody>${rel(mate)}</tbody></table></div></div>
      <div><h2>상대 전적 <span class="small">— 상대 팀일 때 내 승률</span></h2><div class="scroll"><table>
        <thead><tr><th class="sticky">상대</th><th class="r">판</th><th>승률</th></tr></thead><tbody>${rel(opp)}</tbody></table></div></div>
    </div>

    <h2>최근 경기</h2>
    ${recent}
    <p class="muted small">* 라인은 자동 추정값입니다.</p>`;
}

// ---------- 라우팅 ----------
function route() {
  chart?.destroy();
  chart = null;
  const [, page, arg] = location.hash.split('/');
  const id = arg && decodeURIComponent(arg);
  app.innerHTML = page === 'm' ? matchDetail(id) : page === 'p' ? playerDetail(id) : page === 'players' ? playerList() : matchList();
  const section = page === 'p' || page === 'players' ? 'players' : '';
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', a.dataset.nav === section);
  scrollTo(0, 0);
}

Promise.all([
  Promise.all(['matches', 'players'].map(n => fetch(`data/${n}.json`).then(r => r.json()))),
  loadIcons(),
]).then(([[m, p]]) => { matches = m; players = p; ratings = rateAll(m); app.removeAttribute('aria-busy'); route(); addEventListener('hashchange', route); })
  .catch(e => { app.innerHTML = `<p>데이터를 불러오지 못했습니다: ${esc(e.message)}</p>`; });

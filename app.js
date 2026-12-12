// 화면 설계: docs/design/README.md
const DD = 'https://ddragon.leagueoflegends.com';
const LANES = ['탑', '정글', '미드', '원딜', '서폿'];
const MINUTES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const MIN_STABLE = 3; // 이 판 수 미만은 리더보드에서 흐리게. 표본이 작으면 승률이 크게 흔들린다.
const app = document.getElementById('app');
let matches = [], players = [], historyRows = [], chart = null, icons = null, ratings = new Map(), rateOpts = {};
// 사람 단위. games: allGames(matches, history), pg: 인원 → [{ g, 승패, team, opp, lane }] (과거 기록 포함)
let games = [], pg = new Map(), personOf = id => id;

// ---------- 공용 헬퍼 ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const avg = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = x => x == null ? '-' : `${(x * 100).toFixed(2)}%`;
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

const pageHead = (title, meta, tools = '') =>
  `<div class="page-head"><div><h1>${title}</h1>${meta ? `<div class="meta">${meta}</div>` : ''}</div>${tools ? `<div class="tools">${tools}</div>` : ''}</div>`;
const dayLabel = iso => { const d = new Date(`${iso}T00:00`); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`; };
// 최근 n판 승/패 글자 칩. 왼쪽이 오래된 판, 오른쪽이 최근 판.
const formChips = (gs, n = 5) => `<span class="form" title="최근 ${Math.min(n, gs.length)}판 · 왼쪽이 오래된 판">${gs.slice(-n).map(x => x['승패'] === '승' ? '<b class="w">승</b>' : '<b class="l">패</b>').join('')}</span>`;
let updatedAt = '';

// 레이팅·티어는 rating.js 안에서만 쓴다(팀 짜기). 사이트에는 티어, 순위, 점수를 보여주지 않는다.
// 근거: docs/design/README.md §1

function winCell(rows) {
  const r = wins(rows) / rows.length;
  return `<span class="wcell num"><b>${pct(r)}</b><span class="bar"><i style="width:${r * 100}%"></i></span><small>${record(rows)}</small></span>`;
}

function groupBy(rows, key) {
  const g = new Map();
  for (const r of rows) g.set(r[key], [...(g.get(r[key]) ?? []), r]);
  return g;
}

function winBar(rows) {
  const r = wins(rows) / rows.length;
  return `<div class="row" style="gap:8px"><b class="num" style="width:5em;text-align:right">${pct(r)}</b>
    <div class="bar" style="width:60px"><i style="width:${r * 100}%"></i></div>
    <span class="muted small">${record(rows)}</span></div>`;
}

// 인원 표기: 별명이면 그대로, 라이엇ID("송 영 찬#0407")면 이름 + 흐린 태그. 링크 안에 넣을 땐 link=false.
function rid(id, link = true) {
  const [name, tag] = String(id).split('#');
  const label = `${esc(name)}${tag == null ? '' : `<span class="id-tag">#${esc(tag)}</span>`}`;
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

// 아이콘이 뜨기 전이나 실패하면 이름 앞 글자가 보인다(글자 위에 이미지를 덮음).
function icon(cls, name, src, letters) {
  return `<span class="ic ${cls}" role="img" aria-label="${esc(name)}" title="${esc(name)}">${esc(String(name ?? '?').slice(0, letters))}${src ? `<img src="${src}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
}

function champ(name, size = '') {
  const id = icons?.champ[name];
  return icon(size, name, id && `${DD}/cdn/${icons.v}/img/champion/${id}.png`, 2);
}

function items(list) {
  return `<span class="items">${String(list ?? '').split(', ').filter(Boolean).map(n => {
    const id = icons?.item[n];
    return icon('s', n, id && `${DD}/cdn/${icons.v}/img/item/${id}.png`, 1);
  }).join('')}</span>`;
}

// ---------- 경기 목록 ----------
function matchList() {
  const blueWins = matches.filter(m => m['승리 진영'] === '블루').length;
  const b = blueWins / matches.length;
  const team = (m, s) => players.filter(r => r.game_id === m.game_id && r['진영'] === s).sort(byLane)
    .map(r => `<div>${champ(r['챔피언'])}<span>${rid(r['인원'], false)}</span></div>`).join('');

  const card = m => {
    const blueWon = m['승리 진영'] === '블루';
    return `<a class="card match stripe ${blueWon ? 'side-blue' : 'side-red'}" href="#/m/${m.game_id}">
      <div class="meta small">
        <div><b class="num">${esc(m['시작 시각'])}</b></div>
        <div class="muted num">${Math.floor(m['게임 시간(분)'])}분 · ${m['패치']}</div>
      </div>
      <div class="team ${blueWon ? 'won' : ''}">${team(m, '블루')}</div>
      <div class="score">
        <span class="${blueWon ? 'blue' : 'lo'}">${m['블루 킬']}</span> <span class="muted">:</span> <span class="${blueWon ? 'lo' : 'red'}">${m['레드 킬']}</span>
        <div class="small ${blueWon ? 'blue' : 'red'}" style="font-weight:700">${m['승리 진영']} 승리</div>
      </div>
      <div class="team redside ${blueWon ? '' : 'won'}">${team(m, '레드')}</div>
    </a>`;
  };
  const days = [...groupBy([...matches].reverse(), '날짜')].map(([d, ms]) =>
    `<div class="date-head">${dayLabel(d)}<span>${ms.length}판</span></div>${ms.map(card).join('')}`).join('');

  return `
    ${pageHead('경기', `상세 기록 ${matches.length}판 · 과거 기록 포함 전체 ${games.length}판`)}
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
    ${days}`;
}

// ---------- 경기 상세 ----------
// 블루 팀 골드 합 - 레드 팀 골드 합. 한 명이라도 값이 없으면 그 시점은 뺀다.
function goldDiff(rows) {
  return MINUTES.map(t => rows.some(r => r[`${t}분 골드`] == null) ? null
    : rows.reduce((s, r) => s + (r['진영'] === '블루' ? 1 : -1) * r[`${t}분 골드`], 0));
}

let goldData = null;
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

  const vs = (label, b, r, show = fmt, key = false) => {
    const t = (b + r) || 1;
    return `<div class="vs ${key ? 'key' : ''}">
      <b class="l blue num">${show(b)}</b>
      <div class="track left"><span class="b" style="width:${b / t * 100}%"></span></div>
      <div class="k">${label}</div>
      <div class="track"><span class="r" style="width:${r / t * 100}%"></span></div>
      <b class="red num">${show(r)}</b></div>`;
  };

  const player = (r, s) => `<div class="p side-${s}">
    ${champ(r['챔피언'], 'm')}
    <div class="who">
      <div>${rid(r['인원'])}</div>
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
    <td class="sticky">${champ(r['챔피언'], 's')} ${rid(r['인원'])}</td>
    <td>${sideTag(r['진영'])}</td><td>${laneLabel(r)}</td>
    <td class="r">${r['킬']}/${r['데스']}/${r['어시']}</td><td class="r">${kdaRatio([r])}</td>
    <td class="r">${r['CS']}</td><td class="r">${r['분당 CS']}</td><td class="r">${fmt(r['골드'])}</td>
    <td class="r">${fmt(r['챔피언 피해'])}</td><td class="r">${pct(r['피해 비중'])}</td><td class="r">${pct(r['킬 관여'])}</td>
    <td class="r">${r['시야 점수']}</td><td class="r">${r['제어 와드']}</td><td class="r">${r['레벨']}</td>
    <td>${items(r['아이템'])}</td></tr>`).join('');

  const first = (label, s) => s ? `<span class="tag ${s === '블루' ? 'blue' : 'red'}">${label} · ${esc(s)}</span>` : '';
  const bans = s => String(m[`${s} 밴`] ?? '').split(', ').filter(Boolean).map(c => champ(c, 'ban')).join('');

  goldData = goldDiff(rows);
  setTimeout(() => drawGold(goldData));
  return `
    ${pageHead(`${dayLabel(m['날짜'])} ${esc(m['시작 시각'])}`, `<span class="num">${m['게임 시간(분)']}분</span> · 패치 ${m['패치']} · <a href="#/matches">경기 목록으로</a>`)}
    <div class="card">
      <div class="board">
        <div class="side blue">블루 ${blueWon ? resultTag('승') : resultTag('패')}</div>
        <div class="big"><span class="${blueWon ? 'blue' : 'lo'}">${m['블루 킬']}</span> : <span class="${blueWon ? 'lo' : 'red'}">${m['레드 킬']}</span></div>
        <div class="side red">${blueWon ? resultTag('패') : resultTag('승')} 레드</div>
      </div>
      <div class="badges">${first('선취점', m['선취점'])}${first('첫 타워', m['첫 타워'])}</div>
      <div class="compare">
        ${vs('팀 골드', m['블루 골드'], m['레드 골드'], v => `${(v / 1000).toFixed(1)}k`, true)}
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
let sortKey = 'games', sortDir = 'desc', minGames = 1, boardView = 'stats';
// 같은 머리글을 다시 누르면 오름차순 ↔ 내림차순, 다른 머리글은 오름차순부터.
const ariaSort = k => sortKey === k ? `aria-sort="${sortDir === 'asc' ? 'ascending' : 'descending'}"` : '';
const dirSign = () => sortDir === 'asc' ? -1 : 1;
const LANE_MIN = 3; // 포지션별 승률: 이보다 적은 판은 흐리게, 정렬에서 뒤로

// 정렬 키 → [헤더, 값]. 동점이면 판 수, 승률 순.
const COLS = {
  games: ['판', s => s.games], rate: ['승률', s => s.rate], kda: ['KDA', s => s.kda],
  kp: ['킬 관여', s => s.kp], cspm: ['분당 CS', s => s.cspm], dmg: ['피해 비중', s => s.dmg],
};

const laneCounts = gs => LANES.map(l => [l, gs.filter(x => x.lane === l).length]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);

// 판·승률·라인은 과거 기록까지 합친 pg에서, KDA 같은 상세 수치는 players.json(상세 기록이 있는 판)에서.
function playerStats() {
  return [...pg].map(([id, gs]) => {
    const rs = players.filter(r => r['인원'] === id), n = rs.length;
    return {
      id, rows: rs, gs, games: gs.length, rate: wins(gs) / gs.length, kda: n ? kdaNum(rs) ?? 99 : null,
      avgKda: n ? ['킬', '데스', '어시'].map(k => (sum(rs, k) / n).toFixed(1)).join('/') : '',
      kp: avg(rs, '킬 관여'), cspm: avg(rs, '분당 CS'), dmg: avg(rs, '피해 비중'),
      lanes: laneCounts(gs).slice(0, 3), // [[라인, 판 수], ...]
      most: mostChamp(rs).slice(0, 3).map(([c]) => c), // 챔피언 이름
    };
  });
}

// 포지션별 승률. 라인은 과거 기록은 수기, 상세 기록은 수기 라인이 없으면 자동 추정.
function laneTable(list) {
  const key = sortKey.startsWith('lane:') ? sortKey.slice(5) : null;
  const of = (s, l) => s.gs.filter(x => x.lane === l);
  const rate = (s, l) => { const g = of(s, l); return g.length >= LANE_MIN ? wins(g) / g.length : null; };
  // 표본이 적은 칸은 방향과 상관없이 아래로
  const byLane = (a, b) => {
    const ra = rate(a, key), rb = rate(b, key);
    if ((ra == null) !== (rb == null)) return ra == null ? 1 : -1;
    return ra == null ? of(b, key).length - of(a, key).length : (rb - ra) * dirSign();
  };
  const rows = [...list].sort((a, b) => (key ? byLane(a, b) : 0) || b.games - a.games);
  const cell = (s, l) => {
    const g = of(s, l);
    if (!g.length) return `<td class="r${key === l ? ' sorted' : ''}"><span class="muted">-</span></td>`;
    const r = wins(g) / g.length;
    return `<td class="r${key === l ? ' sorted' : ''}${g.length < LANE_MIN ? ' few' : ''}"><b class="${r >= .5 ? 'up' : ''}">${pct(r)}</b><div class="muted small">${g.length}판</div></td>`;
  };
  const th = l => `<th class="r" ${ariaSort(`lane:${l}`)}><button class="sortbtn" data-k="lane:${l}">${l}</button></th>`;
  return `<table class="lanetable">
    <thead><tr><th class="sticky">인원</th><th class="r opt">판</th>${LANES.map(th).join('')}</tr></thead>
    <tbody>${rows.map(s => `<tr class="${s.games < MIN_STABLE ? 'dim' : ''}"><td class="sticky">${rid(s.id)}</td><td class="r opt">${s.games}</td>${LANES.map(l => cell(s, l)).join('')}</tr>`).join('')}</tbody></table>`;
}

function boardTable() {
  const list = playerStats().filter(s => s.games >= minGames);
  if (boardView === 'lanes') return laneTable(list);
  const rows = list
    .sort((a, b) => {
      const va = COLS[sortKey][1](a), vb = COLS[sortKey][1](b);
      if ((va == null) !== (vb == null)) return va == null ? 1 : -1; // 값이 없는 사람은 방향과 상관없이 아래로
      return (va == null ? 0 : (vb - va) * dirSign()) || b.games - a.games || b.rate - a.rate;
    });
  // opt: 좁은 화면에서 숨기는 열. 인원·판·승률만 남는다.
  const th = (k, cls = 'r') => `<th class="${cls}" ${ariaSort(k)}><button class="sortbtn" data-k="${k}">${COLS[k][0]}</button></th>`;
  const td = (k, cls, html) => `<td class="${cls}${sortKey === k ? ' sorted' : ''}">${html}</td>`;
  const body = rows.map(s => `<tr class="${s.games < MIN_STABLE ? 'dim' : ''}">
    <td class="sticky">${rid(s.id)}<div class="lanes">${s.lanes.map(([l, c]) => `<span>${l} ${c}</span>`).join('')}</div></td>
    ${td('games', 'r', s.games)}
    ${td('rate', 'r', winCell(s.gs))}
    <td class="opt">${formChips(s.gs)}</td>
    ${td('kda', 'r opt', s.rows.length ? `<b>${kdaRatio(s.rows)}</b><div class="muted small">${s.avgKda}</div>` : '<span class="muted">-</span>')}
    ${td('kp', 'r opt', pct(s.kp))}
    ${td('cspm', 'r opt', s.cspm?.toFixed(1) ?? '-')}
    ${td('dmg', 'r opt', pct(s.dmg))}
    <td class="opt"><span class="most">${s.most.map(c => champ(c)).join('')}</span></td></tr>`).join('');
  return `<table>
    <thead><tr><th class="sticky">인원</th>${th('games')}${th('rate')}<th class="opt">최근 5판</th>${th('kda', 'r opt')}${th('kp', 'r opt')}${th('cspm', 'r opt')}${th('dmg', 'r opt')}
      <th class="opt">모스트</th></tr></thead><tbody>${body}</tbody></table>`;
}

function playerList() {
  const opt = n => `<option value="${n}" ${minGames === n ? 'selected' : ''}>${n}판</option>`;
  const stat = (k, v, d = '') => `<div class="card"><div class="k">${k}</div><div class="v num">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;
  return `
    ${pageHead(`인원 <span class="small">${pg.size}명</span>`, `판 수 순 · 과거 기록 포함 ${games.length}판 기준`,
      `<div class="seg" role="group" aria-label="보기">${[['stats', '기록'], ['lanes', '포지션별 승률']].map(([v, t]) => `<button data-board="${v}" aria-pressed="${boardView === v}">${t}</button>`).join('')}</div>
      <label class="muted small">최소 판 수 <select id="min">${[1, 3, 5].map(opt).join('')}</select></label>`)}
    <div class="stats">
      ${stat('인원', `${pg.size}명`, `${MIN_STABLE}판 이상 ${[...pg.values()].filter(gs => gs.length >= MIN_STABLE).length}명`)}
      ${stat('경기', `${games.length}판`, `상세 기록 ${matches.length}판`)}
      ${stat('마지막 경기', esc(games.at(-1)?.['날짜'] ?? '-'))}
    </div>
    <div class="scroll" id="board">${boardTable()}</div>
    <p class="muted small">${boardView === 'lanes'
      ? `포지션별로 ${LANE_MIN}판 미만은 흐리게 표시하고 정렬에서 뒤로 보냅니다. 라인은 과거 기록은 수기 기록, 최근 상세 기록은 자동 추정입니다.`
      : `${MIN_STABLE}판 미만은 흐리게 표시합니다. 판 수가 적으면 승률이 크게 흔들립니다. 좁은 화면에서는 핵심 열만 보이고, 나머지는 인원 상세에 있습니다.`} 머리글을 누르면 정렬합니다.</p>`;
}

app.addEventListener('click', e => {
  const v = e.target.closest('[data-board]')?.dataset.board;
  if (v) { boardView = v; sortKey = 'games'; sortDir = 'desc'; app.innerHTML = playerList(); document.querySelector(`[data-board="${v}"]`)?.focus(); return; }
  const k = e.target.closest('#board [data-k]')?.dataset.k;
  if (k) {
    if (k === sortKey) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
    else { sortKey = k; sortDir = 'asc'; }
    document.getElementById('board').innerHTML = boardTable(); document.querySelector(`#board [data-k="${k}"]`)?.focus(); }
});
app.addEventListener('change', e => {
  if (e.target.id === 'min') { minGames = +e.target.value; document.getElementById('board').innerHTML = boardTable(); }
  if (e.target.id === 'model') {
    setModel(e.target.value);
    const u = new URL(location.href); // 주소의 ?model=이 있으면 다음에 열 때 이 선택을 덮으므로 뺀다
    if (u.searchParams.has('model')) { u.searchParams.delete('model'); history.replaceState(null, '', u); }
    ratings = rateAll(matches, rateOpts);
    if (teamResult) recompute(teamResult);
    const y = scrollY;
    app.innerHTML = buildView();
    animateBar();
    scrollTo(0, y);
    toast(`승률 모델: ${MODEL.label}`);
  }
});

// ---------- 인원 상세 ----------
function playerDetail(id) {
  if (!pg.has(id) && pg.has(personOf(id))) id = personOf(id); // 라이엇ID로 된 예전 링크
  const rs = players.filter(r => r['인원'] === id), gs = pg.get(id) ?? [];
  if (!gs.length) return '<p>인원을 찾을 수 없습니다.</p>';
  const n = gs.length;
  const accounts = [...new Set(rs.map(r => r['라이엇ID']))].filter(a => a !== id);
  const mvp = gs.filter(x => x.g.mvp === id).length, ace = gs.filter(x => x.g.ace === id).length;

  // 내전 평균 대비. ratio=true면 0~1 값이라 %p로 비교한다.
  const tile = (label, mine, all, { ratio = false, digits = 1 } = {}) => {
    const show = v => v == null ? '-' : ratio ? pct(v) : v.toFixed(digits);
    const diff = mine == null || all == null ? null : (mine - all) * (ratio ? 100 : 1);
    const d = diff == null ? '' : `<span class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(ratio ? 2 : 1)}${ratio ? '%p' : ''}</span>`;
    return `<div class="tile"><div class="k">${label}</div><div class="v">${show(mine)}</div>
      <div class="d muted">평균 ${show(all)} ${d}</div></div>`;
  };

  const mainLane = laneCounts(gs)[0]?.[0];
  const lanes = LANES.map(l => {
    const lr = gs.filter(x => x.lane === l), gold = avg(rs.filter(r => r['라인'] === l), '15분 골드차');
    if (!lr.length) return `<div class="none"><b>${l}</b><small>0판</small><small>-</small></div>`;
    return `<div class="${l === mainLane ? 'main' : ''}" title="평균 15분 골드차 ${fmt(gold)}"><b>${l}</b><small>${lr.length}판</small>
      <small style="color:${wins(lr) / lr.length >= .5 ? 'var(--win)' : 'var(--muted)'};font-weight:700">${pct(wins(lr) / lr.length)}</small>
      <small class="num">${gold == null ? '' : signed(gold)}</small></div>`;
  }).join('');

  const champs = mostChamp(rs).map(([c, cr]) => `<li>${champ(c, 'm')}
    <div><div class="n">${esc(c)}</div><div class="muted small">KDA ${kdaRatio(cr)}</div></div>
    <span class="muted small num">${cr.length}판</span>
    <span class="r" style="color:${wins(cr) / cr.length >= .5 ? 'var(--win)' : 'var(--muted)'}">${pct(wins(cr) / cr.length)}</span></li>`).join('');

  // 같은 판의 다른 9명을 팀원/상대로 나눠, 그 판의 내 승패를 모은다. 과거 기록 포함.
  const mate = new Map(), opp = new Map();
  for (const x of gs) for (const [g, ids] of [[mate, x.team], [opp, x.opp]]) for (const o of ids) {
    if (o !== id) g.set(o, [...(g.get(o) ?? []), x]);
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
      <div class="opp small row" style="gap:6px"><span class="muted">vs</span>${champ(r['맞라이너 챔피언'], 's')}${rid(personOf(r['맞라이너']), false)}</div>
      <div class="its">${items(r['아이템'])}</div>
    </a>`;
  }).join('');

  const hasMvp = gs.some(x => x.g.lanes);
  return `
    <div class="card head">
      ${rs.length ? champ(mostChamp(rs)[0][0], 'l') : `<span class="ic l txt">${esc(String(id).slice(0, 2))}</span>`}
      <div><h1>${rid(id, false)}</h1>
        <div class="muted num">${n}판 · ${record(gs)}${rs.length ? ` · KDA ${kdaRatio(rs)}` : ''}${hasMvp ? ` · MVP ${mvp} · ACE ${ace}` : ''}</div>
        <div class="row small" style="margin-top:6px;gap:8px"><span class="muted">최근 10판</span>${formChips(gs, 10)}</div>
        ${accounts.length ? `<div class="muted small">계정: ${accounts.map(a => esc(a)).join(', ')}</div>` : ''}</div>
      <div class="rate"><div class="muted small">승률</div><b>${pct(wins(gs) / n)}</b></div>
    </div>

    <div class="cols">
    <aside class="aside">
      <div class="card"><h2>라인</h2><div class="lanegrid">${lanes}</div></div>
      ${rs.length ? `<div class="card"><h2>챔피언 <span class="small">${mostChamp(rs).length}개</span></h2><ul class="clist">${champs}</ul></div>` : ''}
    </aside>
    <div>
    ${rs.length ? `<h2>내전 평균과 비교 <span class="small">— 상세 기록 ${rs.length}판</span></h2>
    <div class="tiles">
      ${tile('KDA', kdaNum(rs), kdaNum(players), { digits: 2 })}
      ${tile('킬 관여', avg(rs, '킬 관여'), avg(players, '킬 관여'), { ratio: true })}
      ${tile('분당 CS', avg(rs, '분당 CS'), avg(players, '분당 CS'))}
      ${tile('피해 비중', avg(rs, '피해 비중'), avg(players, '피해 비중'), { ratio: true })}
      ${tile('시야 점수', avg(rs, '시야 점수'), avg(players, '시야 점수'))}
      ${tile('15분 골드차', avg(rs, '15분 골드차'), avg(players, '15분 골드차'), { digits: 0 })}
    </div>` : ''}

    <div class="grid2">
      <div><h2>팀원 궁합 <span class="small">— 같은 팀일 때 내 승률</span></h2><div class="scroll"><table>
        <thead><tr><th class="sticky">팀원</th><th class="r">판</th><th>승률</th></tr></thead><tbody>${rel(mate)}</tbody></table></div></div>
      <div><h2>상대 전적 <span class="small">— 상대 팀일 때 내 승률</span></h2><div class="scroll"><table>
        <thead><tr><th class="sticky">상대</th><th class="r">판</th><th>승률</th></tr></thead><tbody>${rel(opp)}</tbody></table></div></div>
    </div>

    ${rs.length ? `<h2>최근 경기 <span class="small">— 상세 기록이 있는 판</span></h2>${recent}
    <p class="muted small">* 라인은 자동 추정값입니다.</p>` : ''}
    </div></div>`;
}

// ---------- 팀 짜기 ----------
// 편성은 rating.js의 buildTeams(고른 승률 모델, 기본은 등급표 MMR). 근거: docs/statistics/06-team-balance.md §9, 07-grade-mmr.md
// 선호 라인은 데이터에 없어서 이 브라우저에 기억한다. 기본값은 남는데 감(아무 라인).
const LANE_KEY = 'njv.lanes';
const picked = new Set(); // 넣은 순서 = 칸 순서
let extraIds = [], teamResult = null, pickQuery = '', sel = null, editId = null, pasteOpen = false;
// 화면에 마지막으로 그린 블루 승률. 다시 그릴 때 이 값에서 새 값까지 막대를 움직인다(통째로 다시 그려서 CSS 전환만으로는 안 움직인다).
let shownP = 0.5;
let lanePrefs = {};
// 각 팀 최선의 포지션: 선호 라인 대신 팀마다 등급이 가장 높아지는 라인으로 세운다. 이 브라우저에 기억
let strongPos = localStorage.getItem('njv.strong') !== '0'; // 기본 켬
try { lanePrefs = JSON.parse(localStorage.getItem(LANE_KEY)) ?? {}; } catch {}

const short = id => String(id).split('#')[0];
const prefOf = id => lanePrefs[id] ?? ['', ''];
// 누른 순서대로 주, 부. 고른 라인을 다시 누르면 빠지고, 주가 있으면 새 라인이 부를 바꾼다.
function tapLane(id, l) {
  let p = prefOf(id).filter(Boolean);
  p = p.includes(l) ? p.filter(x => x !== l) : [...p.slice(0, 1), l];
  lanePrefs[id] = [p[0] ?? '', p[1] ?? ''];
  try { localStorage.setItem(LANE_KEY, JSON.stringify(lanePrefs)); } catch {}
}
const poolOf = id => ({ id, ...(ratings.get(id) ?? MODEL.fresh), lanes: prefOf(id).filter(Boolean) });
const penOf = (id, lane) => lanePenalty(poolOf(id), lane);
const isFull = () => picked.size === 10;
const pickIds = () => [...[...pg].sort((a, b) => b[1].length - a[1].length).map(([id]) => id), ...extraIds];

// 손으로 자리를 바꾼 뒤 승률과 감점을 다시 계산한다.
function recompute(r) {
  const eff = t => t.map(x => MODEL.atLane(poolOf(x.id), x.lane)); // 그 라인에 섰을 때의 실력(등급표 모델이면 그 라인 등급)
  r.p = predictWin(eff(r.blue), eff(r.red));
  r.penalty = [...r.blue, ...r.red].reduce((s, x) => s + penOf(x.id, x.lane), 0);
}

const laneChips = id => {
  const [a, b] = prefOf(id);
  return `<span class="lchips" role="group" aria-label="${esc(short(id))} 라인">${LANES.map(l =>
    `<button class="lc${a === l ? ' main' : b === l ? ' sub' : ''}" data-act="lane" data-id="${esc(id)}" data-lane="${l}" aria-pressed="${a === l || b === l}">${l}${a === l ? '<sup>주</sup>' : b === l ? '<sup>부</sup>' : ''}</button>`).join('')}</span>`;
};

function meter() {
  const c = Object.fromEntries(LANES.map(l => [l, 0]));
  let any = 0;
  for (const id of picked) { const a = prefOf(id)[0]; a ? c[a]++ : any++; }
  const over = LANES.filter(l => c[l] > 2);
  const note = over.length
    ? `<p class="meter-note warn">${over.map(l => `${l} 주라인 ${c[l]}명`).join(', ')}. 라인마다 한 팀에 1명이라 ${over.reduce((s, l) => s + c[l] - 2, 0)}명은 다른 라인으로 갑니다.</p>`
    : `<p class="meter-note">주라인 기준. 라인마다 2명이면 모두 주라인에 갑니다.${any ? ` 남는데 감 ${any}명.` : ''}</p>`;
  return `<div class="meter">${LANES.map(l => `<div class="${c[l] === 2 ? 'ok' : c[l] > 2 ? 'over' : ''}"><b class="num">${c[l]}</b><small>${l}</small></div>`).join('')}</div>${note}`;
}

// 빈 자리는 한 줄로 접는다. 10칸을 다 그리면 폰에서 이름 칩이 첫 화면 밖으로 밀린다.
function slots() {
  const ids = [...picked], cells = [];
  ids.forEach((id, i) => {
    const [a, b] = prefOf(id), open = editId === id;
    cells.push(`<div class="slot fill${open ? ' edit' : ''}">
      <button class="slot-btn" data-act="edit" data-id="${esc(id)}" aria-expanded="${open}" title="${esc(id)} · 눌러서 라인 수정">
        <span class="nm">${esc(short(id))}</span><span class="sl${a ? '' : ' none'}">${a ? `${a}${b ? `·${b}` : ''}` : '남는데 감'}</span></button>
      <button class="x" data-act="pick" data-id="${esc(id)}" aria-label="${esc(short(id))} 빼기">×</button></div>`);
    // 편집기는 그 줄(2칸) 바로 아래에 붙인다
    if ((i % 2 === 1 || i === ids.length - 1) && ids.slice(i - i % 2, i + 1).includes(editId))
      cells.push(`<div class="editor"><p><b>${esc(short(editId))}</b> 라인. 누른 순서대로 주, 부. 다시 누르면 빠집니다.</p>${laneChips(editId)}</div>`);
  });
  if (ids.length < 10) cells.push(`<div class="slot rest">빈 자리 ${10 - ids.length}칸 · 이름을 누르면 채워집니다</div>`);
  return `<div class="slots">${cells.join('')}</div>`;
}

const hideBy = id => pickQuery && !String(id).toLowerCase().includes(pickQuery.toLowerCase()) ? ' hidden' : '';
function nameChip(id) {
  const n = pg.get(id)?.length ?? 0;
  return `<button class="pc${hideBy(id)}" data-act="pick" data-id="${esc(id)}" data-name="${esc(String(id).toLowerCase())}" ${isFull() ? 'disabled' : ''} title="${esc(id)}"><span class="t">${esc(short(id))}</span><small class="num">${n ? `${n}판` : '신규'}</small></button>`;
}

const pool = () => `<div class="pool">
  <div class="ptools">
    <input class="input" id="pickq" type="search" placeholder="이름 검색" value="${esc(pickQuery)}" autocomplete="off" aria-label="이름 검색">
    <button class="btn ghost" data-act="last">지난 경기 10명</button>
    <button class="btn ghost" data-act="paste" aria-expanded="${pasteOpen}">명단 붙여넣기</button>
    ${picked.size ? '<button class="btn ghost" data-act="clear">비우기</button>' : ''}
  </div>
  ${pasteOpen ? `<div class="paste"><textarea class="input" id="pasteBox" placeholder="디스코드 참가자 명단을 그대로 붙여 넣으세요. 이름이 들어 있으면 찾아 고릅니다." aria-label="참가자 명단"></textarea>
    <button class="btn" data-act="pasteGo">찾아서 고르기</button></div>` : ''}
  <div class="chips">${pickIds().filter(id => !picked.has(id)).map(nameChip).join('')}</div>
  <div class="row add-id">
    <input class="input" id="newId" placeholder="새 인원 라이엇 ID (이름#태그)" autocomplete="off" aria-label="새 인원 라이엇 ID">
    <button class="btn ghost" data-act="add">추가</button>
  </div></div>`;

const dots = () => `<div class="dots" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => `<i class="${i < picked.size ? 'on' : ''}"></i>`).join('')}</div>`;
const dock = (left, right) => `<div class="dock"><div class="grow">${left}</div>${right}</div>`;

const tagOf = (id, lane) => { const p = penOf(id, lane); return p ? `<span class="tag ${p === MODEL.sub ? 'sub' : 'off'}">${p === MODEL.sub ? '부라인' : '선호 밖'}</span>` : ''; };
function summary(r) {
  const all = [...r.blue, ...r.red];
  const sub = all.filter(x => penOf(x.id, x.lane) === MODEL.sub).length, off = all.filter(x => penOf(x.id, x.lane) === MODEL.off).length;
  return !sub && !off ? '10명 모두 원하는 라인' : [sub && `부라인 ${sub}명`, off && `선호 밖 ${off}명`].filter(Boolean).join(' · ');
}

// buildTeams가 팀을 라인 순으로 정렬해 주므로 i번째 = LANES[i]. 자리를 바꿔도 라인은 그대로, 사람만 바뀐다.
function mirror(r) {
  const who = (side, i) => {
    const x = r[side][i], on = sel?.side === side && sel.i === i;
    return `<button class="mwho ${side === 'blue' ? 'b' : 'r'}${on ? ' sel' : ''}" data-act="swap" data-side="${side}" data-i="${i}" aria-pressed="${on}" title="${esc(x.id)}"><span class="nm">${esc(short(x.id))}</span>${tagOf(x.id, x.lane)}</button>`;
  };
  return `<div class="mhead">${sideTag('블루')}<span></span>${sideTag('레드')}</div>
    <div class="mirror">${LANES.map((l, i) => `<div class="mrow">${who('blue', i)}<span class="mln">${l}</span>${who('red', i)}</div>`).join('')}</div>`;
}

// 승률 모델 고르기(rating.js의 MODELS). 바꾸면 지금 짠 팀은 그대로 두고 승률만 그 모델로 다시 계산한다.
const modelPick = () => `<label class="muted small">승률 모델 <select id="model" title="${esc(MODEL.desc)}">${Object.values(MODELS).map(m =>
  `<option value="${m.name}"${m === MODEL ? ' selected' : ''} title="${esc(m.desc)}">${esc(m.label)}</option>`).join('')}</select></label>`;

function buildView() {
  const notice = games.length < 30 ? `<p class="notice">경기가 ${games.length}판뿐이라 예측 정확도가 낮습니다. 지금은 무작위로 나누는 것과 큰 차이가 없습니다.</p>` : '';
  const foot = `<p class="muted small">선호 라인은 이 브라우저에만 저장됩니다. 기본값은 "남는데 감"입니다.
    "다시 짜기"는 비슷하게 균형 잡힌 조합 중 다른 것을 고릅니다.</p>`;
  if (teamResult) {
    const r = teamResult;
    return `<div class="tb-narrow">
      ${pageHead('팀 짜기', sel ? '바꿀 상대를 누르세요. 같은 사람을 다시 누르면 취소됩니다.' : '두 사람을 차례로 누르면 자리를 바꿉니다. 예상 승률이 바로 다시 계산됩니다.', modelPick())}
      ${notice}
      <section class="card tb-result" id="res">
        <div class="vs"><b class="l blue num">${pct(shownP)}</b><div class="track"><span class="b" style="width:${shownP * 100}%"></span><span class="r" style="flex:1"></span></div><b class="red num">${pct(1 - shownP)}</b></div>
        <div class="tb-sum">예상 승률(${esc(MODEL.label)}) · ${r.strong ? '최선 포지션 · ' : ''}${summary(r)}</div>
        ${mirror(r)}
      </section>
      ${foot}</div>
      ${dock('<div class="row tb-acts"><button class="btn ghost" data-act="unbuild">고치기</button><button class="btn ghost" data-act="build">다시 짜기</button></div>',
        '<button class="btn" data-act="copy">디스코드용 복사</button>')}`;
  }
  return `
    ${pageHead('팀 짜기', '이름을 누르면 "오늘 10명" 칸에 들어갑니다. 칸을 누르면 라인을 고칩니다. 짠 뒤에는 자리를 직접 바꿀 수 있습니다.', modelPick())}
    ${notice}
    <div class="cboard">
      <div class="cside"><section class="card"><h2>오늘 10명 <span class="num muted small">${picked.size}/10</span></h2>${slots()}
        <div class="tb-meter">${meter()}</div>
        <button class="tb-opt" data-act="strong" role="switch" aria-checked="${strongPos}"><span class="box" aria-hidden="true">${strongPos ? '✓' : ''}</span>
          <span><b>각 팀 최선의 포지션 지정</b><small>선호 라인 대신 팀마다 가장 강해지는 라인으로 세웁니다.</small></span></button></section></div>
      ${pool()}
    </div>
    ${foot}
    ${dock(`<span class="count num">${picked.size}/10</span> <span class="muted small">명 골랐음</span>${dots()}`,
      `<button class="btn" data-act="build" ${isFull() ? '' : 'disabled'}>팀 짜기</button>`)}`;
}

function animateBar() {
  const bar = app.querySelector('.tb-result .track .b');
  if (!bar || !teamResult) return;
  const from = shownP, to = teamResult.p, [bl, rd] = app.querySelectorAll('.tb-result .vs > b');
  shownP = to;
  const show = v => { bl.textContent = pct(v); rd.textContent = pct(1 - v); };
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { bar.style.width = `${to * 100}%`; show(to); return; }
  bar.getBoundingClientRect(); // 시작 너비를 먼저 그려야 전환이 걸린다
  bar.style.width = `${to * 100}%`;
  const t0 = performance.now(), D = 500;
  const step = now => {
    const k = Math.min(1, (now - t0) / D);
    show(from + (to - from) * (1 - (1 - k) ** 3)); // CSS 쪽 cubic-bezier(.33,1,.68,1)과 같은 감속
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove('show'), 1600);
}

// 첫 화면(주소 없음)이 팀 짜기다. #/build는 예전 링크.
const onBuild = () => ['', '#', '#/', '#/build'].includes(location.hash);
app.addEventListener('click', e => {
  const b = onBuild() && e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  const reset = () => { teamResult = null; sel = null; shownP = 0.5; };
  if (act === 'pick') {
    if (picked.has(id)) { picked.delete(id); if (editId === id) editId = null; }
    else if (!isFull()) picked.add(id);
    reset();
  } else if (act === 'lane') { tapLane(id, b.dataset.lane); reset(); }
  else if (act === 'strong') { strongPos = !strongPos; try { localStorage.setItem('njv.strong', strongPos ? '1' : '0'); } catch {} reset(); }
  else if (act === 'edit') editId = editId === id ? null : id;
  else if (act === 'clear') { picked.clear(); editId = null; reset(); }
  else if (act === 'last') {
    const m = matches.at(-1);
    picked.clear(); editId = null; reset();
    for (const x of [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]) picked.add(x);
    toast('지난 경기 10명을 골랐습니다');
  } else if (act === 'paste') pasteOpen = !pasteOpen;
  else if (act === 'pasteGo') {
    const text = idKey(document.getElementById('pasteBox').value);
    let hit = 0;
    for (const x of pickIds()) if (!picked.has(x) && !isFull() && text.includes(idKey(short(x)))) { picked.add(x); hit++; }
    pasteOpen = false; reset();
    toast(hit ? `${hit}명을 찾아 골랐습니다` : '찾은 이름이 없습니다');
  } else if (act === 'add') {
    const v = document.getElementById('newId').value.trim();
    if (v && !extraIds.includes(v) && !pg.has(v)) extraIds.push(v);
  } else if (act === 'build') {
    teamResult = { ...buildTeams([...picked].map(poolOf), Math.random, MODEL, { strong: strongPos }), strong: strongPos }; sel = null; editId = null;
    app.innerHTML = buildView();
    animateBar();
    document.getElementById('res').scrollIntoView({ block: 'start' });
    return;
  } else if (act === 'unbuild') reset();
  else if (act === 'copy') {
    const r = teamResult, line = t => LANES.map(l => `${l} ${short(t.find(x => x.lane === l).id)}`).join(' / ');
    const text = `[내전 팀] 예상 승률 블루 ${pct(r.p)} : ${pct(1 - r.p)} 레드\n블루  ${line(r.blue)}\n레드  ${line(r.red)}`;
    (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast('복사했습니다. 디스코드에 붙여 넣으세요'), () => toast('복사하지 못했습니다'));
    return;
  } else if (act === 'swap') {
    const cur = { side: b.dataset.side, i: +b.dataset.i };
    if (!sel) sel = cur;
    else if (sel.side === cur.side && sel.i === cur.i) sel = null;
    else {
      const A = teamResult[sel.side][sel.i], B = teamResult[cur.side][cur.i];
      [A.id, B.id] = [B.id, A.id];
      recompute(teamResult); sel = null;
    }
  } else return;
  const y = scrollY;
  app.innerHTML = buildView();
  animateBar();
  scrollTo(0, y);
});
app.addEventListener('input', e => {
  if (e.target.id !== 'pickq') return;
  pickQuery = e.target.value.trim();
  for (const el of app.querySelectorAll('.chips [data-name]')) el.classList.toggle('hidden', !!pickQuery && !el.dataset.name.includes(pickQuery.toLowerCase()));
});

// ---------- 테마 ----------
const themeBtn = document.getElementById('theme');
const isLight = () => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')) === 'light';
function syncThemeBtn() {
  themeBtn.textContent = isLight() ? '☾' : '☀';
  themeBtn.setAttribute('aria-label', isLight() ? '다크 모드로 바꾸기' : '라이트 모드로 바꾸기');
}
themeBtn.addEventListener('click', () => {
  const t = isLight() ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('njv.theme', t); } catch {}
  syncThemeBtn();
  if (chart) { chart.destroy(); drawGold(goldData); } // 그래프 색은 그릴 때 토큰을 읽는다
});
syncThemeBtn();

// ---------- 라우팅 ----------
function route() {
  chart?.destroy();
  chart = null;
  const [, page, arg] = location.hash.split('/');
  const id = arg && decodeURIComponent(arg);
  app.innerHTML = page === 'm' ? matchDetail(id) : page === 'p' ? playerDetail(id) : page === 'players' ? playerList()
    : page === 'matches' ? matchList() : buildView();
  const section = page === 'p' || page === 'players' ? 'players' : page === 'm' || page === 'matches' ? 'matches' : '';
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', a.dataset.nav === section);
  scrollTo(0, 0);
}

// 선수 탭 '이름' 열(실명, 원치 않으면 본인 별명)로 라이엇ID → 사람을 묶는다(다계정·닉변). 비어 있으면 라이엇ID 그대로.
// 이름이 같은 두 사람은 한 사람으로 묶이므로, 겹치면 시트에서 이름을 구분해 적는다.
function personMap(p) {
  const nick = new Map(p.filter(r => r['이름'] != null && String(r['이름']).trim()).map(r => [idKey(r['라이엇ID']), String(r['이름']).trim()]));
  return id => id == null ? id : nick.get(idKey(id)) ?? id;
}

const HISTORY_IDS = [...TEAM_LANES.flatMap(l => [`승리 ${l}`, `패배 ${l}`]), 'MVP', 'ACE'];
const teamOf = (m, k) => m[k].split(', ').map(personOf).join(', ');

function buildPersonGames() {
  const rowOf = new Map(players.map(r => [`${r.game_id}|${r['인원']}`, r]));
  pg = new Map();
  for (const g of games) {
    const b = g['블루 팀'].split(', '), r = g['레드 팀'].split(', ');
    for (const [team, opp, side] of [[b, r, '블루'], [r, b, '레드']]) team.forEach((id, i) => {
      const won = g['승리 진영'] === side, k = g.lineup?.[won ? 0 : 1]?.indexOf(id) ?? -1;
      const lane = g.lanes ? TEAM_LANES[i] : k >= 0 ? TEAM_LANES[k] : rowOf.get(`${g.game_id}|${id}`)?.['라인'] ?? null;
      pg.set(id, [...(pg.get(id) ?? []), { g, '승패': won ? '승' : '패', team, opp, lane }]);
    });
  }
}

const optional = url => fetch(url).then(r => r.ok ? r.json() : []).catch(() => []);
Promise.all([
  Promise.all([...['matches', 'players'].map(n => fetch(`data/${n}.json`).then(r => r.json())), optional('data/history.json'), optional('data/grades.json')]),
  loadIcons(),
]).then(([[m, p, h, gr]]) => {
  personOf = personMap(p);
  players = p.map(r => ({ ...r, '인원': personOf(r['라이엇ID']) }));
  matches = m.map(x => ({ ...x, '블루 팀': teamOf(x, '블루 팀'), '레드 팀': teamOf(x, '레드 팀') }));
  historyRows = h.map(x => ({ ...x, ...Object.fromEntries(HISTORY_IDS.map(k => [k, personOf(x[k])])) }));
  games = allGames(matches, historyRows, players);
  buildPersonGames();
  rateOpts = { history: historyRows, players, grades: gr };
  ratings = rateAll(matches, rateOpts);
  updatedAt = m.reduce((t, x) => String(x['기록 시각'] ?? '') > t ? String(x['기록 시각']) : t, '');
  document.getElementById('updated').textContent = `데이터 갱신 ${updatedAt || '-'} · 전체 ${games.length}판(상세 기록 ${matches.length}판) · 챔피언·아이템 이미지는 Riot Data Dragon`;
  app.removeAttribute('aria-busy'); route(); addEventListener('hashchange', route); })
  .catch(e => { app.innerHTML = `<p>데이터를 불러오지 못했습니다: ${esc(e.message)}</p>`; });

// 화면 설계: docs/design/README.md
const DD = 'https://ddragon.leagueoflegends.com';
const LANES = ['탑', '정글', '미드', '원딜', '서폿'];
const MINUTES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const MIN_STABLE = 3; // 이 판 수 미만은 리더보드에서 흐리게. 표본이 작으면 승률이 크게 흔들린다.
const app = document.getElementById('app');
let matches = [], players = [], historyRows = [], chart = null, icons = null, ratings = new Map(), rankNow = new Map(), rankPrev = new Map();
// 사람 단위. games: allGames(matches, history), pg: 인원 → [{ g, 승패, team, opp, lane }] (과거 기록 포함)
let games = [], pg = new Map(), personOf = id => id;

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

const pageHead = (title, meta, tools = '') =>
  `<div class="page-head"><div><h1>${title}</h1>${meta ? `<div class="meta">${meta}</div>` : ''}</div>${tools ? `<div class="tools">${tools}</div>` : ''}</div>`;
const dayLabel = iso => { const d = new Date(`${iso}T00:00`); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`; };
// 최근 n판 승/패 글자 칩. 왼쪽이 오래된 판, 오른쪽이 최근 판.
const formChips = (gs, n = 5) => `<span class="form" title="최근 ${Math.min(n, gs.length)}판 · 왼쪽이 오래된 판">${gs.slice(-n).map(x => x['승패'] === '승' ? '<b class="w">승</b>' : '<b class="l">패</b>').join('')}</span>`;
let updatedAt = '';

// rating.js의 rateAll 결과 표기: "A · 31.2", "배치 중 (6/10) · 12.3", 휴면이면 "(휴면)". 근거: docs/statistics/05-tier-cutoff.md §3
function tierBadge(r) {
  if (!r) return '<span class="muted">-</span>';
  const tier = r.provisional
    ? `<span class="place" title="배치 중: ${MIN_GAMES}판을 채우고 실력 구간(σ)이 충분히 좁아지면 티어 확정"><span class="bar"><i style="width:${Math.min(r.games / MIN_GAMES, 1) * 100}%"></i></span>${r.games < MIN_GAMES ? `배치 ${r.games}/${MIN_GAMES}` : '구간 넓음'}</span>`
    : r.tier ? `<b class="tier" data-heat="${heatOf(r)}">${r.tier}</b>` : '';
  return `${tier}${r.dormant ? ' <span class="muted small">(휴면)</span>' : ''} <span class="muted small num">${tier ? '· ' : ''}${r.score.toFixed(1)}</span>`;
}

// 티어 → 열 지도 단계(1이 최상). 3단계 티어는 1·3·5만 쓴다. 배치 중이면 색 없음.
const HEAT = { S: 1, A: 2, B: 3, C: 4, D: 5, 상: 1, 중: 3, 하: 5 };
const heatOf = r => r && !r.provisional && r.tier ? HEAT[r.tier] : '';
const ranksOf = R => new Map([...R].sort((a, b) => b[1].score - a[1].score).map(([id], i) => [id, i + 1]));

// 마지막 경기일 전 레이팅 순위와 비교한 변동.
function rankChip(id) {
  const now = rankNow.get(id), prev = rankPrev.get(id);
  if (now == null) return '';
  if (prev == null) return '<span class="chip new">NEW</span>';
  const d = prev - now;
  return d > 0 ? `<span class="chip up">▲ ${d}</span>` : d < 0 ? `<span class="chip down">▼ ${-d}</span>` : '<span class="chip same">–</span>';
}

// μ ± 2σ 구간을 전원 공통 축 위에 작게 그린다.
function scoreRange(r) {
  const all = [...ratings.values()];
  const lo = Math.min(...all.map(x => x.mu - 2 * x.sigma)), hi = Math.max(...all.map(x => x.mu + 2 * x.sigma));
  const x = v => `${((v - lo) / (hi - lo) * 100).toFixed(1)}%`;
  return `<span class="ci" title="μ ± 2σ: ${(r.mu - 2 * r.sigma).toFixed(1)} ~ ${(r.mu + 2 * r.sigma).toFixed(1)}"><i style="left:${x(r.mu - 2 * r.sigma)};right:calc(100% - ${x(r.mu + 2 * r.sigma)})"></i><s style="left:${x(r.mu)}"></s></span>`;
}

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
  return `<div class="row" style="gap:8px"><b class="num" style="width:3em;text-align:right">${pct(r)}</b>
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
    ${pageHead(`${dayLabel(m['날짜'])} ${esc(m['시작 시각'])}`, `<span class="num">${m['게임 시간(분)']}분</span> · 패치 ${m['패치']} · <a href="#">경기 목록으로</a>`)}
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
let sortKey = 'score', minGames = 1;

// 정렬 키 → [헤더, 값]. 동점이면 판 수, 승률 순.
const COLS = {
  games: ['판', s => s.games], score: ['티어 · 점수', s => s.score], rate: ['승률', s => s.rate], kda: ['KDA', s => s.kda],
  kp: ['킬 관여', s => s.kp ?? -1], cspm: ['분당 CS', s => s.cspm ?? -1], dmg: ['피해 비중', s => s.dmg ?? -1],
};

const laneCounts = gs => LANES.map(l => [l, gs.filter(x => x.lane === l).length]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);

// 판·승률·라인은 과거 기록까지 합친 pg에서, KDA 같은 상세 수치는 players.json(상세 기록이 있는 판)에서.
function playerStats() {
  return [...pg].map(([id, gs]) => {
    const rs = players.filter(r => r['인원'] === id), n = rs.length;
    return {
      id, rows: rs, gs, games: gs.length, rate: wins(gs) / gs.length, kda: n ? kdaNum(rs) ?? 99 : -1,
      rating: ratings.get(id), score: ratings.get(id)?.score ?? -Infinity,
      avgKda: n ? ['킬', '데스', '어시'].map(k => (sum(rs, k) / n).toFixed(1)).join('/') : '',
      kp: avg(rs, '킬 관여'), cspm: avg(rs, '분당 CS'), dmg: avg(rs, '피해 비중'),
      lanes: laneCounts(gs).slice(0, 3).map(([l, c]) => `<span>${l} ${c}</span>`).join(''),
      most: mostChamp(rs).slice(0, 3).map(([c]) => champ(c)).join(''),
    };
  });
}

function boardTable() {
  const rows = playerStats().filter(s => s.games >= minGames)
    .sort((a, b) => COLS[sortKey][1](b) - COLS[sortKey][1](a) || b.games - a.games || b.rate - a.rate);
  // opt: 좁은 화면에서 숨기는 열. 순위·인원·티어/점수·승률만 남는다.
  const th = (k, cls = 'r') => `<th class="${cls}" ${sortKey === k ? 'aria-sort="descending"' : ''}><button class="sortbtn" data-k="${k}">${COLS[k][0]}</button></th>`;
  const td = (k, cls, html) => `<td class="${cls}${sortKey === k ? ' sorted' : ''}">${html}</td>`;
  const body = rows.map(s => { const tier = `${tierBadge(s.rating)}${s.rating ? scoreRange(s.rating) : ''}`; return `<tr class="${s.games < MIN_STABLE ? 'dim' : ''}" data-heat="${heatOf(s.rating)}">
    <td class="r rk"><b>${rankNow.get(s.id) ?? '-'}</b><span class="opt">${rankChip(s.id)}</span></td>
    <td class="sticky">${rid(s.id)}<div class="lanes">${s.lanes}</div><div class="m-tier">${tier}</div></td>
    ${td('games', 'r opt', s.games)}
    ${td('score', 'opt', tier)}
    ${td('rate', 'r', winCell(s.gs))}
    <td class="opt">${formChips(s.gs)}</td>
    ${td('kda', 'r opt', s.rows.length ? `<b>${kdaRatio(s.rows)}</b><div class="muted small">${s.avgKda}</div>` : '<span class="muted">-</span>')}
    ${td('kp', 'r opt', pct(s.kp))}
    ${td('cspm', 'r opt', s.cspm?.toFixed(1) ?? '-')}
    ${td('dmg', 'r opt', pct(s.dmg))}
    <td class="opt"><span class="most">${s.most}</span></td></tr>`; }).join('');
  return `<table>
    <thead><tr><th class="r">#<span class="opt"> · 변동</span></th><th class="sticky">인원</th>${th('games', 'r opt')}${th('score', 'opt')}${th('rate')}<th class="opt">최근 5판</th>${th('kda', 'r opt')}${th('kp', 'r opt')}${th('cspm', 'r opt')}${th('dmg', 'r opt')}
      <th class="opt">모스트</th></tr></thead><tbody>${body}</tbody></table>`;
}

function playerList() {
  const opt = n => `<option value="${n}" ${minGames === n ? 'selected' : ''}>${n}판</option>`;
  const all = [...ratings.values()], fixed = all.filter(r => !r.provisional);
  // 티어 경계: 확정 인원 중 각 티어의 최저 점수
  const cuts = [...groupBy(fixed.filter(r => r.tier), 'tier')].map(([t, rs]) => [t, Math.min(...rs.map(r => r.score))]).sort((a, b) => b[1] - a[1]);
  const stat = (k, v, d = '') => `<div class="card${k.startsWith('티어 경계') ? ' wide' : ''}"><div class="k">${k}</div><div class="v num">${v}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;
  return `
    ${pageHead(`인원 <span class="small">${pg.size}명</span>`, `레이팅 점수(μ − 3σ) 순 · 과거 기록 포함 ${games.length}판 기준`,
      `<label class="muted small">최소 판 수 <select id="min">${[1, 3, 5].map(opt).join('')}</select></label>`)}
    <div class="stats">
      ${stat('티어 확정', `${fixed.length}명`, `배치 중 ${all.length - fixed.length}명 · ${MIN_GAMES}판부터 확정`)}
      ${stat('티어 경계 <span class="small">— 각 티어의 최저 점수</span>', cuts.length ? cuts.map(([t, v]) => `<b class="tier" data-heat="${HEAT[t]}">${t}</b> ${v.toFixed(1)}`).join(' · ') : '-', cuts.length ? '' : '확정 인원이 적어 아직 없음')}
      ${stat('경기', `${games.length}판`, `상세 기록 ${matches.length}판`)}
    </div>
    <div class="scroll" id="board">${boardTable()}</div>
    <p class="muted small">${MIN_STABLE}판 미만은 흐리게 표시합니다. 판 수가 적으면 승률이 크게 흔들립니다. 머리글을 누르면 정렬합니다. 좁은 화면에서는 핵심 열만 보이고, 나머지는 인원 상세에 있습니다.</p>`;
}

app.addEventListener('click', e => {
  const k = e.target.closest('#board [data-k]')?.dataset.k;
  if (k) { sortKey = k; document.getElementById('board').innerHTML = boardTable(); document.querySelector(`#board [data-k="${k}"]`)?.focus(); }
});
app.addEventListener('change', e => {
  if (e.target.id === 'min') { minGames = +e.target.value; document.getElementById('board').innerHTML = boardTable(); }
});

// ---------- 인원 상세 ----------
function playerDetail(id) {
  const rs = players.filter(r => r['인원'] === id), gs = pg.get(id) ?? [];
  if (!gs.length) return '<p>인원을 찾을 수 없습니다.</p>';
  const n = gs.length;
  const accounts = [...new Set(rs.map(r => r['라이엇ID']))].filter(a => a !== id);
  const mvp = gs.filter(x => x.g.mvp === id).length, ace = gs.filter(x => x.g.ace === id).length;

  // 내전 평균 대비. ratio=true면 0~1 값이라 %p로 비교한다.
  const tile = (label, mine, all, { ratio = false, digits = 1 } = {}) => {
    const show = v => v == null ? '-' : ratio ? pct(v) : v.toFixed(digits);
    const diff = mine == null || all == null ? null : (mine - all) * (ratio ? 100 : 1);
    const d = diff == null ? '' : `<span class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(1)}${ratio ? '%p' : ''}</span>`;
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

  // μ ± 2σ 구간을 전원 공통 축 위에 그린다. 흐린 눈금은 다른 사람들의 μ.
  const me = ratings.get(id), all = [...ratings.values()];
  let range = '';
  if (me) {
    const lo = Math.min(...all.map(r => r.mu - 2 * r.sigma)), hi = Math.max(...all.map(r => r.mu + 2 * r.sigma));
    const x = v => `${(v - lo) / (hi - lo) * 100}%`;
    range = `<div class="card">
      <h2>레이팅</h2>
      <div class="row small" style="justify-content:space-between"><span class="muted">실력 추정 구간 (μ ± 2σ)</span>
        <span class="num">${(me.mu - 2 * me.sigma).toFixed(1)} ~ ${(me.mu + 2 * me.sigma).toFixed(1)}</span></div>
      <div class="range">${all.filter(r => r !== me).map(r => `<s style="left:${x(r.mu)}"></s>`).join('')}
        <i style="left:${x(me.mu - 2 * me.sigma)};width:calc(${x(me.mu + 2 * me.sigma)} - ${x(me.mu - 2 * me.sigma)})"></i><b style="left:${x(me.mu)}"></b></div>
      <div class="muted small" title="판이 쌓일수록 구간이 좁아집니다. 작은 눈금은 다른 인원의 μ입니다.">μ ${me.mu.toFixed(1)} · σ ${me.sigma.toFixed(1)} · 눈금은 다른 인원</div>
      <div class="muted small" style="margin-top:12px">판별 점수 변화 (μ − 3σ)</div>
      ${scoreSpark(id)}</div>`;
  }

  const hasMvp = gs.some(x => x.g.lanes);
  return `
    <div class="card head">
      ${rs.length ? champ(mostChamp(rs)[0][0], 'l') : `<span class="ic l txt">${esc(String(id).slice(0, 2))}</span>`}
      <div><h1>${rid(id, false)}</h1>
        <div class="muted num">${n}판 · ${record(gs)}${rs.length ? ` · KDA ${kdaRatio(rs)}` : ''}${hasMvp ? ` · MVP ${mvp} · ACE ${ace}` : ''}</div>
        <div class="row small" style="margin-top:6px;gap:8px"><span class="muted">최근 10판</span>${formChips(gs, 10)}</div>
        ${accounts.length ? `<div class="muted small">계정: ${accounts.map(a => esc(a)).join(', ')}</div>` : ''}
        <div class="row" style="margin-top:6px;gap:8px">${rankNow.has(id) ? `<span class="small">레이팅 <b>${rankNow.get(id)}위</b> / ${rankNow.size}</span> ${rankChip(id)}` : ''} <span>${tierBadge(me)}</span></div></div>
      <div class="rate"><div class="muted small">승률</div><b>${pct(wins(gs) / n)}</b></div>
    </div>

    <div class="cols">
    <aside class="aside">
      ${range}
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

// 경기마다 그 직후의 점수. replay의 onGame은 갱신 직전 값을 주므로 한 판씩 밀고 마지막에 현재 값을 붙인다.
function scoreSpark(id) {
  const before = [];
  replay(games, {}, (m, blue, red) => {
    const k = [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')].indexOf(id);
    if (k >= 0) before.push([...blue, ...red][k]);
  });
  const pts = [...before.slice(1), ratings.get(id)].map(r => r.mu - Z * r.sigma);
  const W = 284, H = 90, pad = 12, lo = Math.min(0, ...pts), hi = Math.max(1, ...pts);
  const X = i => pad + i * (W - 2 * pad) / Math.max(pts.length - 1, 1), Y = v => H - 16 - (v - lo) / (hi - lo) * (H - 30);
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="판별 점수 ${pts.map(v => v.toFixed(1)).join(', ')}">
    <line class="gl" x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}"/>
    <path class="ar" d="${d}L${X(pts.length - 1)},${Y(0)}L${X(0)},${Y(0)}Z"/><path class="ln" d="${d}"/>
    ${pts.length > 40 ? '' : pts.map((v, i) => `<circle class="dt" cx="${X(i)}" cy="${Y(v)}" r="3"><title>${i + 1}판째 ${v.toFixed(1)}</title></circle>`).join('')}
    <text x="${pad}" y="${H - 2}">1판</text><text x="${W - pad}" y="${H - 2}" text-anchor="end">${pts.length}판</text></svg>`;
}

// ---------- 팀 짜기 ----------
// 편성은 rating.js의 buildTeams(μ, σ 기준). 순위표 점수(μ − 3σ)는 쓰지 않는다. 근거: docs/statistics/06-team-balance.md
// 선호 라인은 데이터에 없어서 이 브라우저에 기억한다. 기본값은 가장 많이 한 라인(자동 추정).
const LANE_KEY = 'njv.lanes';
const picked = new Set();
let extraIds = [], teamResult = null, pickQuery = '';
let lanePrefs = {};
try { lanePrefs = JSON.parse(localStorage.getItem(LANE_KEY)) ?? {}; } catch {}

function prefOf(id) {
  if (lanePrefs[id]) return lanePrefs[id];
  return [laneCounts(pg.get(id) ?? [])[0]?.[0] ?? '', ''];
}

function setPref(id, which, lane) {
  const p = [...prefOf(id)];
  p[which] = lane;
  if (p[0] === p[1]) p[1 - which] = '';
  lanePrefs[id] = p;
  try { localStorage.setItem(LANE_KEY, JSON.stringify(lanePrefs)); } catch {}
}

const poolOf = id => ({ id, ...(ratings.get(id) ?? { mu: MU, sigma: SIGMA }), lanes: prefOf(id).filter(Boolean) });

function laneSelect(id, which) {
  const cur = prefOf(id)[which];
  return `<select data-pref="${which}" data-id="${esc(id)}" aria-label="${which ? '부라인' : '주라인'}">
    <option value="">${which ? '없음' : '상관없음'}</option>${LANES.map(l => `<option ${cur === l ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}

function teamCard(team, s) {
  const rows = team.map(({ id, lane }) => {
    const p = poolOf(id), pen = lanePenalty(p, lane);
    const note = pen === 0 ? '' : `<span class="tag ${pen === SUB_PENALTY ? 'sub' : 'off'}">${pen === SUB_PENALTY ? '부라인' : '선호 밖'}</span>`;
    return `<tr><td>${esc(lane)}</td><td>${rid(id)} ${note}</td><td class="r muted small">μ ${p.mu.toFixed(1)}</td></tr>`;
  }).join('');
  return `<div class="card team-card stripe side-${s === '블루' ? 'blue' : 'red'}"><h3>${sideTag(s)}</h3><table><tbody>${rows}</tbody></table></div>`;
}

function buildView() {
  const ids = [...[...pg].sort((a, b) => b[1].length - a[1].length).map(([id]) => id), ...extraIds];
  const full = picked.size === 10;
  const rows = ids.map(id => {
    const n = pg.get(id)?.length ?? 0, on = picked.has(id);
    const hide = pickQuery && !String(id).toLowerCase().includes(pickQuery.toLowerCase());
    return `<tr class="${on ? 'picked' : ''}${hide ? ' hidden' : ''}" data-name="${esc(String(id).toLowerCase())}">
      <td><label class="check"><input type="checkbox" data-pick="${esc(id)}" ${on ? 'checked' : ''} ${!on && full ? 'disabled' : ''} aria-label="${esc(id)} 선택"></label></td>
      <td class="sticky">${rid(id)}</td><td class="r">${n ? `${n}판` : '<span class="muted">신규</span>'}</td>
      <td>${laneSelect(id, 0)}</td><td>${laneSelect(id, 1)}</td></tr>`;
  }).join('');

  let result = '';
  if (teamResult) {
    const { blue, red, p, penalty } = teamResult;
    result = `<section class="card build-result">
      <div class="vs"><b class="l blue num">${pct(p)}</b>
        <div class="track"><span class="b" style="width:${p * 100}%"></span><span class="r" style="flex:1"></span></div>
        <b class="red num">${pct(1 - p)}</b></div>
      <div class="muted small" style="text-align:center;margin:4px 0 12px">예상 승률 · ${penalty ? `라인 감점 ${penalty}점(부라인·선호 밖 배정 포함)` : '전원 주라인 배정'}</div>
      <div class="grid2">${teamCard(blue, '블루')}${teamCard(red, '레드')}</div>
    </section>`;
  }

  return `
    ${pageHead(`팀 짜기 <span class="small num">${picked.size}/10명</span>`, '10명을 고르고 주·부라인을 정하면 예상 승률이 50%에 가까운 5:5를 찾습니다',
      `<button class="btn ghost" data-act="clear" ${picked.size ? '' : 'disabled'}>선택 해제</button>
      <button class="btn" data-act="build" ${full ? '' : 'disabled'}>${teamResult ? '다시 짜기' : '팀 짜기'}</button>`)}
    ${games.length < 30 ? `<p class="notice">경기가 ${games.length}판뿐이라 예측 정확도가 낮습니다. 지금은 무작위로 나누는 것과 큰 차이가 없습니다.</p>` : ''}
    ${result}
    <div class="pick-tools">
      <input class="input" id="pickq" type="search" placeholder="인원 검색" value="${esc(pickQuery)}" autocomplete="off" aria-label="인원 검색">
      <button class="btn ghost" data-act="last">지난 경기 10명</button>
    </div>
    <div class="scroll"><table class="picklist">
      <thead><tr><th><span class="small">선택</span></th><th class="sticky">인원</th><th class="r">판</th><th>주라인</th><th>부라인</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <div class="row" style="margin-top:var(--s3)">
      <input class="input" id="newId" placeholder="새 인원 라이엇 ID (이름#태그)" autocomplete="off" style="flex:1;max-width:320px">
      <button class="btn ghost" data-act="add">추가</button>
    </div>
    <p class="muted small">선호 라인은 이 브라우저에만 저장됩니다. 기본값은 경기 기록에서 가장 많이 한 라인(자동 추정)입니다.
      "다시 짜기"는 비슷하게 균형 잡힌 조합 중 다른 것을 고릅니다.</p>`;
}

const onBuild = () => location.hash === '#/build';
app.addEventListener('click', e => {
  const act = onBuild() && e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  if (act === 'build') teamResult = buildTeams([...picked].map(poolOf));
  if (act === 'clear') { picked.clear(); teamResult = null; }
  if (act === 'last') {
    const m = matches.at(-1);
    picked.clear(); teamResult = null;
    for (const id of [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]) picked.add(id);
  }
  if (act === 'add') {
    const id = document.getElementById('newId').value.trim();
    if (id && !extraIds.includes(id) && !pg.has(id)) extraIds.push(id);
  }
  app.innerHTML = buildView();
});
app.addEventListener('input', e => {
  if (e.target.id !== 'pickq') return;
  pickQuery = e.target.value.trim();
  for (const tr of document.querySelectorAll('.picklist tbody tr')) tr.classList.toggle('hidden', !!pickQuery && !tr.dataset.name.includes(pickQuery.toLowerCase()));
});
app.addEventListener('change', e => {
  if (!onBuild()) return;
  const t = e.target;
  if (t.dataset.pick) { t.checked ? picked.add(t.dataset.pick) : picked.delete(t.dataset.pick); teamResult = null; }
  else if (t.dataset.pref) { setPref(t.dataset.id, +t.dataset.pref, t.value); teamResult = null; }
  else return;
  app.innerHTML = buildView();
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
    : page === 'build' ? buildView() : matchList();
  const section = page === 'p' || page === 'players' ? 'players' : page === 'build' ? 'build' : '';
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
  Promise.all([...['matches', 'players'].map(n => fetch(`data/${n}.json`).then(r => r.json())), optional('data/history.json')]),
  loadIcons(),
]).then(([[m, p, h]]) => {
  personOf = personMap(p);
  players = p.map(r => ({ ...r, '인원': personOf(r['라이엇ID']) }));
  matches = m.map(x => ({ ...x, '블루 팀': teamOf(x, '블루 팀'), '레드 팀': teamOf(x, '레드 팀') }));
  historyRows = h.map(x => ({ ...x, ...Object.fromEntries(HISTORY_IDS.map(k => [k, personOf(x[k])])) }));
  games = allGames(matches, historyRows);
  buildPersonGames();
  ratings = rateAll(matches, { history: historyRows }); rankNow = ranksOf(ratings);
  const lastDay = games.reduce((d, x) => x['날짜'] > d ? x['날짜'] : d, '');
  rankPrev = ranksOf(rateAll(matches.filter(x => x['날짜'] < lastDay), { history: historyRows.filter(x => isoDate(x['날짜']) < lastDay) }));
  updatedAt = m.reduce((t, x) => String(x['기록 시각'] ?? '') > t ? String(x['기록 시각']) : t, '');
  document.getElementById('updated').textContent = `데이터 갱신 ${updatedAt || '-'} · 전체 ${games.length}판(상세 기록 ${matches.length}판) · 챔피언·아이템 이미지는 Riot Data Dragon`;
  app.removeAttribute('aria-busy'); route(); addEventListener('hashchange', route); })
  .catch(e => { app.innerHTML = `<p>데이터를 불러오지 못했습니다: ${esc(e.message)}</p>`; });

// 예시 화면 공용 헬퍼. 실제 사이트로 옮길 땐 app.js에 합친다.
const DATA = '../../../data/';
const DD = 'https://ddragon.leagueoflegends.com';
const LANES = ['탑', '정글', '미드', '원딜', '서폿'];
const MINUTES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const param = k => new URLSearchParams(location.search).get(k);
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
const avg = (rows, k) => { const v = rows.map(r => r[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = x => x == null ? '-' : `${Math.round(x * 100)}%`;
const fmt = n => n == null ? '-' : Math.round(n).toLocaleString();
const signed = n => n == null ? '-' : `<span class="${n >= 0 ? 'up' : 'down'}">${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n)).toLocaleString()}</span>`;
const byLane = (a, b) => LANES.indexOf(a['라인']) - LANES.indexOf(b['라인']);
const wins = rows => rows.filter(r => r['승패'] === '승').length;

function groupBy(rows, key) {
  const g = new Map();
  for (const r of rows) g.set(r[key], [...(g.get(r[key]) ?? []), r]);
  return g;
}

// (킬+어시)/데스. 데스 0이면 Perfect.
function kdaRatio(rows) {
  const d = sum(rows, '데스'), ka = sum(rows, '킬') + sum(rows, '어시');
  return d ? (ka / d).toFixed(2) : 'Perfect';
}

function record(rows) {
  const w = wins(rows);
  return `<span class="num">${w}승 ${rows.length - w}패</span>`;
}

function winBar(rows) {
  const r = wins(rows) / rows.length;
  return `<div class="row" style="gap:8px"><b class="num" style="width:3em;text-align:right">${pct(r)}</b>
    <div class="bar" style="width:60px"><i style="width:${r * 100}%"></i></div>
    <span class="muted small">${record(rows)}</span></div>`;
}

// "송 영 찬#0407" → 이름 + 흐린 태그
function rid(id, link = true) {
  const [name, tag] = String(id).split('#');
  const label = `${esc(name)}<span class="id-tag">#${esc(tag ?? '')}</span>`;
  return link ? `<a href="player.html?id=${encodeURIComponent(id)}">${label}</a>` : label;
}

const resultTag = r => r === '승' ? '<span class="tag win">승</span>' : '<span class="tag lose">패</span>';
const sideTag = s => `<span class="tag ${s === '블루' ? 'blue' : 'red'}">${esc(s)}</span>`;
const laneLabel = r => `${esc(r['라인'])}${r['라인 판정'] === '자동 추정' ? '<sup class="muted">*</sup>' : ''}`;

// Data Dragon: 한글 이름 → 영문 id. 실패하면 아이콘 대신 글자 네모.
let icons = null;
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

function nav(current) {
  const link = (href, label) => `<a href="${href}" ${current === href ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<header class="top"><nav><a class="brand" href="matches.html">내전 통계</a>
    ${link('matches.html', '경기')}${link('players.html', '인원')}</nav></header>`;
}

// 페이지 시작: 데이터와 아이콘을 받은 뒤 render(matches, players)의 결과를 main에 넣는다.
async function boot(page, render) {
  document.body.insertAdjacentHTML('afterbegin', nav(page));
  const main = document.querySelector('main');
  main.removeAttribute('aria-busy');
  try {
    const [[m, p]] = await Promise.all([
      Promise.all(['matches', 'players'].map(n => fetch(`${DATA}${n}.json`).then(r => r.json()))),
      loadIcons(),
    ]);
    main.innerHTML = render(m, p);
  } catch (e) {
    main.innerHTML = `<p>데이터를 불러오지 못했습니다: ${esc(e.message)}<br><span class="muted">저장소 루트에서 <code>py -m http.server 8000</code>을 켜고 열어야 합니다.</span></p>`;
  }
}

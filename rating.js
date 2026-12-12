// 승률 모델(기본: 등급표 MMR)·레이팅·팀 편성. 근거: docs/statistics/02, 04, 05, 06, 07
// OpenSkill(Weng-Lin) Plackett-Luce 모델을 2팀 내전용으로 옮겼다. openskill.js 기본값과 같은 결과(아래 assert).
const MU = 25, SIGMA = 25 / 3, BETA = 25 / 6, KAPPA = 1e-4;
const TAU = 25 / 300;          // 판마다 σ를 조금 키워 실력 변화를 따라가게 함 (openskill.py 기본값)
const PRED_BETA = 25;         // 승률 예측의 판 내 흔들림. 내전은 운 요소가 커서 업데이트용 BETA(openskill 기본값)와 따로 둔다. 과거 188판 backtest(06 §8)
const Z = 3;                   // 표시 점수 = μ − 3σ
const MIN_GAMES = 10;          // 이보다 적으면 배치 중
const SIGMA_FACTOR = 1.5;      // σ가 확정자 중앙값의 1.5배 넘으면 배치 중
const DORMANT_DAYS = 60;

// teams: [[{mu, sigma}, ...], ...] 순위순(0번이 1등). 같은 모양의 새 레이팅을 돌려준다.
function rateTeams(teams, tau = 0) {
  teams = teams.map(t => t.map(p => ({ mu: p.mu, sigma: Math.sqrt(p.sigma ** 2 + tau ** 2) })));
  const T = teams.map(t => ({ mu: t.reduce((s, p) => s + p.mu, 0), s2: t.reduce((s, p) => s + p.sigma ** 2, 0) }));
  const c = Math.sqrt(T.reduce((s, t) => s + t.s2 + BETA ** 2, 0));
  const e = T.map(t => Math.exp(t.mu / c));
  const sumQ = T.map((_, q) => e.slice(q).reduce((a, b) => a + b, 0)); // 순위가 q 이하인 팀들
  return teams.map((team, i) => {
    let omega = 0, delta = 0;
    for (let q = 0; q <= i; q++) {
      const p = e[i] / sumQ[q];
      omega += (T[i].s2 / c) * ((q === i ? 1 : 0) - p);
      delta += (Math.sqrt(T[i].s2) / c) * (T[i].s2 / c ** 2) * p * (1 - p);
    }
    return team.map(pl => {
      const w = pl.sigma ** 2 / T[i].s2;
      return { mu: pl.mu + w * omega, sigma: pl.sigma * Math.sqrt(Math.max(1 - w * delta, KAPPA)) };
    });
  });
}

// Fisher-Jenks 자연 구분. xs 오름차순, 반환: 각 구간 시작 인덱스
function jenks(xs, k) {
  const n = xs.length, s = [0], q = [0];
  xs.forEach(x => { s.push(s.at(-1) + x); q.push(q.at(-1) + x * x); });
  const sse = (i, j) => { const t = s[j] - s[i]; return q[j] - q[i] - t * t / (j - i); };
  let dp = Array.from({ length: n + 1 }, (_, j) => (j ? sse(0, j) : 0));
  const cut = [];
  for (let c = 1; c < k; c++) {
    const nd = Array(n + 1).fill(Infinity), arg = Array(n + 1).fill(0);
    for (let j = c + 1; j <= n; j++)
      for (let i = c; i < j; i++) {
        const v = dp[i] + sse(i, j);
        if (v < nd[j]) { nd[j] = v; arg[j] = i; }
      }
    dp = nd; cut.push(arg);
  }
  const starts = [];
  for (let c = k - 2, j = n; c >= 0; c--) { j = cut[c][j]; starts.unshift(j); }
  return [0, ...starts];
}

const median = xs => { const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const when = m => `${m['날짜']} ${m['시작 시각'].padStart(5, '0')}`;
const TEAM_LANES = ['탑', '정글', '미드', '원딜', '서폿'];

// ── 과거 기록 (시트 '기록ID' 탭 → data/history.json, 근거: 06 §8) ──
// 행: { 날짜: '26.01.10', '승리 탑'…'승리 서폿', '패배 탑'…'패배 서폿', MVP, ACE } — 값은 라이엇ID
const isoDate = s => { const [y, m, d] = String(s).match(/\d+/g).map(Number); return `${y < 100 ? 2000 + y : y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
const idKey = id => String(id).toLowerCase().replace(/\s/g, ''); // 손으로 적은 ID의 대소문자·공백 차이 흡수

// matches.json + history.json → 시간순 경기 목록(같은 경기는 하나로).
// 두 쪽에 다 있는 경기는 상세 기록(matches.json: game_id·시각·진영) 쪽을 남기고, 과거 기록의 MVP/ACE·라인 순서만 붙인다.
// lineup: [승리팀, 패배팀] 탑→서폿 순서. 과거 기록에서 오거나, players(선수 기록, '인원' 또는 '라이엇ID'·'라인')로 만든다.
// lanes: true는 과거 기록에만 있는 경기.
function allGames(matches, history = [], players = []) {
  // 상세 기록에만 있는 경기: 선수 기록의 라인(자동 추정)으로 lineup을 만든다. 한 팀에서 라인이 겹치거나 빠지면 만들지 않는다.
  const laneOf = new Map(players.map(r => [`${r.game_id}|${r['인원'] ?? r['라이엇ID']}`, r['라인']]));
  const lineupOf = m => {
    const [b, r] = [m['블루 팀'], m['레드 팀']].map(s => s.split(', '));
    const order = t => TEAM_LANES.map(l => t.find(id => laneOf.get(`${m.game_id}|${id}`) === l));
    const ob = order(b), or = order(r);
    if ([...ob, ...or].some(x => !x)) return undefined;
    return m['승리 진영'] === '블루' ? [ob, or] : [or, ob];
  };
  const canon = new Map(matches.flatMap(m => [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]).map(id => [idKey(id), id]));
  const id = x => canon.get(idKey(x)) ?? String(x).trim();
  const H = history.map(h => {
    const W = TEAM_LANES.map(l => id(h[`승리 ${l}`])), L = TEAM_LANES.map(l => id(h[`패배 ${l}`]));
    // 시작 시각 '' → 같은 날 안에서는 시트 순서 유지(안정 정렬), 같은 날 실제 시각 경기보다 앞
    return { '날짜': isoDate(h['날짜']), '시작 시각': '', '블루 팀': W.join(', '), '레드 팀': L.join(', '), '승리 진영': '블루', mvp: h.MVP ? id(h.MVP) : null, ace: h.ACE ? id(h.ACE) : null, lineup: [W, L], lanes: true };
  });
  const sides = m => { const b = m['블루 팀'].split(', ').sort().join(), r = m['레드 팀'].split(', ').sort().join(); return m['승리 진영'] === '블루' ? [b, r] : [r, b]; };
  const used = new Set();
  const live = matches.map(m => {
    const [w, l] = sides(m);
    const i = H.findIndex((h, j) => !used.has(j) && Math.abs(Date.parse(h['날짜']) - Date.parse(m['날짜'])) <= 864e5 && sides(h)[0] === w && sides(h)[1] === l);
    if (i < 0) { const lineup = lineupOf(m); return lineup ? { ...m, lineup } : m; }
    used.add(i);
    return { ...m, mvp: H[i].mvp, ace: H[i].ace, lineup: H[i].lineup };
  });
  return [...H.filter((_, j) => !used.has(j)), ...live].sort((a, b) => when(a).localeCompare(when(b)));
}

// MVP/ACE: 한 사람이 정한 주관 평가지만 과거 188판에서 승패만 쓴 레이팅보다 예측력이 높았다(06 §8).
// 라인마다 MVP/ACE가 나오는 비율이 달라서(정글↑ 서폿↓) 라인 기대치 대비 초과분만 센다.
// 2026-11-28 이후 경기는 MVP/ACE를 기록하지 않기로 함 → MVP/ACE 칸이 빈 경기는 승패만 반영, 과거 초과분은 그대로 유지(06 §8.4).
const MVP_W = 80;   // 라인 기대치 대비 판당 초과 MVP/ACE 1회 = μ 80. 과거 188판 backtest(06 §8)
const MVP_K = 5;    // 수축: 5판 치르기 전까지는 초과분의 절반 이하만 반영
// ponytail: 라인 감점은 전체 μ에 고정값을 빼는 근사. 1인당 판 수가 라인별로도 충분해지면 라인별 레이팅으로 교체.
const SUB_PENALTY = 2;   // 부라인 배정 시 μ 감점(OpenSkill 모델). 과거 188판에서 주라인 외 감점 2~5가 가장 나았다(06 §8)
const OFF_PENALTY = 5;   // 선호하지 않은 라인 배정 시 μ 감점(OpenSkill 모델)

// 경기를 시간순으로 재생하며 레이팅을 갱신한다. seeds: { 라이엇ID: 초기 μ } (운영진 평가 등, 없으면 MU)
// onGame(m, blue, red): 갱신 직전 실력(μ에 MVP/ACE 반영, σ)으로 호출 — 온라인 검증·추이 그래프용
// games는 allGames()의 결과나 matches.json 그대로. mvpW = 0이면 승패만.
function replay(games, seeds = {}, onGame, mvpW = MVP_W) {
  const R = new Map();
  const get = id => R.get(id) ?? { mu: seeds[id] ?? MU, sigma: SIGMA, games: 0, mv: 0, mn: 0 };
  const skillOf = r => r.mu + mvpW * (r.mv ?? 0) / ((r.mn ?? 0) + MVP_K);
  const eff = id => { const r = get(id); return { ...r, mu: skillOf(r), wl: r.mu }; };
  const lane = { mvp: [0, 0, 0, 0, 0], ace: [0, 0, 0, 0, 0], n: 0 };
  const rate = (k, l) => (lane[k][l] + 1) / (lane.n + 5); // 사전값 0.2(5명 중 1명)
  for (const m of [...games].sort((a, b) => when(a).localeCompare(when(b)))) {
    const blue = m['블루 팀'].split(', '), red = m['레드 팀'].split(', ');
    onGame?.(m, blue.map(eff), red.map(eff));
    const order = m['승리 진영'] === '블루' ? [blue, red] : [red, blue];
    rateTeams(order.map(t => t.map(get)), TAU).forEach((team, i) => team.forEach((r, j) => {
      const id = order[i][j], o = get(id);
      R.set(id, { ...o, ...r, games: o.games + 1, last: m['날짜'] });
    }));
    if (m.mvp && m.ace && m.lineup) { // 과거 기록에 MVP/ACE가 적힌 경기만. lineup은 탑→서폿 순서
      const [win, lose] = m.lineup;
      const tally = (t, k, who) => t.forEach((id, l) => { const r = R.get(id); r.mv += (id === who) - rate(k, l); r.mn++; });
      tally(win, 'mvp', m.mvp); tally(lose, 'ace', m.ace);
      lane.mvp[win.indexOf(m.mvp)]++; lane.ace[lose.indexOf(m.ace)]++; lane.n++;
    }
  }
  for (const r of R.values()) { r.wl = r.mu; r.mu = skillOf(r); } // 최종값도 onGame과 같은 실력(μ)으로
  return R;
}

// ── 승률 모델 (갈아끼우는 단위) ──
// 모델 = {
//   name, desc, label(사이트 선택 목록 이름),
//   fit(games, { seeds, grades, onGame }) → Map(id → { mu, sigma, ... })
//       games: allGames() 결과(시간순). onGame(m, blue, red)가 있으면 각 경기 직전, 그 경기에 선 라인 기준 실력으로 호출(온라인 검증용).
//   atLane(p, lane) → { mu, sigma }: p(fit 결과 + 선호 lanes)가 그 라인에 섰을 때의 실력. 생략하면 mu − 라인 감점.
//   winProb(a, b) → a팀 승리 확률. a, b: [atLane 결과, ...]
//   fresh — 기록 없는 새 사람의 { mu, sigma } (생략하면 OpenSkill 초기값)
//   sub, off — 부라인·선호 밖 라인 배정 감점(라인 배정 순서를 정하는 데 쓰고, atLane 기본값에서는 mu에서도 뺀다)
// }
// 새 모델은 MODELS에 한 줄 추가하면 된다. 비교: node compare_models.js
// 고르기: 사이트 주소에 ?model=이름 (없으면 기본), 코드에서는 rateAll·brier·buildTeams의 model 옵션.

// TrueSkill 2팀 식: Φ(Δμ / √(nβ² + Σσ²)), n = 양 팀 총 인원
const tsWinProb = (a, b) => {
  const all = [...a, ...b], sum = t => t.reduce((s, p) => s + p.mu, 0);
  return normCdf((sum(a) - sum(b)) / Math.sqrt(all.length * PRED_BETA ** 2 + all.reduce((s, p) => s + p.sigma ** 2, 0)));
};

const openskillModel = (name, desc, mvpW) => ({
  name, desc, sub: SUB_PENALTY, off: OFF_PENALTY, winProb: tsWinProb,
  fit: (games, { seeds = {}, onGame } = {}) => replay(games, seeds, onGame, mvpW),
});

// 팀 Bradley-Terry 로지스틱 회귀 + 릿지(L2). 경기마다 처음부터 다시 맞춘다(배치 학습). mu = 로짓 단위 계수, sigma 없음.
// seeds는 쓰지 않는다. 과거 188판: Brier ≈ 0.25 (승패만 쓴 OpenSkill과 비슷, 06 §8)
function ridgeModel(name, desc, lambda) {
  const fitBeta = games => {
    const beta = new Map(), n = new Map(), b = id => beta.get(id) ?? 0;
    const sides = games.map(m => { const bl = m['블루 팀'].split(', '), rd = m['레드 팀'].split(', '); return m['승리 진영'] === '블루' ? [bl, rd] : [rd, bl]; });
    sides.flat(2).forEach(id => n.set(id, (n.get(id) ?? 0) + 1));
    for (let it = 0; it < 200; it++) { // 대각 뉴턴(감쇠 0.5): 판 수가 적은 사람도 발산하지 않는다
      const g = new Map();
      for (const [w, l] of sides) {
        const e = 1 - 1 / (1 + Math.exp(-(w.reduce((s, id) => s + b(id), 0) - l.reduce((s, id) => s + b(id), 0))));
        w.forEach(id => g.set(id, (g.get(id) ?? 0) + e)); l.forEach(id => g.set(id, (g.get(id) ?? 0) - e));
      }
      for (const [id, k] of n) beta.set(id, b(id) + 0.5 * ((g.get(id) ?? 0) - 2 * lambda * b(id)) / (0.25 * k + 2 * lambda));
    }
    return id => ({ mu: b(id), sigma: 0 });
  };
  return {
    name, desc, sub: 0.04, off: 0.1, fresh: { mu: 0, sigma: 0 }, // 로짓 단위. OpenSkill 쪽 감점 2·5와 비슷한 승률 차이
    winProb: (a, b) => 1 / (1 + Math.exp(-(a.reduce((s, p) => s + p.mu, 0) - b.reduce((s, p) => s + p.mu, 0)))),
    fit(games, { onGame } = {}) {
      const sorted = [...games].sort((x, y) => when(x).localeCompare(when(y)));
      // ponytail: 온라인 검증 때 경기마다 다시 맞춰 O(n²). 경기 수천 판이 되면 주기적 재학습으로.
      if (onGame) sorted.forEach((m, i) => { const P = fitBeta(sorted.slice(0, i)); onGame(m, m['블루 팀'].split(', ').map(P), m['레드 팀'].split(', ').map(P)); });
      const P = fitBeta(sorted);
      return new Map([...new Set(sorted.flatMap(m => [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]))].map(id => [id, P(id)]));
    },
  };
}

// 등급표 MMR (docs/statistics/07-grade-mmr.md): 각자 그 라인 등급 → MMR, 팀 평균 차 D → Elo 1/(1+10^(−D/400)).
// 등급표는 사람이 정한다(data/grades.json). 경기 결과로 갱신하지 않는다 — 188판 검증에서 갱신하면 오히려 3%p 나빠졌다.
const GRADE_MMR = [2500, 2000, 1350, 1000, 700, 200]; // 0등급(최상) ~ 5등급(최하). 간격이 일정하지 않다
const NEW_GRADE = 3;  // 등급표에 없는 사람. 검증 때 쓴 값이고 정식 규칙은 아직 없다(07 '특수 규칙')
const gradeMmr = g => { const i = Math.floor(g), f = g - i; return f ? GRADE_MMR[i] * (1 - f) + GRADE_MMR[i + 1] * f : GRADE_MMR[i]; }; // 2.5 같은 반 등급은 사이 값
function gradeModel(name, desc) {
  // 등급 없는 라인은 그 사람의 가장 낮은 등급. 라인을 모르면(라인 기록 없는 경기) 등급 평균
  const atLane = (p, lane) => ({ mu: !p.grades ? gradeMmr(NEW_GRADE) : lane == null ? p.mu : p.grades[lane] ?? Math.min(...Object.values(p.grades)), sigma: 0 });
  const mean = t => t.reduce((s, p) => s + p.mu, 0) / t.length;
  return {
    name, desc, sub: SUB_PENALTY, off: OFF_PENALTY, atLane, // 감점은 라인 배정 순서에만 쓰고 실력에서는 빼지 않는다(등급에 이미 들어 있음)
    winProb: (a, b) => 1 / (1 + 10 ** (-(mean(a) - mean(b)) / 400)),
    fit(games, { grades = [], onGame } = {}) {
      const T = new Map(grades.map(r => [idKey(r['이름']), Object.fromEntries(TEAM_LANES.filter(l => Number.isFinite(r[l]) && r[l] >= 0 && r[l] <= 5).map(l => [l, gradeMmr(r[l])]))]).filter(([, g]) => Object.keys(g).length));
      const info = id => { const g = T.get(idKey(id)); return g ? { mu: mean(Object.values(g).map(mu => ({ mu }))), sigma: 0, grades: g } : { mu: gradeMmr(NEW_GRADE), sigma: 0 }; };
      if (onGame) for (const m of [...games].sort((x, y) => when(x).localeCompare(when(y)))) {
        const lane = new Map((m.lineup ?? []).flatMap(t => t.map((id, i) => [id, TEAM_LANES[i]])));
        const at = id => atLane(info(id), lane.get(id));
        onGame(m, m['블루 팀'].split(', ').map(at), m['레드 팀'].split(', ').map(at));
      }
      return new Map([...new Set(games.flatMap(m => [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]))].map(id => [id, info(id)]));
    },
  };
}

// [모델, 사이트 선택 목록에 보일 이름]
const MODELS = Object.fromEntries([
  [gradeModel('grade', '등급표 MMR + Elo (기본, 07 문서. 고정 등급표, 경기로 갱신 안 함)'), '등급표 MMR'],
  [openskillModel('openskill-mvp', 'OpenSkill 승패 + 과거 MVP/ACE (과거 188판 Brier 0.237)', MVP_W), '승패 레이팅 + 과거 MVP/ACE'],
  [openskillModel('openskill', 'OpenSkill 승패만', 0), '승패 레이팅'],
  [ridgeModel('ridge', '로지스틱 회귀(팀 Bradley-Terry) + 릿지 λ=10, 경기마다 재학습', 10), '승패 회귀'],
].map(([m, label]) => [m.name, Object.assign(m, { label })]));
for (const m of Object.values(MODELS)) {
  m.atLane ??= (p, lane) => ({ mu: p.mu - lanePenalty(p, lane, m), sigma: p.sigma });
  m.fresh ??= { mu: MU, sigma: SIGMA }; // 기록이 하나도 없는 새 사람
}
// 고른 모델: 주소의 ?model=이름 > 이 브라우저에 저장된 선택(사이트의 모델 고르기) > 등급표
const MODEL_KEY = 'njv.model';
let MODEL = (() => {
  if (!globalThis.location) return MODELS.grade;
  let saved; try { saved = localStorage.getItem(MODEL_KEY); } catch {}
  return MODELS[new URLSearchParams(location.search).get('model')] ?? MODELS[saved] ?? MODELS.grade;
})();
// 사이트에서 모델 바꾸기. 이후 기본값(predictWin·buildTeams·rateAll 등)이 이 모델을 쓰고, 선택은 이 브라우저에 저장된다.
function setModel(name) { MODEL = MODELS[name] ?? MODEL; try { localStorage.setItem(MODEL_KEY, MODEL.name); } catch {} return MODEL; }

// → Map(라이엇ID → { mu, sigma, score, games, last, provisional, dormant, tier, ...모델별 값 })
// mu, sigma는 고른 모델(model)의 실력 추정. 팀 편성은 mu, sigma(predictWin, buildTeams).
// score/tier는 연구용 표시값(사이트에는 안 보임).
// ponytail: 히스테리시스(승급/강등 버퍼)는 직전 티어를 저장해야 해서 생략. 티어가 자주 튀면 추가.
// players: 선수 기록(라인으로 lineup을 만든다), grades·seeds 등 나머지 옵션은 모델에 그대로 넘긴다.
function rateAll(matches, { history = [], players = [], model = MODEL, ...ctx } = {}) {
  const games = allGames(matches, history, players);
  const R = model.fit(games, ctx);
  const seen = new Map(); // 판 수·마지막 경기일은 모델과 무관하게 여기서 센다
  for (const m of games) for (const id of [...m['블루 팀'].split(', '), ...m['레드 팀'].split(', ')]) seen.set(id, { games: (seen.get(id)?.games ?? 0) + 1, last: m['날짜'] });
  const latest = games.reduce((t, m) => Math.max(t, Date.parse(m['날짜'])), 0);
  const all = [...R.entries()].map(([id, r]) => Object.assign(r, seen.get(id)));
  for (const r of all) {
    r.score = r.mu - Z * r.sigma;
    r.dormant = latest - Date.parse(r.last) > DORMANT_DAYS * 864e5;
  }
  const enough = all.filter(r => r.games >= MIN_GAMES);
  const maxSigma = enough.length ? SIGMA_FACTOR * median(enough.map(r => r.sigma)) : 0;
  const ok = enough.filter(r => r.sigma <= maxSigma).sort((a, b) => a.score - b.score);
  for (const r of all) r.provisional = !ok.includes(r);
  const names = ok.length >= 15 ? ['D', 'C', 'B', 'A', 'S'] : ok.length >= 8 ? ['하', '중', '상'] : [];
  if (names.length) {
    const starts = jenks(ok.map(r => r.score), names.length);
    ok.forEach((r, i) => { r.tier = names[starts.findLastIndex(s => s <= i)]; });
  }
  return R;
}

// ── 팀 편성 (근거: docs/statistics/06-team-balance.md) ──
const BALANCE_EPS = 0.02; // 최적 |P − 0.5|에서 이만큼 안쪽 조합은 동급으로 보고 무작위 선택

// 표준정규 CDF (Abramowitz-Stegun 7.1.26, 오차 < 1.5e-7)
function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const e = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return x >= 0 ? 1 - e / 2 : e / 2;
}

// A팀 승리 확률. a, b: [{mu, sigma}, ...] — 고른 모델의 식
const predictWin = (a, b, model = MODEL) => model.winProb(a, b);

// 지금까지 경기를 매판 직전 추정치로 예측했을 때의 Brier 점수. 0.25 = 동전 던지기
// skip: 앞의 몇 판은 모두 초기값이라 점수에서 뺄 수 있다.
function brier(matches, { history = [], players = [], skip = 0, model = MODEL, ...ctx } = {}) {
  let s = 0, n = 0, i = 0;
  model.fit(allGames(matches, history, players), { ...ctx, onGame: (m, blue, red) => {
    if (i++ < skip) return;
    s += (model.winProb(blue, red) - (m['승리 진영'] === '블루' ? 1 : 0)) ** 2; n++;
  } });
  return n ? s / n : NaN;
}

const lanePenalty = (p, lane, model = MODEL) => !p.lanes?.length || p.lanes[0] === lane ? 0 : p.lanes.includes(lane) ? model.sub : model.off;
const PERMS = (function perms(xs) { return xs.length ? xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map(r => [x, ...r])) : [[]]; })(TEAM_LANES);

// 5명 → 감점 합이 가장 작은 라인 배정.
// strong: 선호 대신 팀 실력 합(model.atLane)이 가장 큰 배정. 같으면 감점이 작은 쪽
function bestLineup(team, model = MODEL, strong = false) {
  let best = null;
  for (const lanes of PERMS) {
    const pen = team.reduce((s, p, k) => s + lanePenalty(p, lanes[k], model), 0);
    const str = strong ? team.reduce((s, p, k) => s + model.atLane(p, lanes[k]).mu, 0) : 0;
    if (!best || str > best.str || str === best.str && pen < best.pen) best = { pen, str, lanes };
  }
  return best;
}

// pool: 10명 [{ id, mu, sigma, lanes: ['미드', '탑'] (선호순, 비우면 아무 라인) }]
// 반환: { blue: [{id, lane}], red: [...], p: 블루 승리 확률, penalty: 라인 감점 합 }
// 126가지 5:5 분할을 전부 평가 → |P − 0.5|가 최소에서 BALANCE_EPS 안쪽 → 그중 라인 감점 최소 → 무작위.
// 무작위 선택은 같은 조합 반복을 막아 개인 실력 추정도 빨라지게 한다(01 §3.2).
// strong: 각 팀을 가장 강해지는 라인으로 세운다(선호 라인은 동점일 때만 본다).
function buildTeams(pool, rng = Math.random, model = MODEL, { strong = false } = {}) {
  if (pool.length !== 10) throw new Error(`10명이 필요합니다 (현재 ${pool.length}명)`);
  const cands = [];
  for (let m = 1; m < 1 << 10; m += 2) {           // 0번은 항상 A팀 → 좌우 대칭 중복 제거
    if (m.toString(2).split('1').length !== 6) continue;
    const A = pool.filter((_, i) => m >> i & 1), B = pool.filter((_, i) => !(m >> i & 1));
    const la = bestLineup(A, model, strong), lb = bestLineup(B, model, strong);
    const eff = (t, l) => t.map((p, k) => model.atLane(p, l.lanes[k]));
    const p = model.winProb(eff(A, la), eff(B, lb));
    const side = (t, l) => t.map((x, k) => ({ id: x.id, lane: l.lanes[k] })).sort((x, y) => TEAM_LANES.indexOf(x.lane) - TEAM_LANES.indexOf(y.lane));
    cands.push({ gap: Math.abs(p - 0.5), p, penalty: la.pen + lb.pen, A: side(A, la), B: side(B, lb) });
  }
  const minGap = Math.min(...cands.map(c => c.gap));
  const near = cands.filter(c => c.gap <= minGap + BALANCE_EPS);
  const minPen = Math.min(...near.map(c => c.penalty));
  const pick = near.filter(c => c.penalty === minPen);
  const c = pick[Math.floor(rng() * pick.length)];
  // ponytail: 진영 효과 미반영. 블루 승률이 Wilson 구간상 50%를 벗어나면 predictWin에 진영 항 추가.
  return rng() < 0.5 ? { blue: c.A, red: c.B, p: c.p, penalty: c.penalty } : { blue: c.B, red: c.A, p: 1 - c.p, penalty: c.penalty };
}

// 자체 검사: openskill.js README의 2:2 예시와 같은 값이 나와야 한다.
{
  const P = (mu, sigma = SIGMA) => ({ mu, sigma });
  console.assert(Math.abs(normCdf(1.96) - 0.975) < 1e-3 && Math.abs(normCdf(-1) - 0.1587) < 1e-3, 'normCdf');
  console.assert(Math.abs(tsWinProb([P(25)], [P(25)]) - 0.5) < 1e-6 && tsWinProb([P(30)], [P(25)]) > 0.5, 'tsWinProb');
  // 라인별 2명씩, 실력차 큰 10명 → 모두 주라인, 블루 승률 0.5 근처, 10명 정확히 한 번씩
  const pool = TEAM_LANES.flatMap((l, i) => [{ id: `${l}1`, mu: 40 - i, sigma: 3, lanes: [l] }, { id: `${l}2`, mu: 20 + i, sigma: 3, lanes: [l] }]);
  const t = buildTeams(pool, () => 0, MODELS['openskill-mvp']); // 아래 수치는 OpenSkill μ 단위 기준
  const ids = [...t.blue, ...t.red].map(x => x.id).sort().join();
  console.assert(t.penalty === 0 && Math.abs(t.p - 0.5) < 0.1 && ids === pool.map(x => x.id).sort().join(), 'buildTeams', t);
  console.assert([...t.blue, ...t.red].every(x => x.id.startsWith(x.lane)), 'buildTeams 주라인', t);
  // strong: 선호(서폿)보다 등급이 높은 라인(탑)에 선다
  const gp = (id, grades, lanes) => ({ id, mu: 0, sigma: 0, grades, lanes });
  const five = [gp('a', { 탑: 2500, 서폿: 700 }, ['서폿']), gp('b', { 탑: 1000, 서폿: 1000 }, []), ...['정글', '미드', '원딜'].map(l => gp(l, { [l]: 1000 }, [l]))];
  console.assert(bestLineup(five, MODELS.grade, true).lanes[0] === '탑' && bestLineup(five, MODELS.grade).lanes[0] === '서폿', 'bestLineup strong');
  const [[x1, x2], [y1, y2]] = rateTeams([[{ mu: 25, sigma: SIGMA }, { mu: 32.444, sigma: 5.123 }], [{ mu: 43.381, sigma: 2.421 }, { mu: 25.188, sigma: 6.211 }]]);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  console.assert(near(x1.mu, 28.67) && near(x1.sigma, 8.07) && near(x2.mu, 33.83) && near(x2.sigma, 5.06), 'openskill 승리팀', x1, x2);
  console.assert(near(y1.mu, 43.07) && near(y1.sigma, 2.42) && near(y2.mu, 23.15) && near(y2.sigma, 6.14), 'openskill 패배팀', y1, y2);
  console.assert(JSON.stringify(jenks([1, 2, 3, 10, 11, 12, 30], 3)) === '[0,3,6]', 'jenks');
  // 과거 기록 병합: 같은 경기(날짜 하루 차, ID 대소문자·공백 차이)는 하나로, MVP는 실력이 오르고 ACE 없는 패배팀은 내려간다
  const W = ['A#1', 'B#1', 'C#1', 'D#1', 'E#1'], L = ['F#1', 'G#1', 'H#1', 'I#1', 'J#1'];
  const hist = [{ '날짜': '26.11.26', ...Object.fromEntries(TEAM_LANES.flatMap((l, i) => [[`승리 ${l}`, W[i].toLowerCase()], [`패배 ${l}`, ` ${L[i]}`]])), MVP: 'a#1', ACE: 'F#1' }];
  const live = [{ '날짜': '2026-11-25', '시작 시각': '23:39', '블루 팀': L.join(', '), '레드 팀': W.join(', '), '승리 진영': '레드' }];
  const merged = allGames(live, hist);
  console.assert(merged.length === 1 && merged[0]['시작 시각'] === '23:39' && merged[0]['날짜'] === '2026-11-25' && merged[0].mvp === 'A#1' && !merged[0].lanes, 'allGames 중복 제거(상세 기록 우선)', merged);
  const R = rateAll(live, { history: hist, model: MODELS['openskill-mvp'] });
  console.assert(R.get('A#1').mu > R.get('B#1').mu && R.get('F#1').mu > R.get('G#1').mu && R.size === 10, 'MVP/ACE 반영', [...R]);
  // MVP/ACE 칸이 빈 경기는 승패만 반영: 같은 팀 안에서 실력 차가 생기지 않는다
  const R2 = rateAll([], { history: [{ ...hist[0], MVP: null, ACE: null }], model: MODELS['openskill-mvp'] });
  console.assert(R2.get('a#1')?.mu === R2.get('b#1')?.mu && R2.size === 10 && !R2.has('null'), 'MVP/ACE 없는 경기', [...R2]);
  // 모든 모델이 계약을 지키는지: 실력 추정 10명, 이긴 팀이 더 높게, 승률 대칭, 편성 동작
  const grades = [{ '이름': 'a#1', '탑': 0 }, { '이름': 'F #1', '탑': 5 }]; // 등급표 모델용(이긴 쪽 최상, 진 쪽 최하). 다른 모델은 무시
  for (const md of Object.values(MODELS)) {
    const Rm = rateAll(live, { model: md, grades }), w = Rm.get('A#1'), l = Rm.get('F#1');
    const p = md.winProb([md.atLane(w, '탑')], [md.atLane(l, '탑')]);
    console.assert(Rm.size === 10 && w.mu > l.mu && Math.abs(p + md.winProb([md.atLane(l, '탑')], [md.atLane(w, '탑')]) - 1) < 1e-9 && p > 0.5 && typeof md.sub === 'number', `모델 계약: ${md.name}`, [...Rm]);
    console.assert(buildTeams(pool, () => 0, md).blue.length === 5 && brier(live, { model: md, grades }) <= 0.25 + 1e-6, `모델 편성·검증: ${md.name}`);
  }
  // 등급표 문서(07)의 예시: 11/28 마지막 경기 1팀 평균 1400 vs 2팀 1010 → 1팀 90.4%
  const g = MODELS.grade, team = mmrs => mmrs.map(mu => ({ mu, sigma: 0 }));
  console.assert(Math.abs(g.winProb(team([1000, 1000, 2000, 1000, 2000]), team([700, 1000, 1000, 1350, 1000])) - 0.904) < 1e-3, '등급표 예시 90.4%');
  // 등급 없는 라인 → 가장 낮은 등급, 등급표에 없는 사람 → 3등급, 반 등급 → 사이 값
  const oj = g.fit([], { grades: [{ '이름': '오재오', '탑': 3, '서폿': 2 }] });
  const jae = { ...g.fit(live, { grades: [{ '이름': 'A#1', '탑': 3, '서폿': 2 }] }).get('A#1') };
  console.assert(g.atLane(jae, '정글').mu === 1000 && g.atLane(jae, '서폿').mu === 1350 && g.atLane({ mu: 25 }, '탑').mu === 1000 && gradeMmr(2.5) === 1175 && oj.size === 0, '등급표 특수 규칙');
}

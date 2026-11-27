// 승패 기반 레이팅과 티어. 근거: docs/statistics/02, 04, 05
// OpenSkill(Weng-Lin) Plackett-Luce 모델을 2팀 내전용으로 옮겼다. openskill.js 기본값과 같은 결과(아래 assert).
const MU = 25, SIGMA = 25 / 3, BETA = 25 / 6, KAPPA = 1e-4;
const TAU = 25 / 300;          // 판마다 σ를 조금 키워 실력 변화를 따라가게 함 (openskill.py 기본값)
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

// 경기를 시간순으로 재생하며 레이팅을 갱신한다. seeds: { 라이엇ID: 초기 μ } (운영진 평가·솔랭 환산, 없으면 MU)
// onGame(m, blue, red): 갱신 직전 레이팅으로 호출 — 온라인 검증용
function replay(matches, seeds = {}, onGame) {
  const R = new Map();
  const get = id => R.get(id) ?? { mu: seeds[id] ?? MU, sigma: SIGMA, games: 0 };
  for (const m of [...matches].sort((a, b) => when(a).localeCompare(when(b)))) {
    const blue = m['블루 팀'].split(', '), red = m['레드 팀'].split(', ');
    onGame?.(m, blue.map(get), red.map(get));
    const order = m['승리 진영'] === '블루' ? [blue, red] : [red, blue];
    rateTeams(order.map(t => t.map(get)), TAU).forEach((team, i) => team.forEach((r, j) => {
      const id = order[i][j];
      R.set(id, { ...r, games: get(id).games + 1, last: m['날짜'] });
    }));
  }
  return R;
}

// matches.json → Map(라이엇ID → { mu, sigma, score, games, last, provisional, dormant, tier })
// score/tier는 화면 표시용. 팀 편성에는 mu, sigma를 쓴다(predictWin, buildTeams).
// ponytail: 히스테리시스(승급/강등 버퍼)는 직전 티어를 저장해야 해서 생략. 티어가 자주 튀면 추가.
function rateAll(matches, seeds = {}) {
  const R = replay(matches, seeds);
  const latest = matches.reduce((t, m) => Math.max(t, Date.parse(m['날짜'])), 0);
  const all = [...R.values()];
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
const TEAM_LANES = ['탑', '정글', '미드', '원딜', '서폿'];
// ponytail: 라인 감점은 μ 단위 고정 출발값. 판이 쌓이면 brier()로 조정, 더 쌓이면 라인별 레이팅으로 교체.
const SUB_PENALTY = 1;   // 부라인 배정 시 μ 감점
const OFF_PENALTY = 3;   // 선호하지 않은 라인 배정 시 μ 감점
const BALANCE_EPS = 0.02; // 최적 |P − 0.5|에서 이만큼 안쪽 조합은 동급으로 보고 무작위 선택

// 표준정규 CDF (Abramowitz-Stegun 7.1.26, 오차 < 1.5e-7)
function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const e = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return x >= 0 ? 1 - e / 2 : e / 2;
}

// A팀 승리 확률. a, b: [{mu, sigma}, ...]. TrueSkill 2팀 식: Φ(Δμ / √(nβ² + Σσ²)), n = 양 팀 총 인원
function predictWin(a, b) {
  const all = [...a, ...b], sum = t => t.reduce((s, p) => s + p.mu, 0);
  return normCdf((sum(a) - sum(b)) / Math.sqrt(all.length * BETA ** 2 + all.reduce((s, p) => s + p.sigma ** 2, 0)));
}

// 지금까지 경기를 매판 직전 레이팅으로 예측했을 때의 Brier 점수. 0.25 = 동전 던지기
function brier(matches, seeds) {
  let s = 0, n = 0;
  replay(matches, seeds, (m, blue, red) => { s += (predictWin(blue, red) - (m['승리 진영'] === '블루' ? 1 : 0)) ** 2; n++; });
  return n ? s / n : NaN;
}

const lanePenalty = (p, lane) => !p.lanes?.length || p.lanes[0] === lane ? 0 : p.lanes.includes(lane) ? SUB_PENALTY : OFF_PENALTY;
const PERMS = (function perms(xs) { return xs.length ? xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map(r => [x, ...r])) : [[]]; })(TEAM_LANES);

// 5명 → 감점 합이 가장 작은 라인 배정
function bestLineup(team) {
  let best = null;
  for (const lanes of PERMS) {
    const pen = team.reduce((s, p, k) => s + lanePenalty(p, lanes[k]), 0);
    if (!best || pen < best.pen) best = { pen, lanes };
  }
  return best;
}

// pool: 10명 [{ id, mu, sigma, lanes: ['미드', '탑'] (선호순, 비우면 아무 라인) }]
// 반환: { blue: [{id, lane}], red: [...], p: 블루 승리 확률, penalty: 라인 감점 합 }
// 126가지 5:5 분할을 전부 평가 → |P − 0.5|가 최소에서 BALANCE_EPS 안쪽 → 그중 라인 감점 최소 → 무작위.
// 무작위 선택은 같은 조합 반복을 막아 개인 실력 추정도 빨라지게 한다(01 §3.2).
function buildTeams(pool, rng = Math.random) {
  if (pool.length !== 10) throw new Error(`10명이 필요합니다 (현재 ${pool.length}명)`);
  const cands = [];
  for (let m = 1; m < 1 << 10; m += 2) {           // 0번은 항상 A팀 → 좌우 대칭 중복 제거
    if (m.toString(2).split('1').length !== 6) continue;
    const A = pool.filter((_, i) => m >> i & 1), B = pool.filter((_, i) => !(m >> i & 1));
    const la = bestLineup(A), lb = bestLineup(B);
    const eff = (t, l) => t.map((p, k) => ({ mu: p.mu - lanePenalty(p, l.lanes[k]), sigma: p.sigma }));
    const p = predictWin(eff(A, la), eff(B, lb));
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
  console.assert(Math.abs(predictWin([P(25)], [P(25)]) - 0.5) < 1e-6 && predictWin([P(30)], [P(25)]) > 0.5, 'predictWin');
  // 라인별 2명씩, 실력차 큰 10명 → 모두 주라인, 블루 승률 0.5 근처, 10명 정확히 한 번씩
  const pool = TEAM_LANES.flatMap((l, i) => [{ id: `${l}1`, mu: 40 - i, sigma: 3, lanes: [l] }, { id: `${l}2`, mu: 20 + i, sigma: 3, lanes: [l] }]);
  const t = buildTeams(pool, () => 0);
  const ids = [...t.blue, ...t.red].map(x => x.id).sort().join();
  console.assert(t.penalty === 0 && Math.abs(t.p - 0.5) < 0.1 && ids === pool.map(x => x.id).sort().join(), 'buildTeams', t);
  console.assert([...t.blue, ...t.red].every(x => x.id.startsWith(x.lane)), 'buildTeams 주라인', t);
  const [[x1, x2], [y1, y2]] = rateTeams([[{ mu: 25, sigma: SIGMA }, { mu: 32.444, sigma: 5.123 }], [{ mu: 43.381, sigma: 2.421 }, { mu: 25.188, sigma: 6.211 }]]);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  console.assert(near(x1.mu, 28.67) && near(x1.sigma, 8.07) && near(x2.mu, 33.83) && near(x2.sigma, 5.06), 'openskill 승리팀', x1, x2);
  console.assert(near(y1.mu, 43.07) && near(y1.sigma, 2.42) && near(y2.mu, 23.15) && near(y2.sigma, 6.14), 'openskill 패배팀', y1, y2);
  console.assert(JSON.stringify(jenks([1, 2, 3, 10, 11, 12, 30], 3)) === '[0,3,6]', 'jenks');
}

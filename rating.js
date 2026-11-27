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

// matches.json → Map(라이엇ID → { mu, sigma, score, games, last, provisional, dormant, tier })
// ponytail: 히스테리시스(승급/강등 버퍼)는 직전 티어를 저장해야 해서 생략. 티어가 자주 튀면 추가.
function rateAll(matches) {
  const R = new Map();
  const get = id => R.get(id) ?? { mu: MU, sigma: SIGMA, games: 0 };
  const sorted = [...matches].sort((a, b) => when(a).localeCompare(when(b)));
  for (const m of sorted) {
    const blue = m['블루 팀'].split(', '), red = m['레드 팀'].split(', ');
    const order = m['승리 진영'] === '블루' ? [blue, red] : [red, blue];
    rateTeams(order.map(t => t.map(get)), TAU).forEach((team, i) => team.forEach((r, j) => {
      const id = order[i][j];
      R.set(id, { ...r, games: get(id).games + 1, last: m['날짜'] });
    }));
  }
  const latest = sorted.length ? Date.parse(sorted.at(-1)['날짜']) : 0;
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

// 자체 검사: openskill.js README의 2:2 예시와 같은 값이 나와야 한다.
{
  const [[x1, x2], [y1, y2]] = rateTeams([[{ mu: 25, sigma: SIGMA }, { mu: 32.444, sigma: 5.123 }], [{ mu: 43.381, sigma: 2.421 }, { mu: 25.188, sigma: 6.211 }]]);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  console.assert(near(x1.mu, 28.67) && near(x1.sigma, 8.07) && near(x2.mu, 33.83) && near(x2.sigma, 5.06), 'openskill 승리팀', x1, x2);
  console.assert(near(y1.mu, 43.07) && near(y1.sigma, 2.42) && near(y2.mu, 23.15) && near(y2.sigma, 6.14), 'openskill 패배팀', y1, y2);
  console.assert(JSON.stringify(jenks([1, 2, 3, 10, 11, 12, 30], 3)) === '[0,3,6]', 'jenks');
}

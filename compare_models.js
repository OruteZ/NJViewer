// rating.js의 MODELS를 같은 데이터로 비교한다. 사용법: node compare_models.js
// 시간순으로 매판 직전 추정치로 예측: Brier(0.25 = 동전, 낮을수록 좋음), log loss(0.693 = 동전), 적중률(동률은 절반).
// 사람은 사이트와 같이 선수 탭 '이름'으로 묶는다(등급표가 이름 기준이라서).
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const json = f => { try { return JSON.parse(read(f)); } catch { return []; } };
const R = new Function('console', read('rating.js') + ';return { MODELS, allGames, idKey, TEAM_LANES };')({ assert() {} });

const players0 = json('data/players.json');
const name = new Map(players0.filter(r => r['이름']).map(r => [R.idKey(r['라이엇ID']), String(r['이름']).trim()]));
const who = id => id == null ? id : name.get(R.idKey(id)) ?? id;
const team = s => s.split(', ').map(who).join(', ');
const matches = json('data/matches.json').map(m => ({ ...m, '블루 팀': team(m['블루 팀']), '레드 팀': team(m['레드 팀']) }));
const HKEYS = [...R.TEAM_LANES.flatMap(l => [`승리 ${l}`, `패배 ${l}`]), 'MVP', 'ACE'];
const history = json('data/history.json').map(h => ({ ...h, ...Object.fromEntries(HKEYS.map(k => [k, who(h[k])])) }));
const players = players0.map(r => ({ ...r, '인원': who(r['라이엇ID']) }));
const grades = json('data/grades.json');
const games = R.allGames(matches, history, players);

// [시작, 끝) 경기 번호. 등급표 문서(07)의 검증 구간은 61~188판
const RANGES = [['51판~끝', 50, games.length], ['61~188판(07 문서 구간)', 60, 188], ['189판~끝(과거 기록 이후)', 188, games.length]];
console.log(`경기 ${games.length}판, 라인 정보 있는 경기 ${games.filter(g => g.lineup).length}판\n`);
for (const md of Object.values(R.MODELS)) {
  const t = Date.now(), ps = [];
  md.fit(games, { grades, onGame: (m, blue, red) => ps.push([md.winProb(blue, red), m['승리 진영'] === '블루' ? 1 : 0]) });
  const ms = Date.now() - t;
  const cols = RANGES.map(([label, a, b]) => {
    const s = ps.slice(a, b), n = s.length;
    const brier = s.reduce((x, [p, y]) => x + (p - y) ** 2, 0) / n;
    const ll = -s.reduce((x, [p, y]) => x + Math.log(Math.min(Math.max(y ? p : 1 - p, 1e-6), 1)), 0) / n;
    const hit = s.reduce((x, [p, y]) => x + (p === 0.5 ? 0.5 : (p > 0.5) === !!y), 0) / n;
    return `${label}: Brier ${brier.toFixed(3)} · log loss ${ll.toFixed(3)} · 적중 ${(hit * 100).toFixed(1)}%`;
  });
  console.log(`${md.name} (${ms}ms) — ${md.desc}\n  ${cols.join('\n  ')}`);
}

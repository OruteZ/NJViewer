// rating.js의 MODELS를 같은 데이터로 비교한다. 사용법: node compare_models.js
// 시간순으로 매판 직전 추정치로 예측했을 때의 Brier(0.25 = 동전 던지기, 낮을수록 좋음)와 적중률.
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const json = f => { try { return JSON.parse(read(f)); } catch { return []; } };
const R = new Function('console', read('rating.js') + ';return { MODELS, allGames };')({ assert() {} });
const matches = json('data/matches.json'), history = json('data/history.json');
const games = R.allGames(matches, history), SKIP = Math.min(50, Math.floor(games.length / 4));
console.log(`경기 ${games.length}판 (앞 ${SKIP}판은 초기값이라 점수에서 뺌)\n`);
for (const md of Object.values(R.MODELS)) {
  const t = Date.now(); let s = 0, hit = 0, n = 0, i = 0;
  md.fit(games, { onGame: (m, blue, red) => {
    if (i++ < SKIP) return;
    const p = md.winProb(blue, red), y = m['승리 진영'] === '블루' ? 1 : 0;
    s += (p - y) ** 2; hit += p === 0.5 ? 0.5 : (p > 0.5) === !!y; n++;
  } });
  console.log(`${md.name.padEnd(15)} Brier ${(s / n).toFixed(4)}  적중 ${(hit / n * 100).toFixed(0)}%  ${String(Date.now() - t).padStart(5)}ms  ${md.desc}`);
}

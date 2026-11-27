# 레퍼런스

근거 수준 표기: **[논문]** 동료 심사 논문·기술 보고서 · **[공식]** 개발사·기관 공식 문서 · **[구현]** 라이브러리·오픈소스 · **[사례]** 업계 서비스 설명 · **[비공식]** 블로그·취미 분석(참고용)

## 레이팅 모델 (02)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [논문] | Herbrich, Minka, Graepel. *TrueSkill™: A Bayesian Skill Rating System.* NIPS 20 (2006 기술보고서 MSR-TR-2006-80). https://papers.nips.cc/paper_files/paper/2006/file/f44ee263952e65b3610b8ba51229d1f9-Paper.pdf | 팀 결과 → 개인 실력, μ/σ, μ−3σ |
| [공식] | Microsoft Research, TrueSkill Ranking System (필요 판 수 표: 1:1 12판, 4:4 46판, 8:8 91판, 최대 3배). https://www.microsoft.com/en-us/research/project/trueskill-ranking-system/ | 수렴 판 수 |
| [논문] | Minka, Cleven, Zaykov. *TrueSkill 2: An improved Bayesian skill rating system.* MSR-TR-2018-8. https://www.microsoft.com/en-us/research/publication/trueskill-2-improved-bayesian-skill-rating-system/ | 개인 지표 결합, 예측 52%→68% |
| [논문] | Weng, Lin. *A Bayesian Approximation Method for Online Ranking.* JMLR 12:267–300 (2011). https://jmlr.org/papers/v12/weng11a.html | OpenSkill의 이론 |
| [구현] | openskill (npm, JS). https://www.npmjs.com/package/openskill | 채택 구현 |
| [구현] | openskill.py 문서 — 기본값 μ=25, σ=25/3, β=25/6, ordinal = μ − 3σ. https://openskillpy.readthedocs.io/en/latest/manual.html , https://openskillpy.readthedocs.io/en/latest/ordinal.html | 파라미터 |
| [논문] | Glickman. *Example of the Glicko-2 system* (기간당 10~15판 권장). http://www.glicko.net/glicko/glicko2.pdf · 개요: https://en.wikipedia.org/wiki/Glicko_rating_system | Glicko-2 부적합 근거 |
| [논문] | Huang, Weng, Lin. *Generalized Bradley-Terry Models and Multi-Class Probability Estimates.* JMLR 7:85–115 (2006). https://jmlr.org/papers/v7/huang06a.html (NIPS 2004판: *From Group Competition to Individual Skill*) | 팀 BT, 진영 효과 항 |
| [논문] | Sill. *Improved NBA Adjusted +/- Using Regularization and Out-of-Sample Testing.* MIT Sloan SAC 2010. https://www.sloansportsconference.com/research-papers/improved-nba-adjusted-using-regularization-and-out-of-sample-testing | RAPM, 릿지, 예측 검증 원칙 |
| [비공식] | Rosenbaum. *Measuring How NBA Players Help Their Teams Win.* 82games.com (2004) | APM 원형 |
| [공식] | FIDE Rating Regulations (2024): 신규 최소 5판 공개, 첫 30판 K=40. https://handbook.fide.com/chapter/B022024 | Elo 땜질 규칙, 배치 기간 |

## 팀 편성 (06)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [논문] | TrueSkill 논문(위) — 2팀 승리 확률, 매치 품질(무승부 확률 기반). 구현 참고: Python `trueskill` 문서 `quality()` https://trueskill.readthedocs.io/ | `predictWin`, 대안 지표 |
| [공식] | Blizzard, *Introducing Role Queue* (Overwatch, 2019) — 역할별 레이팅, 선택한 역할 레이팅으로 매칭, 역할별 배치 5판. https://overwatch.blizzard.com/en-us/news/23060961/ | 라인별 실력 근거 |
| [구현] | inhouse_bot 라인별 레이팅 탐색 스크립트(아래 실사례) — 조합별 예상 승률로 편성 | 라인 고려 편성 |
| [사례] | FiveThirtyEight, *How Our NFL Predictions Work* — 점수 차 배율 + 자기상관 보정. https://fivethirtyeight.com/methodology/how-our-nfl-predictions-work | 점수 차 활용 |
| [논문] | Abramowitz & Stegun, *Handbook of Mathematical Functions* (1964), 식 7.1.26 | `normCdf` 근사 |

## 실사례 (02·03·05)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [공식] | Riot Games, */dev: Matchmaking Real Talk* (2018). https://www.leagueoflegends.com/en-gb/news/dev/dev-matchmaking-real-talk/ | MMR은 승패 기반, 개인 지표 미사용 |
| [공식] | Riot Games, *MMR, Rank, and LP*. https://support.riotgames.com/league-of-legends/gameplay/mmr-rank-and-lp | MMR과 표시 티어 분리 |
| [공식] | Riot Games, */dev: MMR to Rank Distribution*. https://www.leagueoflegends.com/id-id/news/dev/dev-mmr-to-rank-distribution/ | 분포 설계 |
| [구현] | mrtolkien/inhouse_bot — LoL 디스코드 내전 봇, TrueSkill 기반. https://github.com/mrtolkien/inhouse_bot · 라인별 레이팅 탐색: https://gist.github.com/mrtolkien/ce6b006431b0d16e3f265e5a7779ab74 | 내전 실사례, 라인별 μ/σ |
| [논문] | De Bois et al. (PandaScore). *PandaSkill — Player Performance and Skill Rating in Esports: Application to League of Legends.* arXiv:2501.10049 (2025). https://arxiv.org/abs/2501.10049 · 코드: https://github.com/PandaScore/PandaSkill | 라인별 성과 모델 + OpenSkill |
| [공식] | Lichess FAQ — RD > 110이면 잠정(?). https://lichess.org/faq | 배치 중 표기 |
| [사례] | OP.GG, *OP Score explained*. https://help.op.gg/hc/en-us/articles/31088715328665-OP-Score-explained | 0~10점, MVP/ACE |
| [사례] | Sheep Esports, *Sheep Stats: introducing player scores* (2024). https://sheepesports.com/articles/introducing-player-scores/en | 정규분포 기반 점수, 맥락 보정 |
| [사례] | LoLalytics Tier List (승률·PBI·장인 승률). https://lolalytics.com/lol/tierlist/ | 챔피언 티어는 대표본 전제 |
| [비공식] | LoL 랭크 분포 집계: https://www.op.gg/statistics/tiers , https://esportstales.com/league-of-legends/rank-distribution-percentage-of-players-by-tier | 티어 분포 모양 |

## 소표본·수축 (04)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [논문] | Wilson, E. B. *Probable Inference, the Law of Succession, and Statistical Inference.* JASA 22(158):209–212 (1927) | Wilson 구간 |
| [비공식] | Evan Miller. *How Not To Sort By Average Rating* (2009). https://www.evanmiller.org/how-not-to-sort-by-average-rating.html | 하한으로 정렬 |
| [논문] | Efron, Morris. *Data Analysis Using Stein's Estimator and its Generalizations.* JASA 70(350):311–319 (1975) | 수축 추정이 개별 평균보다 정확 |
| [비공식] | David Robinson. *Understanding empirical Bayes estimation (using baseball statistics)* (2015). http://varianceexplained.org/r/empirical_bayes_baseball/ · 재게시: https://www.r-bloggers.com/2015/09/understanding-empirical-bayes-estimation-using-baseball-statistics/ | 베타-이항 보정 |
| [논문] | Brown, L. D. *In-season prediction of batting averages: A field test of empirical Bayes and Bayes methodologies.* Annals of Applied Statistics 2(1) (2008). https://arxiv.org/abs/0803.3697 | 경험적 베이즈 실증 |

## 퍼포먼스 점수 (03)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [논문] | Dawes, R. M. *The robust beauty of improper linear models in decision making.* American Psychologist 34(7):571–582 (1979) | 동일 가중 채택 |
| [비공식] | 프로 통계 용어(KP, DPM, GD@15): https://rft.gg/news/league-of-legends-esports-stats-guide | 지표 정의 |
| [비공식] | 초반 골드 차 → 승패 예측(정확도 ~72~75%, AUC 0.73~0.80, 학생 프로젝트): https://astro-wen.github.io/UCLA_C111_LoL/report.html , https://philip-chen6.github.io/LOL-analysis/ | 라인전 지표 보조 근거 (근거 수준 낮음) |

## 티어 경계 (05)

| 근거 | 출처 | 쓰인 곳 |
|---|---|---|
| [논문] | Fisher, W. D. *On Grouping for Maximum Homogeneity.* JASA 53(284):789–798 (1958) | 1차원 최적 분할 알고리즘 |
| [논문] | Jenks, G. F. *Optimal Data Classification for Choropleth Maps.* Univ. of Kansas Occasional Paper No. 2 (1977) · 개요: https://en.wikipedia.org/wiki/Jenks_natural_breaks_optimization | 자연 구분 |
| [구현] | jenkspy (Python). https://pypi.org/project/jenkspy/ | 교차 확인용 |

## 확인하지 못한 것 (정직하게 남김)

- OP Score, LoLalytics 티어의 **정확한 가중치·컷**은 비공개라 확인 불가.
- Sheep Esports 점수의 세부 산식은 검색 요약으로만 확인. 원문 미정독.
- TrueSkill 2 논문의 저자 전원·세부 수식은 MSR 페이지 요약 기준. 4단계 도입 시 원문 확인 필요.
- openskill.js의 `τ`·옵션 이름은 버전마다 다를 수 있음. 도입 시 README 확인.

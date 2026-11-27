# 02. 승패 기반 실력 레이팅

## 1. 풀어야 하는 문제

내전 기록에서 확실한 정답 신호는 **"이 5명이 저 5명을 이겼다"** 하나다. 여기서 **개인** 실력을 추정해야 한다.

- 같은 팀원이 강하면 내 승률이 부풀고, 상대가 강하면 깎인다 → 원시 승률은 팀운이 섞인 값.
- 내전은 매판 팀이 섞이므로, 여러 판을 모으면 "누구와 같이/누구를 상대로 이겼는가"로 개인 효과를 분리할 수 있다.

이 구조를 직접 모델링한 것이 **팀 레이팅 모델**이다.

공통 모형(Thurstone/Bradley-Terry 계열):

$$P(\text{A팀 승}) = \Phi\!\left(\frac{\sum_{i\in A}\mu_i - \sum_{j\in B}\mu_j}{\sqrt{2n\beta^2 + \sum_{k\in A\cup B}\sigma_k^2}}\right)\quad\text{또는}\quad \frac{1}{1+e^{-(\sum_A\mu - \sum_B\mu)/c}}$$

팀 실력 = 팀원 실력의 합. 개인마다 평균 `μ`(실력 추정치)와 `σ`(그 추정의 불확실성)를 갖고, `β`는 한 판 안에서의 경기력 흔들림, `n`은 팀당 인원(5)이다.
왼쪽은 TrueSkill 논문의 2팀 승리 확률(정규 CDF), 오른쪽은 로지스틱(Bradley-Terry) 형태다.

## 2. 후보 비교

| 기법 | 팀 지원 | 불확실성 | 업데이트 | 내전 적합도 | 비고 |
|---|---|---|---|---|---|
| Elo (팀 평균) | 임시방편 | 없음 | 온라인 | △ | K값을 감으로 정해야 함 |
| Glicko-2 | 없음(1:1) | RD + 변동성 | 기간 단위 | ✕ | 기간당 1인 10~15판 권장 |
| TrueSkill | 있음 | σ | 온라인 | ○ | Xbox Live 표준, Microsoft 상표 |
| TrueSkill 2 | 있음 + 개인 지표 | σ | 온라인 | 4단계 | Halo 5 등. 모델 복잡 |
| **OpenSkill (Weng-Lin)** | 있음 | σ | 온라인, 닫힌 형태 | **◎** | JS 라이브러리 있음, 오픈 라이선스 |
| 팀 Bradley-Terry (MLE) | 있음 | 별도 계산 | 배치 | ○ (검증용) | 진영 효과 항 추가 가능 |
| RAPM (릿지 회귀) | 있음 | 정규화로 수축 | 배치 | ○ (검증용) | 공선성(같은 팀 반복)에 강함 |

### 2.1 Elo
- 기대 승률 `E = 1 / (1 + 10^((R_B − R_A)/400))`, 업데이트 `R' = R + K(S − E)`.
- 팀에서는 보통 팀 평균 레이팅으로 계산 후 전원에게 같은 Δ를 준다.
- **약점: 불확실성이 없다.** 신규와 고인물이 같은 K로 움직인다. FIDE는 이를 "첫 30판은 K=40, 이후 K=20"처럼 판 수 규칙으로 땜질한다(FIDE Rating Regulations 2024). 이 땜질을 원리적으로 처리한 것이 아래 베이지안 계열이다.

### 2.2 Glicko-2 (Glickman)
- 레이팅 + RD(레이팅 편차) + 변동성 σ. `레이팅 ± 2RD`가 약 95% 구간.
- Glickman 본인이 "레이팅 기간당 1인 평균 10~15판 이상일 때 가장 잘 동작"한다고 명시. 내전은 하루 몇 판이고 **1:1 모형이라 팀을 직접 다루지 않는다** → 부적합.
- 단, **Lichess의 "RD > 110이면 잠정(?) 표시"** 같은 운영 관행은 그대로 차용한다(04).

### 2.3 TrueSkill (Herbrich, Minka, Graepel — NIPS 2006)
- Elo의 일반화. 팩터 그래프 + 근사 메시지 패싱으로 **팀 결과에서 개인 실력 분포를 추론**. 무승부, 다팀 지원.
- Halo 베타 데이터로 평가, Xbox Live 매치메이킹에 사용.
- 랭크 표시는 보수적 추정치 `μ − 3σ`(04).
- 필요한 판 수(1인당 최소): 1:1 12판, 4:4 46판, 8:8 91판. 실제로는 최대 3배 (Microsoft Research TrueSkill 페이지).

### 2.4 TrueSkill 2 (Minka et al., MSR-TR-2018-8)
- 개인 성적(킬·데스 등)을 팀 기여 가중치로 쓰고, 이탈·파티·모드 간 상관 등을 추가.
- Halo 5 데이터에서 승패 예측 정확도 **68% vs 기존 52%**. Gears of War 4부터 Halo 5, Gears 5, Halo Infinite, Forza Motorsport에 적용.
- 내전에 바로 쓰기엔 모델 파라미터가 많고 수백 판 이상의 학습 데이터가 필요 → **4단계(고도화) 후보**.

### 2.5 OpenSkill / Weng-Lin (Weng & Lin, JMLR 2011) — **채택**
- "k팀 게임을 여러 개의 2팀 게임으로 보고, 기댓값을 근사해 **닫힌 형태의 업데이트식**을 유도". TrueSkill과 정확도는 대등하고 속도·코드량은 훨씬 작다고 논문이 보고.
- 구현: `openskill` (npm, JS), `openskill` (PyPI, JS 포팅), C#·Lua·Ruby 등. 기본 모델 Plackett-Luce, 대안으로 Bradley-Terry Full/Part, Thurstone-Mosteller.
- 기본값: `μ = 25`, `σ = 25/3 ≈ 8.33`, `β = 25/6`. `ordinal(r) = μ − 3σ`.
- 실사례: **PandaSkill (PandaScore, arXiv 2501.10049)** — 프로 LoL 5년치 경기에 OpenSkill을 적용, 기존 방법보다 승패 예측과 전문가 평가 일치도가 높다고 보고.

### 2.6 팀 Bradley-Terry (Huang, Weng, Lin — JMLR 2006)
- 개인 비교를 팀 비교로 확장한 일반화 BT. 확장으로 **개인 가중치, 홈 어드밴티지(=진영 효과), 무승부, 다팀** 제시.
- 전체 기록을 한 번에 최대우도로 푸는 배치 방식 → 경기 순서에 무관. **온라인 OpenSkill 결과의 교차 검증용**으로 적합.

### 2.7 RAPM — 농구의 Regularized Adjusted Plus-Minus (Sill, MIT Sloan 2010)
- 코트 위 10명을 더미 변수로 두고 득실 마진을 회귀(Rosenbaum 2004의 APM). Sill은 OLS 대신 **릿지(L2)로 계수를 0쪽으로 수축**시키고 λ를 교차검증으로 고르며, **out-of-sample 예측력**을 기준으로 삼았다.
- 내전 대응: 행 = 경기, 열 = 플레이어(+1 블루 / −1 레드 / 0 불참), 목표 = 승패(로지스틱) 또는 `블루 골드 − 레드 골드`(선형). 릿지가 "같은 5명이 계속 같이 나오는" 공선성(01 §3.2)을 완화한다.
- 계수 해석이 직관적이라 **"이 사람이 들어가면 팀 골드가 평균 +X"** 같은 보조 지표로도 쓸 수 있다.

## 3. 실사례에서 배울 점

| 사례 | 무엇을 하는가 | 우리에게 주는 시사점 |
|---|---|---|
| **Riot (LoL 랭크)** | 숨겨진 MMR + 보이는 LP/티어를 분리. 큐마다 MMR 별도. "팀이 함께 이기고 진다"는 이유로 개인 KDA를 MMR에 넣지 않는다고 설명 | 티어는 **승패 기반**, 개인 지표는 별도. 내부 점수와 표시 티어를 분리해도 된다 |
| **inhouse_bot (LoL 디스코드 내전 봇)** | TrueSkill 기반, 보수적 추정치를 MMR로 표시. 탐색 스크립트에서 **라인별 μ/σ**를 따로 두고 팀 조합별 예상 승률로 매칭 | 라인별 레이팅은 유용하지만 판 수가 라인 수만큼 쪼개진다 → 판이 충분히 쌓인 뒤(4단계) |
| **Xbox Live / Halo (TrueSkill)** | `μ − 3σ` 표시, 신규 유저 빠른 수렴 | 정렬 기준과 배치 개념 |
| **PandaSkill (프로 LoL)** | 라인별 ML 모델로 개인 성과 추정 → OpenSkill에 투입. 지역 간 비교용 메타 레이팅 | 승패 + 성과 결합은 데이터가 많을 때 효과. 우리 규모에선 4단계 |
| **Lichess (Glicko-2)** | RD > 110이면 `?` 표시, 장기 미접속 시 다시 잠정 | 배치 중/휴면 표기 규칙 |

## 4. 채택안 상세

**모델:** OpenSkill, 기본 Plackett-Luce(2팀이면 Bradley-Terry Full과 사실상 같은 결과. 비교 후 Brier 점수가 나은 쪽).

**절차:**
1. 모든 플레이어 `rating()`으로 시작 (`μ=25, σ=8.33`).
2. `matches.json`을 `날짜 + 시작 시각` 오름차순으로 재생(replay). 매 경기 `[블루 5명], [레드 5명]`을 승패 순서로 `rate()`.
3. 페이지 로드마다 처음부터 다시 계산한다. 경기 수천 판까지 밀리초 단위라 저장할 필요 없음.
4. 표시값: `ordinal = μ − 3σ`. 정렬도 이것으로.
5. 실력 변화(폼 변화) 반영: 매 경기 전 `σ`를 약간 늘리는 동적 항 `τ`(TrueSkill/OpenSkill 공통 개념) 사용. 기본값으로 시작하고 README의 검증 절차로 조정.

**스케치 (빌드 없는 정적 사이트 기준):**

```js
// <script type="module"> 필요. 버전별 API 차이가 있으니 도입 시 README 확인.
import { rating, rate, ordinal } from 'https://cdn.jsdelivr.net/npm/openskill@4/+esm';

const byTime = [...matches].sort((a, b) => (a['날짜'] + a['시작 시각'].padStart(5, '0')).localeCompare(b['날짜'] + b['시작 시각'].padStart(5, '0')));
const R = new Map();
const get = id => R.get(id) ?? rating();
for (const m of byTime) {
  const blue = m['블루 팀'].split(', '), red = m['레드 팀'].split(', ');
  const [win, lose] = m['승리 진영'] === '블루' ? [blue, red] : [red, blue];
  const [w, l] = rate([win.map(get), lose.map(get)]);   // 첫 팀이 1등
  win.forEach((id, i) => R.set(id, w[i]));
  lose.forEach((id, i) => R.set(id, l[i]));
}
// 표시: ordinal(R.get(id)), 불확실성: R.get(id).sigma
```

주의: `시작 시각`이 `0:19`처럼 한 자리 시(時)라 문자열 정렬 시 패딩 필요. 자정 넘긴 경기는 `날짜`가 이미 다음 날로 기록되어 있어 그대로 정렬하면 된다.

**지금 하지 않는 것 (YAGNI):**
- 라인별 레이팅 — 1인당 7판을 5개로 쪼개면 라인당 1~2판. 4단계에서.
- 개인 지표 가중 — 승패와 이중 계산 위험(03). 4단계에서 TrueSkill 2/PandaSkill 방식으로.
- 진영 보정 — 표본이 쌓여 블루 승률이 Wilson 구간상 50%를 벗어날 때.

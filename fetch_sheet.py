"""구글 시트의 '웹에 게시'된 CSV를 읽어 data/*.json으로 저장한다.

사용법: py fetch_sheet.py
"""
import csv
import io
import json
import pathlib
import urllib.request

# 시트의 "파일 > 공유 > 웹에 게시"에서 탭별로 CSV 링크를 받아 붙여넣는다.
# 이름표(실명) 탭은 게시하지 않는다. 저장소가 public이다.
SHEETS = {
    "matches": "https://docs.google.com/spreadsheets/d/e/2PACX-1vQUV89pVdk6aIXyXsh22pdXUniQIopkJ2VCitihtkznJrzBYL7bzs8kbBRjgQuFVGjn-iE5namIkyFG/pub?gid=337268505&single=true&output=csv",  # 경기
    "players": "https://docs.google.com/spreadsheets/d/e/2PACX-1vQUV89pVdk6aIXyXsh22pdXUniQIopkJ2VCitihtkznJrzBYL7bzs8kbBRjgQuFVGjn-iE5namIkyFG/pub?gid=67099655&single=true&output=csv",  # 선수
    # 비워 둠: data/history.json은 과거 수기 기록 188판을 한 번 변환해 넣은 고정 파일이다(06 §8.3).
    # 링크를 넣으면 매시 덮어쓴다 — 그 탭은 모든 칸이 라이엇ID나 '과거멤버N'이어야 통과한다.
    "history": "",
}

OUT = pathlib.Path(__file__).parent / "data"

# 선수 탭의 '이름' 열은 화면 표시·계정 묶기에 쓴다. 실명 공개를 원치 않는 멤버는 시트에서 별명을 적는다.


def convert(value: str):
    """CSV 문자열을 숫자/None/문자열로 바꾼다."""
    if value == "":
        return None
    for cast in (int, float):
        try:
            return cast(value)
        except ValueError:
            pass
    return value


def parse(text: str) -> list[dict]:
    return [{k: convert(v) for k, v in row.items()} for row in csv.DictReader(io.StringIO(text))]


def bad_history_cells(rows: list[dict]) -> list[str]:
    """기록ID 탭에서 라이엇ID('#' 포함)나 '과거멤버N'이 아닌 칸의 위치. 실명이 새어 나가는 것을 막는다.
    MVP/ACE는 2026-11-28 이후 기록하지 않으므로 빈 칸을 허용한다.
    값은 돌려주지 않는다 — Actions 로그도 public이다."""
    return [f"{i + 2}행 {k}" for i, r in enumerate(rows) for k, v in r.items()
            if k != "날짜" and not (k in ("MVP", "ACE") and v is None)
            and not (isinstance(v, str) and ("#" in v or v.startswith("과거멤버")))]


def main():
    OUT.mkdir(exist_ok=True)
    for name, url in SHEETS.items():
        if not url:
            print(f"{name}: 링크가 비어 있어 건너뜀")
            continue
        with urllib.request.urlopen(url) as res:
            rows = parse(res.read().decode("utf-8"))
        if name == "history" and (bad := bad_history_cells(rows)):
            raise SystemExit(f"history: 라이엇ID가 아닌 칸 {len(bad)}개 — 이름표에 없는 사람이 있습니다. 저장하지 않음. 위치: {', '.join(bad[:10])}")
        (OUT / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{name}: {len(rows)}줄 → data/{name}.json")


assert parse("game_id,win,gold,name,이름\n7,1,1500.5,,홍길동\n") == [{"game_id": 7, "win": 1, "gold": 1500.5, "name": None, "이름": "홍길동"}]
assert bad_history_cells(parse("날짜,승리 탑,MVP,ACE\n26.01.10,a#KR1,과거멤버1,(미등록)\n26.01.11,홍길동,b#1,\n26.11.30,c#1,,\n26.11.30,,,\n")) == ["2행 ACE", "3행 승리 탑", "5행 승리 탑"]
if __name__ == "__main__":
    main()

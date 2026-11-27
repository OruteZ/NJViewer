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
}

OUT = pathlib.Path(__file__).parent / "data"

# 실명 열. public 저장소에 올라가지 않도록 JSON에서 뺀다.
DROP = {"이름"}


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
    return [{k: convert(v) for k, v in row.items() if k not in DROP} for row in csv.DictReader(io.StringIO(text))]


def main():
    OUT.mkdir(exist_ok=True)
    for name, url in SHEETS.items():
        if not url:
            print(f"{name}: 링크가 비어 있어 건너뜀")
            continue
        with urllib.request.urlopen(url) as res:
            rows = parse(res.read().decode("utf-8"))
        (OUT / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{name}: {len(rows)}줄 → data/{name}.json")


assert parse("game_id,win,gold,name,이름\n7,1,1500.5,,홍길동\n") == [{"game_id": 7, "win": 1, "gold": 1500.5, "name": None}]

if __name__ == "__main__":
    main()

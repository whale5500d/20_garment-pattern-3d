# 20_garment-pattern-3d

옷 사진을 도식화·패턴 전개도로 만들고, 패턴 조각을 3D 마네킹에 입혀 보는 프로젝트.

## 데모

**2단계 3D 입히기**: 예시 폴로 셔츠 패턴을 마네킹에 입히는 화면 ([MP4](docs/media/drape_3d.mp4))

![패턴 3D 입히기 데모](docs/media/drape_3d.gif)

**1단계 패턴 전개도**: 예시 보기로 폴로 셔츠 전개도를 그리는 화면 ([MP4](docs/media/pattern_flat.mp4))

![패턴 전개도 데모](docs/media/pattern_flat.gif)

## 구성

| 폴더 | 내용 |
|---|---|
| `pattern-flat/` | 1단계. 옷 사진을 Claude에 보내 앞/뒤 도식화와 패턴 JSON(`garment-flat-v1`)을 받아 SVG로 렌더링 |
| `drape-3d/` | 2단계. 패턴 JSON의 조각을 3D로 배치·봉제·드레이핑 시뮬레이션 |

## 실행 방법

```bash
cd pattern-flat && python -m http.server 8000   # 또는 drape-3d
```

- `pattern-flat/index.html`: 사진에서 패턴을 생성하는 기능은 Claude 아티팩트 런타임(`window.claude`)에서만 동작. 로컬에서는 내장 예시(폴로 셔츠) 보기만 가능.
- `drape-3d/index.html`: 로컬 브라우저에서 단독 실행 가능. 패턴 JSON을 불러와 3D로 확인.
- `drape-3d/garment_simulator.js`: 천 시뮬레이션 로직, `page_template.html`: 페이지 템플릿.
- `drape-3d/test_patterns/`: 셔츠·코트·스커트 등 테스트 패턴. `make_variants.py`, `make_more.py`로 `pattern-flat/example_pattern.json`에서 변형 생성.
- PNG 파일은 렌더링 결과 확인용 스크린샷.

# 닥스의 서바이버 G.8.Q3 검증

2026-12-04 Windows 11에서 확인했다. 구현은 `src/features/games/survivor/`, 게임 아트는 `src/assets/brand/survivor-*.webp`, 한·영 문구는 `src/lib/i18n/catalogs/games.*.json`에 있다.

## 전투 밸런스

`tests/native/survivor-balance.ts`의 `simulate(seed)`를 Vite로 불러 실행했다. 영구 강화 없이 같은 이동·카드 선택 정책을 사용했다. 이 정책은 수동 회피를 쓰지 않는다. 첫 카드는 4.60~9.45초에 나왔고 다섯 판 모두 3·6스테이지 보스를 처치했다. 시간은 전투 시계 기준이다.

| 시드 | 3스테이지 보스전 | 6스테이지 보스전 | 7스테이지 진입 레벨 |
|---:|---:|---:|---:|
| 1 | 16.3초 | 10.8초 | 36 |
| 42 | 11.9초 | 9.6초 | 35 |
| 2026 | 8.4초 | 7.6초 | 36 |
| 11305 | 15.8초 | 13.3초 | 37 |
| 71037 | 16.0초 | 11.3초 | 37 |

60초 웨이브의 28~39초 구간은 일반 적 출현을 줄이고, 마지막 10초는 기본 출현 속도의 1.55배로 높였다. 6스테이지부터 보스는 착지점을 고정해 예고한 뒤 여덟 방향으로 탄을 발사한다. 장비가 성장한 다섯 판 모두 두 번째 보스의 처치 시간이 첫 번째보다 짧았다.

## 검증 범위

- 작업 브랜치의 Windows 프런트엔드에서 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test -- --maxWorkers=4`를 실행했다. Vitest 1,854개 통과, 기존 조건부 테스트 1개 건너뜀.
- `npx playwright test tests/ui/survivor.spec.ts tests/ui/survivor-profile.spec.ts tests/ui/survivor-quality.spec.ts`로 Chromium에서 쉼터의 구매·환불·저장, 360·560·1280px 레이아웃, 밝은·어두운 테마, 지역 네 곳, 모션 줄이기, 카드 선택, 키보드·포인터 회피와 일시정지를 확인했다. 23개 통과.
- `npm run tauri -- build --debug --no-bundle`로 빌드한 Windows 앱을 격리된 데이터 폴더에서 `launchNativeApp`으로 실행했다. 실제 도구 메뉴에서 쉼터를 열고 상품 그림 7개, 새 도전, Space 회피와 재사용 대기, 첫 성장 카드의 그림과 선택, 일시정지, 포기 정산과 쉼터 복귀를 확인했다.
- G.8.6의 사람 플레이 평가, 장시간 메모리·절전, Mac 실기기와 전체 플레이의 60FPS 평가는 남아 있다.

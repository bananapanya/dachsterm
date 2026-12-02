# G.1 기본 미니게임 플레이 개선

2026-12-01 Windows 11에서 `dev`의 `23c5086`을 기반으로 변경한 작업 트리를 검사했다.

| 게임 | 변경 파일 | 확인한 동작 |
| --- | --- | --- |
| 블록 퍼즐 | `BlocksGame.tsx`, `engines.ts` | C로 한 번 보관하고 착지 후 다시 교환한다. 회전한 조각도 교환하면 기본 방향으로 나오며 묶음 경계에서도 다음 블록이 보인다. |
| 스네이크 | `GamePane.tsx`, `engines.ts`, `classicControls.ts` | 한 이동 간격에 위·왼쪽을 누르면 다음 두 칸에서 차례로 돈다. 몸통의 연결과 머리 방향을 표시한다. |
| 2048 | `TilesGame.tsx`, `tiles.ts`, `classicControls.ts` | 드래그로 두 타일을 합친 뒤 방향키로 연속 이동한다. 이동 출발점·합체·새 타일을 표시하고 동작 줄이기 설정을 따른다. |
| 지뢰찾기 | `GamePane.tsx`, `engines.ts` | 숫자와 주변 깃발 수가 맞으면 이웃을 한 수에 연다. 깃발 위치가 틀린 경우 패배하며 밟은 지뢰와 잘못 표시한 깃발을 구분한다. |

소스 파일은 `src/features/games/` 아래에 있다. `classicGames.css`는 네 게임의 판과 점수판을 배치하고, `DirectionPad.tsx`는 화면 버튼을 눌러도 게임판에 포커스를 유지한다.

| 명령 | 결과 |
| --- | --- |
| `npx playwright test tests/ui/games.spec.ts` | 수정 전 5/5, 수정 후 8/8. 360·560·1280px, 판 유지, 입력, 기록, 테마 전환, 동작 줄이기를 확인했다. |
| `npx vitest run src/features/games --testTimeout=60000` | 게임 단위 테스트 202/202. |
| `npx playwright test tests/ui/games.spec.ts tests/ui/snack.spec.ts tests/ui/dachs-games.spec.ts --workers=2` | 마지막 UI 테스트 두 건을 추가하기 전 18/18. 추가한 두 건은 위 8/8에 포함된다. |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | 모두 종료 0. |
| `npm run tauri -- build --debug --no-bundle` | Windows 디버그 앱 빌드 성공. |
| `node scripts/test-games-native.mjs` | 실제 WebView2에서 블록 보관과 낙하, 기본 4종 및 닥스 게임 2종, 일시정지·기록 보존·탭 복귀·로컬 PowerShell 입력 격리 확인. 종료 0. |

`scripts/test-games-native.mjs`는 위 실행 뒤, npm 스크립트에 연결되지 않은 검사 스크립트를 정리한 `dev`와 합치면서 지웠다(의존하던 `verify-adventure-native.mjs`가 먼저 지워졌다). 실제 앱의 게임 검사를 다시 돌리려면 스크립트를 새로 쓰고 npm 스크립트에 연결한다.

남은 G.1 검증은 Mac 실기기다. MacBook에서 `mac-verify`로 앱을 열고 방향 버튼을 누른 직후의 키보드 입력, 트랙패드 드래그, 동작 줄이기와 탭 전환 후 재개를 확인한다.

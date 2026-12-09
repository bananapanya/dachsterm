# G.5 간식 타임 검증

2026-12-09, Windows x64에서 `d1e90352` 위 G.5 미커밋 변경을 검사했다.

- `./scripts/verify-windows.ps1 -Only web`으로 타입, 린트, 포맷, 전체 단위 테스트 2,409건, 프로덕션 빌드와 npm 감사를 통과했다.
- `npx playwright test tests/ui/snack.spec.ts tests/ui/dachs-games.spec.ts --workers=3`으로 Chromium 15건을 통과했다. 너비 360·560·1280px, 키보드·드래그·버튼, 대시 재충전, 자동 일시정지, 45초 정산, 테마·동작 줄이기, 탭 복귀와 종료 후 회수를 확인했다.
- `npx vitest run src/features/games/dachsEngines.test.ts` 15건을 통과했다. 너비 360·900에서 실제 낙하 순서대로 닥스를 움직여 세 주문을 모두 완성하고 주문 보너스 180점을 받았다. 구간 전환, 보너스 중복 방지, 놓친 간식·피해 처리, 대시의 이동 거리와 벽 충돌도 검사했다.

`DachsGames.tsx`는 플레이할 때만 프레임 콜백을 등록하고 화면을 최대 초당 30회 갱신한다. 물리는 최대 1/120초 간격으로 진행한다. `SnackScenery.tsx`는 구간과 너비가 같으면 배경을 재사용하고, `SnackScene.tsx`는 같은 낙하물 그림을 SVG 참조로 공유한다. 한 판에서 낙하물과 일시 효과는 각각 12개까지 유지한다.

## Windows 실제 앱 메모리

`npm run tauri -- build --debug --no-bundle` 후 `npm run test:snack-native -- --soak`로 한 판 정산·재시작·대시를 확인하고, 게임을 열어 낙하물이 나타나면 탭을 닫는 과정을 100회 반복했다. 같은 새 게임 코드로 원본 PNG(2,142,371바이트)와 표시 크기에 맞춘 WebP(111,418바이트)를 각각 측정했다. Windows 앱 상태 막대의 메모리 수치는 앱과 자식 프로세스의 합계다.

| 탭 종료 횟수 | 원본 그림 사용 시 앱 전체 | 최종 앱 전체 | 최종 WebView | 최종 JS 힙(GC 후) |
|---|---:|---:|---:|---:|
| 5 | 185 MB | 177 MB | 158 MB | 8.94 MiB |
| 15 | 212 MB | 181 MB | 161 MB | 9.08 MiB |
| 30 | 242 MB | 173 MB | 153 MB | 9.20 MiB |
| 60 | 329 MB | 181 MB | 161 MB | 9.35 MiB |
| 100 | 356 MB | 185 MB | 166 MB | 9.47 MiB |

최종 빌드에서 100회 모두 닫힌 게임판·낙하물의 약한 참조가 해제됐다. 위 다섯 시점 모두 DOM 노드 548개, 리스너 264개였고 탭 종료 뒤 300ms 동안 애니메이션 콜백은 0회였다. 자동 검사 중 다른 창이 포커스를 가져가면 게임이 정상적으로 일시정지하므로 Windows 검사에서는 CDP로 포커스를 고정하고 별도의 blur 이벤트로 정지를 검사한다.

Mac 실기기에서는 새 세 구간과 대시를 아직 확인하지 않았다. Apple Silicon에서 `npm run tauri -- build --debug --no-bundle` 후 `npm run test:snack-native`로 확인한다. 이전판의 [Mac 측정 기록](macos-readiness.md#g5-간식-타임)도 남아 있다.

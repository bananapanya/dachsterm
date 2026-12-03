# G.7 닥스의 모험 수호자전

2026-12-04 Windows에서 확인했다. 전투 규칙은 `src/features/games/adventureGuardian.ts`, 공격 표시는 `GuardianAttackView.tsx`, 지역별 그림과 제작 지시문은 [모험 리소스](../../src/assets/adventure/README.md)에 있다. 물기·밟기·쉼터·점수 규칙은 [사용자 안내](../user-guide.md#닥스의-모험)에 있다.

## 난이도 실측

시드 42에서 각 지역의 경기장 입구에 체력 5로 진입해 제품 엔진을 초당 60번 진행했다. 보스에게 접근해 착지할 때마다 점프하고 물기를 반복하는 입력과, 표시된 착지점·분출 지점을 벗어나고 돌진과 파동을 점프로 넘은 뒤 회복 중에 접근해 무는 입력을 비교했다.

| 도전 난이도 | 바람숲 | 물길 유적 | 수정 동굴 | 눈바람 고개 |
|---|---|---|---|---|
| 접근·점프·물기 반복 | 패배 | 승리 | 패배 | 패배 |
| 예고에 맞춰 회피한 뒤 반격 | 승리 | 승리 | 승리 | 승리 |

같은 시드의 산책에서는 점프·물기 반복으로 네 수호자를 모두 이겼다. 위 결과는 정해진 입력에 대한 엔진 측정이다. 사람이 느끼는 경고의 가독성과 반격 타이밍은 직접 플레이해 확인할 항목이다.

## Windows 검사

`dev`의 `be1a86f`를 기반으로 한 G.7 미커밋 작업 트리에서 검사했다.

| 명령 | 결과 |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run format:check` | 통과 |
| `npm test -- --maxWorkers=3` | 전체 1,883개 통과, 1개 건너뜀. 모험에서는 네 지역 × 시드 5개의 일반 조작 완주, 예고·실제 공격의 판정과 회피, 체력 절반 이후 연속 공격, 무적·재도전, 발도장 중복 보상 방지, 좁은 경기장의 시야를 확인했다. |
| `npx playwright test tests/ui/adventure-random.spec.ts tests/ui/dachs-games.spec.ts tests/ui/games.spec.ts --workers=2` | Chromium 22개 통과. 360px와 1280px에서 키보드로 숲 수호자의 고유 공격과 연속 공격을 거쳐 다음 구간에 진입했다. |
| `npm run tauri -- build --debug --no-bundle`, `npm run test:adventure-native` | Windows 디버그 앱 빌드 및 WebView2 검사 통과. 도구 메뉴로 게임을 열고 네 지역의 내장 그림 디코딩, 도전 난이도, 이동·점프·일시정지·재개를 확인했다. |

Mac 실기기 확인은 대기 중이다. MacBook에서 도전 난이도로 수호자전에 들어가 공격 예고와 효과음, 탭 복귀 후 재개를 확인한다.

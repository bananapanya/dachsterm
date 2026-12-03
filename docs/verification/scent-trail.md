# G.10 닥스의 간식 골목

2026-12-04 Windows에서 검사했다. 게임과 삽화는 `src/features/games/scent/`, 메뉴 등록은 `catalog.ts`와 `GamePane.tsx`, 한국어·영어 문구는 `src/lib/i18n/catalogs/games.*.json`에 있다.

| 골목 | 간식·뼈다귀 합계 | 특징 |
| --- | ---: | --- |
| 아침 빵집 | 83 | 고양이 두 마리, 모퉁이 회전 연습 |
| 유리 온실 | 113 | 가운데 줄 좌우를 잇는 통로 |
| 노을 시장 | 115 | 세 번째 고양이가 구석을 지킴 |
| 달빛 부두 | 135 | 높이가 다른 두 줄의 통로 |
| 별빛 등대 | 178 | 가장 큰 미로와 네 모퉁이의 황금 뼈다귀, 완주 엔딩 |

## Windows 검사

`dev` 병합 커밋 `d8f7ca8`에서 아래 검사를 실행했다. 제품 엔진으로 방향 입력 경로를 구한 뒤 Chromium의 게임 탭에서 같은 입력을 재생했다. 재생 중에는 프레임 시각만 고정했다. 각 골목의 간식 수와 최종 9,540점이 엔진 결과와 일치했다. 노을 시장에서 1회 잡힌 뒤 재개했고 다섯 번째 골목에서 승리 화면과 출발지 해금을 확인했다. 난이도와 재미에 대한 사람 평가는 별도다.

| 명령 | 확인한 범위 |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | 프런트엔드와 테스트 정적 검사 |
| `npm test -- --maxWorkers=4` | 1,867개 통과, 1개 건너뜀. 새 엔진 검사는 다섯 미로의 연결성, 선입력·즉시 반전, 터널, 충돌·콤보, 재도전, 완주와 엔딩을 다룬다. |
| `npx playwright test tests/ui/scent-game.spec.ts tests/ui/games.spec.ts tests/ui/navigation.spec.ts --workers=2` | Chromium 14개 통과. 새 게임은 360·1280px, 한국어·영어, 입력·정지·탭 복귀·기록·해금한 출발지 선택을 검사한다. |
| `npm run tauri -- build --debug --no-bundle`, `npm run test:scent-native` | Windows 디버그 앱의 도구 메뉴에서 열고 방향키, 점수 증가, 정지·재개, Esc 복귀, 같은 탭으로 재진입, 최고 기록 보존을 확인한다. |

Mac 실기기 확인은 대기 중이다. MacBook에서 게임 탭을 열고 트랙패드 스와이프, 터널 통과, 포커스 이탈 후 재개와 효과음을 확인한다.

## 삽화 원본

안내판은 내장 ImageGen으로 그린 해안 마을 파노라마 한 장의 서로 다른 구간을 사용한다. 배포용 파일은 [coastal-walk.webp](../../src/features/games/scent/coastal-walk.webp)다. 게임판의 닥스는 기존 모험 동작 아틀라스를 공유한다.

<details>
<summary>파노라마 생성 지시문</summary>

Use case: illustration-story. Asset type: single horizontal panorama for a cozy dachshund maze arcade game; stage postcards are individual crops across the same picture. Paint a continuous miniature coastal town from left to right with five evenly spaced focal points: (10%) a coral awning corner bakery with glowing croissants, (30%) a mint glass conservatory with hanging plants, (50%) a lively sunset produce market with striped stalls, (70%) an indigo moonlit harbor pier with a tiny fishing boat, (90%) a lit vermilion-and-cream lighthouse. These five distinct central landmarks all sit at mid-height and remain readable as individual square-ish crops. One continuous winding cobbled walking path along the lower third. A tiny long-haired cream dachshund sniffing outside the bakery. Wide landscape 3:1 panoramic full bleed, from golden morning at the left into deep twilight at right. Beautiful hand-painted vintage railway travel poster, gouache on fine grain paper, confident silhouette, simple shapes, rich storybook color, restrained ink outlines, close enough to see individual shop windows. No typography, no panels or dividers, no border, no interface, no letters, no watermarks.

</details>

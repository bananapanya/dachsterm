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

- `be1a86f`와 그 위의 최종 이펙트·지형 수정본(커밋 전)에서 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test -- --maxWorkers=4`를 실행했다. Vitest 1,872개 통과, 기존 조건부 테스트 1개 건너뜀.
- `npx playwright test tests/ui/survivor.spec.ts tests/ui/survivor-profile.spec.ts tests/ui/survivor-quality.spec.ts`로 Chromium에서 쉼터의 구매·환불·저장, 360·560·1280px 레이아웃, 밝은·어두운 테마, 지역 네 곳, 모션 줄이기, 카드 선택, 키보드·포인터 회피와 일시정지를 확인했다. 진화 번개와 깃털이 각각 독립적으로 화면에 그려지는 검사와 소수 배율에서 배경 타일 경계가 비지 않는 검사를 포함해 최종 24개 통과.
- `npm run tauri -- build --debug --no-bundle`로 빌드한 Windows 앱을 격리된 데이터 폴더에서 `launchNativeApp`으로 실행했다. 실제 도구 메뉴에서 쉼터를 열고 상품 그림 7개, 새 도전, Space 회피와 재사용 대기, 첫 성장 카드의 그림과 선택, 일시정지, 포기 정산과 쉼터 복귀를 확인했다.
- G.8.6의 사람 플레이 평가, 장시간 메모리·절전, Mac 실기기와 전체 플레이의 60FPS 평가는 남아 있다.

<details>
<summary>내장 ImageGen으로 제작한 게임 아트와 생성 프롬프트</summary>

[쉼터 배너](../../src/assets/brand/survivor-shelter.webp)

> Wide landscape storybook game key art for the woodland shelter store in Dachs Survivor. A small cream long-haired dachshund explorer, clear long body and soft floppy ears, teal scarf, at a warmly lit wooden trading post with hanging brass lanterns, canvas awning, small acorns, bone boomerangs and satchel on the counter. Dusk forest, layered dark pine-green foliage, amber shafts of light. Premium hand-painted gouache fantasy game illustration, sharp expressive silhouette, rich ink edging, joyful adventurous mood. Wide horizontal composition with the dog's face and shop grouped on the right two thirds, left side quiet forest undergrowth, no words, no typography, no interface or borders. Fit the important action in the central horizontal band.

[상점과 카드 아이템](../../src/assets/brand/survivor-items.webp)

> Game production INVENTORY ITEM ATLAS. Square canvas, exactly 4 columns and 4 rows of EQUAL sized square tiles edge to edge, perfect fully regular grid. 16 beautifully crafted, visually distinct LARGE centered painted RPG trinket icons for a woodland dachshund adventure. Each centered on the same deep forest-green matte tile background with subtle centered ambient glow, NO frame or separators or writing. Keep each object isolated, 15% padding. Ink outlines, warm storybook gouache, carved wood and brass materials, expressive shape, bold highlights, readable at 56px. Exact row order left-to-right: row 1 red heart in brass pendant; ivory canine fang charm; brass compass with teal needle; leather pouch spilling gold coins. Row 2 glowing blue paw print; golden acorn with two leaves; two teal playing cards with looping arrows; ivory bone boomerang. Row 3 turquoise concentric magical sound waves; sapphire satellite orb with small gold moons; jagged golden lightning bolt with blue sparks; purple flying feather dart. Row 4 fluffy cream tail charm; bronze shield with fur lining; pair of green winged boots; opened enchanted violet book. Perfect aligned 4x4 grid of exactly sixteen items. No typography, numbers, characters or logo.

[적과 보스](../../src/assets/brand/survivor-enemies.webp)

> Production 2D woodland fantasy game enemy SPRITE ATLAS, true transparent background. Wide image exactly 4 equal columns x 2 equal rows in a strict regular grid of square cells. Eight separate full-body monsters, one centered in each cell, no touching, same relative scale within each cell, 12% padding, no ground or text. Storybook gouache with warm dark ink contours, handpainted cel shading, cute but capable, clear silhouettes readable as 48px tokens. Elevated three-quarter game view, all facing RIGHT. Top row left to right: plump little emerald slime with dewdrop highlights and small face; plum bat with wide wings and little fangs; scarlet toadstool enemy with squat cream root feet and dotted cap; massive squat grey stone golem with moss shoulders and teal rune heart. Bottom row: charging rusty boar with ivory tusks; big turquoise king slime wearing tall gold crown with red gem; armored boar with iron scale barding and bronze rivets; imposing forest tyrant boar, shaggy dark umber with enormous branching golden antlers, mossy jade plate armor, magical amber eyes. Strong personality not generic symbols. No borders, shadows cast on ground, rectangular backdrops, labels, UI, or drop shadows. Maintain clear margins between sprites.

[지역 지형](../../src/assets/brand/survivor-terrain.webp)

> Square production texture atlas 2 x 2: FOUR equal square top-down ground terrain tiles, straight division at exact center both axes, edge to edge with no borders. Painterly gouache and ink forest exploration RPG ground viewed directly overhead. Each quadrant is a different mood and repeatable walkable surface. Top left sunlit sage-green woodland moss with scattered fern fronds, tiny yellow wildflowers, speckled dappled light and ochre soil. Top right weathered sandstone ruin flagstones with fine creeping ivy, broken edges and earthy shadows. Bottom left blue-violet cavern slate rock strata with small scattered purple crystal flecks and turquoise lichen. Bottom right soft pale blue wind-swept snow with tufts of icy grass, slate peeking through drifts. Each tile predominately calm mid-values, natural irregularity with many small brush marks, subtle contrast and rich material texture, sparse details, edges match approximately for tiling. No tall objects, no trees, no props, no creatures, no large central focal object, no horizon, no text or UI. Designed for tiny game characters and effects to read over it.

[지역 오브젝트](../../src/assets/brand/survivor-props.webp)

> One production SPRITE SHEET, wide 4 columns by 2 rows evenly spaced 8 objects for a hand-painted woodland adventure game. Elevated top-down 3/4 perspective, gouache storybook style with soft ink and lively ochres, moss, stone. Uniform solid hot pink chroma key backdrop throughout for extraction. ALL objects isolated from one another with wide pink margin on all sides. No shadows on floor, no words, no grid lines, no letters. Row 1 exactly left-to-right: (1) lush broadleaf forest tree with rounded foliage canopy and visible short trunk; (2) a single ancient mossy broken carved stone column in ivy; (3) cluster of violet-cyan cave crystals; (4) a snow-covered pine tree. Row 2 exactly left-to-right: (1) warm canvas triangular explorer tent beside a small stone campfire with orange flames and two logs; (2) crumbling sandstone shrine archway overgrown with ivy; (3) glowing turquoise geode shrine on a circular stone pedestal; (4) a lantern-lit small log shelter with snow roof. Objects entirely inside equal square cells. Everything including the large eye-catching landmarks reads clearly at 80 pixels. No background scenery.

</details>

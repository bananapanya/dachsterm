# DachsTerm 마스코트

기존 `lh-dachs/assets/source`의 투명 PNG 두 개를 그대로 반입했다. 원본의 외형·화풍·크림색은 변경하지 않는다. 런타임 및 아이콘 재생성은 이 저장소의 원본만 사용한다.

**제작 경위:** GPT 이미지 생성으로 만들었다(2026-11-07 사용자 확인). 생성 이미지는 저작권 보호와 배타적 권리가 불확실하므로, 다른 사람의 유사 이미지 사용을 저작권으로 막을 수 있다고 전제하지 않는다. 상업 이용 전에 해당 서비스 약관을 확인한다.

`dachs-terminal.png`는 Dachs가 청록색 터미널 전광판을 올려다보는 앱 아이콘 원화다. 2026-12-14에 내장 ImageGen으로 기존 구도와 오른쪽 아래 음각 발도장을 유지하면서 털을 DachsHouse처럼 밝은 크림색으로 다듬었다. 작은 크기에서도 읽히도록 민트색 `>_`의 획을 굵게 하고 빛 번짐과 케이스의 광택을 줄였다.

`npm run icons`가 이 원화에서 Windows용 ICO, macOS용 ICNS, 제목 표시줄과 패키지용 PNG를 생성한다. macOS용 여백은 생성기가 추가하므로 원화는 둥근 모서리 바깥만 투명하게 두고 캔버스를 채운다.

## 작업 화면의 닥스

`dachs-greeting.webp`와 `dachs-resting.webp`는 전신 원본을 참조해 ImageGen으로 만들고 투명도를 유지한 채 표시 크기에 맞춰 축소했다. 시작 화면에서는 본문 쪽으로 앞발을 건네고, 설정의 업데이트 제목 옆에서는 앞발에 턱을 얹고 쉰다.

두 포즈의 생성 지시문은 다음과 같다.

> Use case: stylized-concept. Create one full-body transparent cutout of the reference long-haired cream dachshund for a small desktop app illustration. Match its watercolor brushwork, golden feathered ears, creamy fur, short legs and proportions. [Pose] Keep the whole silhouette clear with a small transparent margin. No text, props, outline, floor, or shadow.

- Greeting: three-quarter view facing left toward the on-screen text, sitting with one short front paw extended slightly forward and lifted in a natural offer-to-shake pose. Gentle smile.
- Resting: low horizontal silhouette curled up for a nap with the head resting on the front paws at the left, eyes softly shut and tail tucked around body.

`dachs-face.webp`는 `dachshund-face.png`를 168×168px로 축소한 WebP(`cwebp -resize 168 168 -q 86 -alpha_q 100`)다. 56px로 그리는 명령 창의 빈 화면이 쓴다. 2.1MB 원본을 앱에 넣지 않으려는 것이고, 세 배 배율까지 흐려지지 않는다.

## 모험 전용 동작 atlas (G.4 / 2026-11-05)

`dachshund-adventure-atlas.png`: 내장 image_gen 도구로 `dachshund-full.png`를 외형·화풍 참조로 생성. 1536×1024 RGBA, 512×512 셀의 3열×2행. 원본 두 파일을 대체하지 않는다. 순서: 서기 / 달리기 A / 달리기 B / 점프 / 물기 / 피격. SVG viewBox로 셀을 표시하고 방향 반전·프레임 전환은 게임 상태에서 계산한다. 실제 alpha 확인(0~254), 외부 파일 경로에 런타임 의존하지 않는다.

최종 생성 프롬프트(내장 도구, `transparent_background: true`):

> Use case: stylized-concept. Asset type: production sprite atlas for a side-scrolling game. Reference image 1 is the character identity and rendering style reference, not an image to reproduce in a sitting pose. Create ONE transparent PNG sprite sheet, exactly 3 columns by 2 rows of equal sized cells, 1536x1024 canvas. SIX full-body poses of the SAME long-haired cream dachshund facing RIGHT in side profile, keeping its beautiful cream coat, long floppy silky ears, long low dachshund body, short legs, gentle dark eyes, and painterly detailed original style. No clothes or accessories. Keep identical scale across all cells, body fills about 80% of each cell width, paws on common baseline 85% down each cell. Each pose entirely within its cell, with ample transparent spacing. Row1 col1: idle STANDING on four short legs in right-facing side profile. Row1 col2: run stride with front legs reaching forward and rear legs backward, ears trailing. Row1 col3: run opposite stride legs tucked under body. Row2 col1: jump airborne front paws tucked, ears floating. Row2 col2: playful bite attack, head lunging forward, open jaws with small teeth, legs braced. Row2 col3: hurt recoil slightly crouched backwards, ears lifted, no injury or blood. Clean consistent professional game animation atlas. Genuinely transparent background, no backgrounds, no ground, no shadows, no panels, no text, no labels, no grid lines, no extra characters.

G.5 간식 타임은 같은 여섯 포즈와 `DachsSprite.tsx`를 쓴다. 물기 포즈는 간식 씹기, 점프 포즈는 별 획득 반응이다. 110px로 그리는 닥스에는 `dachshund-snack-atlas.webp`를 사용한다. 원본을 sharp로 768×512px로 축소해 WebP(quality 86, alphaQuality 100)로 저장한 파일이다. 두 배 배율에서도 포즈 하나에 256×256px를 쓸 수 있다.

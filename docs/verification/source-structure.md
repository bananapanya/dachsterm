# 소스 구조 점검

2026-12-07에 `dev`의 `0209e5df`를 기준으로 프런트엔드 진입점, 원격 파일 작업, 사이드바, 세션 저장 경로를 점검했다.

`6d0936c4`의 `src`에서 테스트와 선언 파일을 제외한 스크립트 모듈 884개를 조사했다. 앱 진입점에서 분리 창, 지연 로딩, 워커와 부수 효과 import를 따라가면 866개가 실행 경로에 있고 17개는 타입으로 참조됐다. 나머지 하나가 아래 차트 어댑터였다. CSS 124개는 모두 import로 연결됐다. 개별 export의 사용 여부는 이 집계의 범위 밖이다.

| 영역 | 확인한 문제 | 변경 |
|---|---|---|
| U2 원격 파일 | 이름 변경 확인창을 열고 터미널이 다른 폴더로 이동하면 새 폴더 자체가 변경 대상으로 전달됐다. 복수 선택에서 마지막으로 누른 행을 선택 해제한 뒤 F2를 눌러도 다른 행을 가리켰다. | 확인창을 열 때 작업 종류와 대상 경로·ID를 기록한다. 선택한 행과 이름을 같은 상태에서 읽고 이전 폴더의 갱신이 새 탐색을 덮지 않게 했다. 일부만 삭제된 경우에는 실패 사유와 목록을 보여 주고 다시 선택하게 한다. 메뉴·전송 트레이·목록 조회·일괄 작업을 분리해 `FilePanel.tsx`가 847줄에서 390줄이 됐다. |
| U1 사이드바 | 넓은 창을 줄이면 사이드바가 본문을 가리고, 700px 이하에서 새로고침하면 넓은 창의 펼침 설정도 바뀌었다. | `WorkspaceSidebar.tsx`에서 넓은 창의 저장 설정과 좁은 창의 임시 열림 상태를 각각 관리한다. `App.tsx`는 686줄에서 619줄이 됐다. |
| B5 세션 저장 | 일괄 변경이 접속 대상 비교와 DB 직렬화를 재구현하고 그룹 갱신도 명령 모듈에서 SQL을 작성했다. | 자격증명 보호는 기존 `same_endpoint`로 확인한다. `storage/session_changes.rs`가 한 트랜잭션에서 일괄 변경하며 일반 저장과 같은 `profile_data`를 쓴다. |
| 차트 테마 | 제품 차트는 CSS 변수를 읽는데 테마 검사는 테스트에서만 호출하는 `chartTheme`을 거쳤다. | 사용처 없는 어댑터를 지우고 대체 테마의 네 계열 색을 실제 `--chart-series-*` 변수에서 확인한다. |

## 검증

| 대상 | 명령과 범위 | 결과 |
|---|---|---|
| `6d0936c4` 사이드바 | Chromium의 `workspace`·`navigation`·`shortcuts`·`api-collections` | 27건 통과. 새 창 너비 전환 시험 2건은 수정 전 실패를 재현했다. |
| `47340783` 파일 패널 | `npx vitest run src/features/files`, Chromium의 `folder-actions`·`file-keys` | 단위 95건, UI 28건 통과. SSH UI fixture에서 수정 전 이름 변경 IPC가 선택 파일 대신 새 폴더를 받은 것도 확인했다. |
| `47340783` 프런트엔드 | `npm run lint`, `npm run format:check` | Windows 통과. |
| `6037049d` 세션 저장 | `cargo test -p dachsterm --lib --locked session_management`, 같은 명령의 `storage::session_changes` 필터 | SQLite 시험 3건과 1건 통과. 중간 실패 롤백, 오래된 미리보기 거부, 자격증명 참조·최근 접속 시각 보존, 그룹 이동을 확인했다. |
| `6037049d` Rust | `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` | Windows 통과. |
| `6037049d` Rust 전체 | `CARGO_BUILD_JOBS=1 cargo test --workspace --locked` | 1,278건 통과, 24건 ignored. 첫 실행은 Windows 페이징 파일 부족(오류 1455)으로 예제 2개 컴파일에서 멈췄다. 빌드 작업 수를 1로 줄여 전체를 다시 실행했다. |
| `ff89ca37` 테마 | `npx vitest run src/themes/theme.test.ts` | 91건 통과. |
| `9aef198a` 통합 소스 | `npm run typecheck`, `npx vitest run --maxWorkers=3` | Windows 앱·UI 시험 타입 검사 통과. 단위 시험 253개 파일, 2,343건 통과. |
| `9aef198a` 작업 공간·파일 탐색 | `npx playwright test`로 `workspace`, `navigation`, `shortcuts`, `api-collections`, `file-keys`, `folder-actions` 실행 | Chromium 55건 통과. |
| `47340783` Windows 앱·OpenSSH | `npm run tauri -- build --debug --no-bundle`, `npm run test:native:edit` | 빌드 및 실제 SSH 접속 통과. SFTP 편집 저장, 충돌, 덮어쓰기·다른 이름으로 저장, 업로드 취소·재접속을 확인했다. |
| `47340783` Windows 앱·FTP | `npm run probe:ftp -- --native` | 실제 FTP·FTPS, UTF-8·CP949 전송과 재개, 복사·붙여넣기, 다중 삭제, 바이너리 업로드·재접속 통과. 프로토콜·큐 PASS 26줄, WebView2 PASS 6줄. |
| `9aef198a` macOS CI | 프런트엔드 빌드, `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` | 각 작업 브랜치와 [통합 커밋](https://github.com/bananapanya/dachsterm/actions/runs/47747081661) 통과. |

Apple Silicon MacBook의 WKWebView에서 좁은 창 전환과 파일 작업 확인창을 직접 조작하는 검증은 대기 중이다.

## 전체 점검과 정리

`b6c3c99c`를 기준으로 프런트엔드·Rust·스타일·번역·검사 스크립트 전체를 다시 점검했다. 런타임 순환 import, 계층 방향 위반, 아무도 부르지 않는 모듈은 없었다. 10줄 이상 같은 블록은 TS 0.09%, Rust 0.17%, CSS 0.28%, 검사 스크립트 1.13%였다. 파일이 평평하게 쌓인 곳과 검사 스크립트의 반복은 [구조 부채](../architecture-review.md)의 B9, U7, T6에 있다.

| 구분 | 변경 |
|---|---|
| 제거 | 번역 키 44개, 클래스가 없는 CSS, 부르는 곳이 없는 함수와 타입, `api_collection_create` 명령, `hdrhistogram` 크레이트, 끝난 의존성 실험(`scripts/api-dependencies`)과 화면 시안 |
| 통합 | 커밋 카드 머리(`CommitCardHead.tsx`), Git 입력 대화상자(`FormDialog`), Git 쓰기 오류 처리(`git_apply.rs`) |
| 타입 검사 | 문자열을 이어 붙인 뒤 다른 키로 단언하던 번역 호출 3곳을 템플릿 리터럴로 바꿨다. 없는 키를 이제 타입 검사가 잡는다 |
| 검사 스크립트 | `bc1152ed`에서 바뀐 diff 탭 선택자를 `verify-developer-workflow.mjs`에 맞췄다 |

아래는 모두 Windows의 미커밋 변경에서 실행했다.

| 명령 | 결과 |
|---|---|
| `npm run typecheck`, `lint`, `format:check`, `build` | 통과 |
| `npx vitest run` | 253개 파일, 2,345건 통과 |
| `npx playwright test` | Chromium 1,083건 통과 |
| `cargo fmt`, `clippy -D warnings`, `CARGO_BUILD_JOBS=1 cargo test --workspace --locked` | 통과. 시험 1,278건 통과, 24건 ignored |
| `npm run test:api-native`, `npm run test:api-ssh -- --reuse-build` | 통과 |
| `npm run test:git-start`, `test:git-conflict:ssh`, `test:git-remote:ssh`, `test:git-diff:ssh` | 통과 |
| `npm run test:git-write:ssh` | 선택자를 고친 뒤 3회 중 2회 통과. 1회는 마지막 커밋 취소 창에 푸시 경고가 없는지 보는 단계에서 실패했다. 새로 고침이 끝나기를 기다리지 않는 검사라 시점 문제로 보이며, 원인은 확정하지 않았다 |

macOS CI와 Mac 실기기에서는 확인하지 않았다.

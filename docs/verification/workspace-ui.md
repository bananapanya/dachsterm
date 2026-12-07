# UI.1 연결·파일·Git·API 작업 화면

2026-12-07 Windows에서 점검했다. 아래 패널 너비는 CSS 픽셀이다.

| 화면 | 재현한 문제와 수정 | 대표 파일 |
|---|---|---|
| 연결 | 저장 이름과 주소가 좁은 한 줄을 경쟁했다. 이름과 포트를 포함한 목적지를 두 줄로 분리하고 여러 활동 버튼은 공간이 부족하면 아래에 둔다. 검색은 Esc로 비우고 아래 화살표로 첫 결과에 들어간다. 새 연결 폼에서 로그인과 탭 동작을 구분하고 관련 입력은 같은 행에 둔다. | `ConnectionTree.tsx`, `ConnectionTarget.tsx`, `ConnectionSearch.tsx`, `sidebarTabs.css`, `SessionForm.tsx` |
| 파일 | 200px 패널에서 긴 경로가 545px까지 넘쳐 편집 버튼에 닿지 못했다. 경로를 접고 편집·복사 공간을 확보했다. 파일 도구·필터·정렬은 패널 폭에 맞추고 넓은 목록에서 크기·수정 일시를 열에 맞췄다. 한글 자모가 분리된 파일명 검색과 다중 선택 해제 후 F2 대상도 고쳤다. | `AddressBar.tsx`, `FileListTools.tsx`, `fileTree.tsx`, `fileList.ts`, `files.css` |
| Git | 300px 검토 화면이 긴 경로 때문에 1,220px까지 밀렸고 줄 번호 버튼이 이웃 행을 덮었다. 경로 선택 및 도구를 줄바꿈하고 번호 버튼을 20px 행에 맞췄다. 폴더·그룹 키보드 이동, 한글 조합 중 커밋 방지, amend·untracked 영문 표기를 고쳤다. | `GitViewList.tsx`, `GitCommitBox.tsx`, `gitView.css`, `review.css`, `git.en.json` |
| API | 240px 영어 사이드바에서 탭이 301px까지 넘쳤다. 폭에 따라 탭 표기를 줄이고 기록의 호스트·경로와 상태·시각을 나눴다. 좁은 작업대에서 이름에 한 행을 주고 연결·환경·저장을 정렬했다. 방향키로 이동한 탭을 화면 안에 표시하고 긴 SOAP 오류도 본문과 함께 읽게 했다. | `SidebarActions.tsx`, `RequestHistoryRow.tsx`, `RequestControls.tsx`, `ApiTabLabel.tsx`, `response.css` |

## 검증

- Chromium에서 연결 폼과 사이드바를 360~1280px 창으로 검사했다. 200px 사이드바의 네 보기 탭은 한국어·영어와 12·16·18px 글자로 확인했다.
- 파일 화면은 로컬·SSH·FTP 픽스처 × 여섯 폭(200~720px) × Classic 한국어·GitHub Dark 영어의 36가지 배치를 측정했다. 가로 넘침이 없고 편집 버튼과 파일 도구가 보였다.
- Git은 200·232px 사이드바와 300px 검토 탭, API는 180~400px 사이드바와 360px 요청 탭에서 확인했다.

### 통합본 자동 검사

제품 커밋 `c6f7f8a0`에는 같은 시기에 `dev`에 들어온 사이드바·원격 파일 패널 분리도 포함됐다.

| 명령 | 결과 |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run format:check` | 별도 작업 트리에서 통과. 주 작업 트리의 기본 lint는 Git이 무시하는 기존 `.tools/promo/capture-agent-monitor.mjs`의 미사용 변수로 실패했다. |
| `npm test -- --maxWorkers=3` | 253파일, 2,343건 통과 |
| `npx playwright test --project=chromium --workers=4` (Windows, `CI=1`, 새 Vite 포트 1476) | 1,072건 중 첫 실행 1,070건 통과. 1200px API 서버 측정과 좁은 Mock 경로 화면 2건은 60초 대기 초과 뒤 자동 재시도에서 통과했다. 두 건의 최초 지연 원인은 미확인이다. |
| `macos-clippy.yml` | macOS 프런트엔드 빌드, Rust fmt·clippy 통과. [제품 커밋](https://github.com/bananapanya/dachsterm/actions/runs/47747358587) · [로컬 파일 검사 보완 후 재실행](https://github.com/bananapanya/dachsterm/actions/runs/47749059143) |

### Windows 실제 앱

`npm run tauri -- build --debug --no-bundle`로 만든 WebView2 앱에서 네 화면을 열었다. Windows 배율 125%에서 같은 320px 사이드바를 비교했다. 저장한 연결의 이름·주소, 로컬 파일 목록, 스테이징 전후 Git 변경, 요청 기록과 실제 HTTP 200 응답을 확인했다.

| 검사 | 확인 결과 |
|---|---|
| `node scripts/run-engine-probe.mjs --native --git-write-only --reuse-build` | 실제 OpenSSH 호스트 키 확인·암호 로그인·한글 셸 출력, SSH 탭에서 커밋·amend·브랜치·푸시·파일 이력·줄 단위 스테이징 통과 |
| `npm run test:native:edit` | 실제 SFTP 파일 열기·저장·충돌 비교·다른 이름 저장·덮어쓰기·읽기 전용, 외부 편집 뒤 업로드·취소와 재접속 후 다시 묻기 통과 |
| `node scripts/run-ftp.mjs --native-only --reuse-build` | FTP·FTPS로 한글 파일 생성, 복사·붙여넣기, 다중 삭제, 바이너리 업로드, 분할 창·재접속 뒤 전송, CP949 경로 검사 6건 통과 |
| `npm run test:file-tab` | 로컬·WSL 파일 열기, 미리보기, 인코딩, 저장 충돌, 닫기 시 저장 등 12건 통과. 첫 실행에서 검사 코드가 저장 완료 전에 디스크를 읽었다. 탭이 실제로 닫힌 뒤 파일의 최종 바이트를 비교하도록 고쳐 전체 재실행에 통과했다. |
| `npm run test:api-native` | HTTP·TCP·SOAP·Mock, 성능 측정, 컬렉션·이력 등 32건 통과. 첫 실행은 Windows 폴더 선택 자동화에서 멈췄고 임시 데이터를 새로 만든 뒤 전체 재실행에 통과했다. |
| `node scripts/run-engine-probe.mjs --native --api-only --reuse-build` | OpenSSH 경유 HTTP 요청·환경 저장·포트 포워딩·서버 측 요청 3회 대조·터미널을 닫은 뒤 저장한 SSH 경유지로 재전송 통과 |

남은 실기기 확인은 Windows 디스플레이 설정에서 다른 배율로 바꿔 네 보기를 전환하고, MacBook에서 같은 경로·긴 이름·키보드 시나리오를 WKWebView와 실제 입력기로 비교하는 것이다.

## 중앙 작업 화면 후속 점검

`3192c45b`의 Windows 앱을 기준으로 임시 프로필에서 연결을 저장·수정하고, 파일을 전송하고, Git 변경 내용을 열고, API 요청을 실제 서버로 보냈다. 작은 창의 수치는 WebView2 뷰포트를 조정해 측정한 CSS 픽셀이다.

| 작업 화면 | 기준 앱에서 재현한 문제 | 변경 |
|---|---|---|
| 연결 설정 | 1100×700 SSH 고급 폼에서 태그·tmux·프록시, 480×510 FTPS 폼에서 사용자명 등 네 입력의 키보드 포커스가 저장 버튼 뒤로 들어갔다. 즐겨찾기가 켜진 연결은 중간의 체크박스부터 열렸고, 시리얼 설정 제목에 사용자명과 포트 0이 붙었다. | 저장 버튼을 스크롤 영역 밖에 두고 편집은 이름에서 시작한다. 긴 호스트 입력에 더 많은 폭을 배정하고 장치명과 IPv6 주소를 연결 종류에 맞춰 표시한다. |
| 파일 목록·전송 | 실제 FTPS 41개 항목 전송에서 500×600 창의 정지 작업이 트레이 첫 화면에 보이지 않았다. 상하 분할 작업면에서는 목록·트레이가 136.5px 넘쳤다. 전송 작업 버튼을 선택한 상태에서 Delete가 파일 삭제로 전달됐다. | 전송 설정을 접고 작업을 먼저 보여준다. 28px 작업 버튼과 정렬 가능한 목록 머리글을 제공하고 드롭 시 대상 폴더·충돌 정책을 한 창에서 확인한다. |
| Git 변경·diff | 118줄 파일에서 비교 열을 드래그해도 열 제목은 이동하지 않았다. 좁은 분할에서는 코드 한쪽에 두세 글자만 보였고 변경 구간으로 바로 이동하기 어려웠다. | 열 제목이 실제 편집기 경계를 따르고, 자동 보기에서는 좁은 폭에 한 열을 쓴다. 이전·다음 변경 버튼, 긴 경로의 파일 이름, 검토 의견을 닫은 뒤의 키보드 포커스를 정리했다. |
| API 요청·응답 | 전송 전 1112px 폭에서 594px 작업 높이 중 빈 응답이 293px를 차지했다. 440px 폭의 본문 편집기는 84px였다. 공통 제목 표시줄의 창 닫기 버튼도 오른쪽으로 넘쳤다. | 첫 응답 전에는 한 줄 상태만 표시하고 응답이 오면 기존 분할을 복원한다. 요청 저장 버튼과 응답 도구를 정렬하고 원문 전체 복사를 추가했다. 좁은 제목 표시줄은 창 버튼이 보이도록 간격을 조정한다. |

### Windows 실제 작업 결과

`npm run tauri -- build --debug --no-bundle`로 만든 `bc1152ed`의 앱을 Windows 125% 배율에서 확인했다. 전후 화면·측정 JSON과 실행 파일은 로컬 `target/verification/ui-1-work-surfaces/`에 있다.

| 작업 | 실측·조작 결과 |
|---|---|
| 연결 | 1100×700 창에서 호스트 입력 폭 273→412px, 포트 폭 273→134px, 두 입력 높이 32px. 고급 SSH와 좁은 FTPS 폼에서 Tab 포커스가 가려진 필드 각각 3→0개, 4→0개. SSH 프록시·FTPS·시리얼을 저장하고 다시 열어 확인했다. 즐겨찾기 프로필은 이름부터 편집하고 시리얼 프로필의 제목에는 장치명만 표시됐다. |
| 파일 | 실제 FTPS에서 41개 항목을 일시정지·취소·재개·완료하고 서버 파일의 내용을 대조했다. 좁은 창과 좌우·상하 분할에서 첫 전송 작업까지 230~281→61px. 네 배치의 파일 패널 넘침은 0~0.5px였다. 동명 파일 건너뛰기·이름 변경·덮어쓰기, 드롭 취소를 검증했다. `npm run probe:ftp -- --native-only --reuse-build` 6건 통과. `npm run probe:ftp -- --queue-native-only --reuse-build`로 256MiB FTPS 전송 중 종료·재실행·재개 후 모든 바이트가 일치했다. |
| Git | 956px 작업면에서 비교 경계를 x=707→807로 끌었을 때 제목도 같은 위치로 이동했다. 546px 작업면의 수정본 폭 203→440px. 실제 저장소에서 키보드로 다음 변경 구간 이동, 구간·선택 줄 스테이징과 취소 후 Git 인덱스 대조, 커밋 이력 비교, 검토 의견 작성 후 선택 줄로 포커스 복귀를 확인했다. `npm run test:git-diff:ssh`로 실제 SSH 로그인, 서버 diff와 파일 저장·스테이징 반영을 확인했다. |
| API | 전송 전 본문 편집 높이 1112×760에서 195→458px, 440×630에서 84→256px. 좁은 창에서 응답 본문도 80→123px가 됐다. 쿼리·헤더·Bearer 인증·JSON 본문을 입력해 보냈고 로컬 서버 수신값과 HTTP 201을 대조했다. 복사한 헤더와 본문이 시스템 클립보드에서 일치했다. 두 폭 모두 문서 외곽 스크롤이 없었다. |

### 중앙 작업 화면 통합 검사

- `npm test -- --maxWorkers=3`로 253파일 2,345건 통과. `npm run typecheck`, Git이 무시하는 로컬 도구를 제외한 `npm run lint -- --ignore-pattern '.tools/**'`, `npm run format:check` 통과.
- 첫 Chromium 전체 검사에서 두 너비의 연결 폼 테스트가 푸터를 이전 DOM 위치에서 찾아 실패했고 파일 편집기 테스트 두 건은 재시도에서 통과했다. 푸터 검사 위치를 고치고 드롭 확인 회귀를 추가한 `4b282302`에서 전체 1,083건이 첫 시도에 통과했다. 프로젝트 Playwright 구성에 파일 감시·자동 새로고침을 끈 Vite 서버를 지정해 포트 1478에서 `--project=chromium --workers=4`로 실행했다. 브라우저 픽스처에서 Tauri 이벤트 구독을 해제할 때의 콘솔 오류가 한 건 남았다.
- 같은 커밋의 macOS 프런트엔드 빌드, Rust fmt 및 Clippy가 통과했다. MacBook WKWebView와 Windows 125% 이외의 실제 OS 배율은 대기 중이다. [macOS 검사](https://github.com/bananapanya/dachsterm/actions/runs/47753058245)

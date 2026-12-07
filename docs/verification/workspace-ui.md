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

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
- 다음 실기기 확인은 Windows 디스플레이 배율을 바꾼 상태에서 네 보기를 전환하고, MacBook에서 같은 경로·긴 이름·키보드 시나리오를 WKWebView와 실제 입력기로 비교하는 것이다.

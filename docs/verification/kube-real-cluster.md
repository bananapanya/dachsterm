# 쿠버네티스 실환경 검증 기록 (Windows)

kind 클러스터, 실제 OpenSSH, 실제 앱(WebView2)으로 쿠버네티스 기능을 확인한 기록이다. KV.4 상세 패널은 [kube-detail](kube-detail.md)에 따로 적었다.

- PC: Windows 11, Docker Desktop, WSL `Ubuntu-24.04`의 kind. 브랜치 `verify/windows-kube`(`dev` `7d1c243`에서 갈라짐).
- 앱: `npm run tauri -- build --debug --no-bundle`. 제품 코드가 바뀔 때만 다시 빌드했다.
  - 빌드 A: `7d1c243`의 제품 코드.
  - 빌드 B: `e2c5304`(pods/exec 문구 수정)까지 반영.
  - 빌드 C: `190679e`(패널 시각 형식 수정)까지 반영.
- Rust 실환경 시험은 fixture `dachsterm-kv6`(`DACHSTERM_KUBE_FIXTURE`)에서 `7d1c243`과 `92c24ad`의 `cfg` 변경으로 실행했다. 제품 동작은 바꾸지 않은 변경이다.

## 결과

| 명령 | 빌드·커밋 | 결과 |
|---|---|---|
| `npm run test:kube-detect` | 빌드 A | PASS 10. `MEASURE MaxSessions: 14 concurrent scans {"ready":7,"channelLimit":7}` |
| `npm run test:kube-tree` | 빌드 A, 스크립트 `cdab03e` | 네 번째 실행에서 PASS 14. `MEASURE polling: 119 kubectl runs, peak 3 at once`, 파드 조회 간격 4.6~5.1초. 감시 슬롯까지 합친 최대 동시 실행은 4 |
| `npm run test:kube-dashboard` | — | 따로 실행하지 않았다. 같은 스크립트의 `--dashboard`는 앞 다섯 단계에서 멈추는 옵션이고, 그 다섯 단계는 위 tree 실행의 첫 PASS 5개다 |
| `npm run test:kube-detail` | 빌드 A, 스크립트 `cdab03e` | PASS 14. KV.4 새 단계 포함([kube-detail](kube-detail.md)) |
| `npm run test:kube-log-search` | 빌드 A | PASS 11 |
| `npm run test:kube-workers` | 빌드 B | PASS 10 (빌드 A에서는 마지막 단계 실패. 아래 참고) |
| `npm run test:kube-ingress` | 빌드 B | PASS 11. `INFO ok.local request rate 1/s`, 컨트롤러 로그 검색은 호스트로 `검색 완료 1/1 · 0줄`, upstream으로 `130줄` |
| `npm run test:kube-app` (새 검사) | 빌드 C, 스크립트 `e16f43b` | PASS 7 |
| `npm run test:kube-actions` | `7d1c243` + `92c24ad` | 1 passed, 80.60s. PASS 줄 11 (조회 모드 거부, 소유자 있는/없는/정적 파드 삭제, Deployment·StatefulSet·DaemonSet 재시작, cordon·uncordon, RBAC Forbidden, NotFound) |
| `npm run test:kube-stream` | 같음 | 1 passed, 8.27s |
| `npm run test:kube-forward` (IX.4) | 같음 | 1 passed, 44.03s. PASS 줄 5 (포트 목록, `svc/web:80` → `127.0.0.1:80` nginx 응답과 종료 시 kubectl·터널 정리, Forbidden·NotFound·NoSuchPort 거부, 파드 삭제로 끝남 `error: lost connection to pod`, 연결 종료 시 서버 kubectl 정리) |
| `npm run test:kube-ai` | 같음 | 1 passed, 17.86s. PASS 줄 6. **대역(stand-in)이다**: busybox httpd가 vLLM·DCGM 형식 텍스트를 내는 파드로 탐지 템플릿, 파서, 경로 안전성(주석으로 단 경로를 요청하지 않음), namespace 범위, RBAC(`pods/proxy` 거부, 클러스터 목록 제한)와 로컬 kubeconfig 경로(Windows `kubectl.exe`)만 확인한다. 실제 vLLM·GPU 수치는 확인하지 않았다 |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | `e2c5304` 이후 | 통과 |
| `cargo fmt --all --check` | 같음 | 통과 |
| `npx vitest run src/features/kube/podPanel.test.ts` | `190679e` | 16 통과. 수정 전 코드에서는 새 테스트 1건 실패 |

## `test:kube-app`이 확인하는 것

`scripts/verify-kube-app.mjs`, fixture `dachsterm-kapp`. namespace `kapp`에 Deployment `web`(레플리카 2, busybox httpd 8080, 로그 `KAPP_LINE`)과 Service를 만든다.

1. 실시간 로그 보드(KV.12): 워크로드 메뉴 `실시간 로그 보기`로 파드마다 칸이 생기고, `!파드` 필터로 그 칸만 비고, `합쳐 보기`·`나눠 보기`가 동작한다.
2. 파드 삭제(KV.6 운영 모드): 조회 모드에서 `파드 삭제`가 꺼져 있다. `조회 모드` → `운영 모드 켜기` 대화상자(context 이름 표시) 뒤에만 켜진다. 확인 대화상자는 `pod/<이름>`과 namespace를 보이고 `취소`에 초점이 있다. 확인 전에는 파드 목록이 그대로이고, `삭제` 뒤 파드가 사라지고 새 파드로 바뀐다.
3. 로컬 클러스터 탭(KV.11): 사이드바 `로컬 클러스터`가 이 PC의 `kubectl.exe`와 `KUBECONFIG` 경로를 찾고, 트리가 열리며 머리에 `로컬 터미널`이 있다.
4. 로컬 포트 포워딩(IX.4 이 PC 경로): `이 PC의 kubectl이 포트를 엽니다.` 안내, 열린 `127.0.0.1:<포트>`에서 실제 페이지를 받는다.
5. 로컬 실시간 로그: dachsterm.exe의 자식 `kubectl.exe`가 3개(포워딩 1, 로그 2) 실행 중이다.
6. 로컬 탭을 닫으면 자식 kubectl이 0개가 되고 포워딩 포트가 닫힌다.
7. 영어 표시(I18N): 설정 `언어`를 `en`으로 바꾸고 머리, 트리, 워크로드 메뉴, 워크로드 패널 모든 탭, 노드 패널 모든 탭, 파드 메뉴, 포트 포워딩 대화상자, 로그 검색 결과, 실시간 로그 보드의 보이는 글자와 `aria-label`·`title`·`placeholder`에 한글이 없어야 한다. 빌드 B에서는 패널 시각 13줄이 `2026. 12. 3. 오전 1:59:26`처럼 나왔고, 빌드 C에서 0개다.

## 실패와 처리

| 증상 | 분류 | 처리 |
|---|---|---|
| tree: 인그레스·워커 영역에서 `아직 준비 중입니다.`를 기대 | 테스트 드리프트 (KV.8·KV.9 구현으로 사라진 문구) | `cdab03e`: `문제 없음`, `감시 중인 워크로드가 없습니다.`를 기대 |
| tree: CPU 추세가 보이지 않음 | 테스트 드리프트 (KV.13부터 노드 사용량 표본 2개 필요, 15초 간격) | `cdab03e`: 기다림 40초 |
| tree: `at most 3 kubectl at once, saw 4` | 테스트 드리프트 (KV.9·KV.10 감시 슬롯 4개는 조회 슬롯 3개와 별도) | `cdab03e`: 감시 조회(`podtree.io/monitor`)를 구분해 조회 슬롯만 3 이하로 검사하고 합계는 `MEASURE`로 출력. 기준은 낮추지 않았다 |
| detail: 파드 메뉴 6항목 기대 | 테스트 드리프트 | `cdab03e`: 지금의 10항목 |
| workers 마지막 단계: `pods/exec 권한이 없어 읽을 수 없음` 대신 kubectl 원문 표시 | **제품 버그** | `e2c5304`: 아래 참고 |
| Rust 실환경 시험이 Windows에서 0개 실행 | 환경(테스트 `cfg(unix)`) | `92c24ad`: kind에 `docker exec`로 닿으므로 Windows에서도 컴파일. AI 시험의 로컬 단계는 WSL `kind get kubeconfig`와 `where.exe kubectl`을 쓴다 |
| kube-app 영어 단계: 패널 시각이 `오전`으로 표시 | **제품 버그** (i18n) | `190679e`: 아래 참고 |
| kube-app 초기 실행 실패 3건 | 새 스크립트의 버그(삭제한 파드를 기다림, 포트 칸의 `8080`을 주소로 읽음, 설정 탭 패널을 select로 잡음, 영어 머리 이름) | 커밋 전에 스크립트에서 고침 |

### 제품 버그 1: pods/exec 거부를 알아보지 못함 (`e2c5304`)

- 재현: exec 권한이 없는 계정으로 워커 감시의 셸 읽기(`container_threads`)를 하면, fixture의 kubectl은 `error: unable to upgrade connection: pods "stuck-1" is forbidden: User "system:serviceaccount:kv9-workers:limited" cannot create resource "pods/exec" ...`를 낸다. `Error from server (Forbidden)` 머리가 없어 `kube/state.rs`의 `classify_shell`이 거부로 분류하지 못했고 화면에 원문이 나왔다.
- 수정: 마지막 줄에 `cannot create resource "pods/exec"`가 있으면 `Forbidden`으로 본다. 기존 단위 테스트가 옛 문구와 측정한 문구를 모두 검사한다(`kube::state` 10 통과).
- 같은 분류를 파드 셸 탭(KV.4)도 쓰므로 exec 권한 없는 계정의 셸 열기도 같은 원문을 보였을 것이다. detail 검사에는 그 경우가 없어 실행으로 확인하지는 않았다. 같은 kind 노드 이미지(digest 고정)에서 이전 Windows 실행이 왜 통과했는지는 확인하지 못했다.

### 제품 버그 2: 패널 시각이 OS 로캘을 따름 (`190679e`)

- 재현: 한국어 Windows에서 설정 언어를 English로 바꾸고 워크로드·노드 패널의 개요·파드·이벤트 탭을 연다. 조건 표·생성 시각이 `2026. 12. 3. 오전 1:59:26`로 나온다.
- 원인: `src/features/kube/podPanel.ts`의 `formatTime`이 `toLocaleString()`을 로캘 없이 불렀다.
- 수정: `toLocaleString(getLocale())`. 재현 테스트는 수정 전 코드에서 실패했다.
- 같은 형태(로캘 없는 `toLocaleString`·`toLocaleTimeString`)가 쿠버네티스 밖에 남아 있다: `git/CommitHoverCard.tsx`, `monitoring/MonitorBar.tsx`, `settings/MaintenancePanel.tsx`, `sftp/FilePanel.tsx`, `sftp/nameParts.ts`, `tools/portCheck.ts`. 이번 범위가 아니라 고치지 않았다.

### 영어 표시에서 본 표기 차이 (오류 아님)

머리 탭 `tree`와 로그 검색 칸 `keyword`는 소문자로 시작하고, 같은 화면의 `Log Search`, `Real-time logs`, `Pod Menu`, `Group menu`, `Scope type`은 대소문자 규칙이 섞여 있다. 한국어는 남지 않았다.

## 사람·다른 환경이 필요한 남은 항목

- KV.7 OS 알림 클릭: 알림 센터의 알림을 사람이 눌러야 한다. 실행하지 않았다.
- KV.10 실제 vLLM·DCGM: GPU 클러스터가 필요하다. 위 `test:kube-ai`는 대역이다.
- KV.4: RBAC로 `-A` 조회가 막힌 계정의 노드 패널, CronJob이 만든 Job, StatefulSet `partition`·`OnDelete`.
- IX.4: systemd 서버에서의 서버 측 포워딩 프로세스 정리.
- Mac 실기기 전부(이 기록은 Windows 결과다).

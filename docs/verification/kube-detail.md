# 쿠버네티스 상세 패널 검증 기록

쿠버네티스 트리 옆 상세 패널(KV.4)의 검증 기록이다. 파드 패널(로그·장애 원인·개요·런타임·이벤트·YAML·관계)의 실제 앱 검사는 `npm run test:kube-detail`(`scripts/verify-kube-detail.mjs`)이고, 결과는 progress의 쿠버네티스 행에 있다. 이 문서는 KV.4의 남은 부분인 워크로드·노드 패널부터 적는다.

## KV.4 워크로드·노드 패널

### 구현 범위

- 여는 방법은 파드 패널과 같다. 상시 버튼은 없다.
  - 워크로드 그룹 행(`namespace > 워크로드` 묶기의 `Deployment/…`, `StatefulSet/…`, `DaemonSet/…`, `ReplicaSet/…`, `Job/…`)과 노드 행(맨 위 노드 묶음의 행, `노드 > namespace` 묶기의 노드 그룹)의 우클릭·메뉴 키 메뉴에 `상세`·`이벤트`가 붙는다.
  - 그 행에서 `E`는 이벤트 탭, 더블클릭은 개요 탭을 연다. `Enter`·`Space`는 지금처럼 접기다. 접기 화살표의 더블클릭은 패널을 열지 않는다.
  - 정적 파드의 소유자 `Node/<이름>` 그룹은 그 노드의 패널을 연다. 소유자 종류가 위 다섯 가지가 아닌 그룹(CRD 등)과 서비스 묶기의 그룹에는 메뉴 항목이 없다.
  - `Esc`, 닫기 버튼, 크게 보기, 새로 고침, 패널 폭은 파드 패널과 같다(머리 줄 `KubePanelHead.tsx`를 함께 쓴다).
- 탭은 개요·파드·이벤트·YAML이다. 탭마다 kubectl 한 번이며 파드 패널과 같은 조회 슬롯·시간·출력 상한을 쓴다. metrics-server는 쓰지 않는다.
  - 워크로드 개요: 롤아웃 상태(`kubectl rollout status`와 같은 판정: 컨트롤러 반영 전, 진행 기한 초과, 일시 중지, 업데이트 중 `최신/목표`, 이전 레플리카 종료 대기, 사용 가능 부족, 완료. `OnDelete`와 StatefulSet `partition`을 고려), 레플리카 수(준비·최신·사용 가능·사용 불가·잘못 배치), 전략(`maxSurge`·`maxUnavailable`·`partition`), 리비전, Job 진행(성공/목표·실행 중·실패·재시도 한도·시작·끝), 소유자(Job의 CronJob), selector, 조건 표, 파드 템플릿의 컨테이너·이미지·요청/제한.
  - 노드 개요: Ready·cordon 상태, 스케줄링, 역할, 주소, kubelet·OS·커널·런타임·아키텍처, 조건 표(압박 조건은 경고), 자원(용량·할당 가능, GPU 같은 확장 자원 포함), taint.
  - 파드 탭: 워크로드는 selector(`-l`)로 읽은 뒤 소유자로 거른 파드(Deployment는 `pod-template-hash`가 맞는 ReplicaSet의 파드만), 노드는 `spec.nodeName`으로 읽은 파드. 이름을 누르면 그 파드의 패널로 바뀐다(문제 파드는 장애 원인 탭). 노드는 끝나지 않은 파드의 요청 합계를 폴링한 할당 가능 값과 비율로 보인다. 세션 설정에 namespace가 있으면 노드의 파드·이벤트도 그 namespace만 읽고 그렇게 적는다.
  - 이벤트·YAML: 파드 패널과 같은 표·검색·복사(`DetailParts.tsx`로 함께 쓴다). 노드 이벤트는 namespace 설정이 없으면 `-A`로 읽는다.
- 백엔드: 새 명령 `kube_object_detail`(`kube/object_detail.rs`, 개요 해석 `kube/object_overview.rs`, 파드 템플릿 `templates::OBJECT_PODS`). 대상은 `deployment | statefulSet | daemonSet | replicaSet | job | node`의 열거형이고 이름·namespace를 명령 실행 전에 검사한다. selector를 `kubectl -l`로 되돌릴 수 없는 값(쉼표·공백 등)이면 명령줄에 넣지 않고 파드 탭이 `native.objectDetail.noSelectorToListPods`로 이유를 말한다. 응답의 태그 `kind`와 겹치지 않게 워크로드 종류는 `objectKind`로 보낸다. 사라진 대상은 "파드를 찾을 수 없음" 대신 `Deployment/api을(를) 찾을 수 없습니다`로 말한다.
- `cfg` 블록은 추가·수정하지 않았다. kubectl 실행 경로는 기존 `detail.rs`의 `run`(SSH·이 PC 공통)을 그대로 쓴다.

### 자동 검사 (Windows, 브랜치 `feat/kv4-workload-detail`, 커밋 전 작업 트리)

| 명령 | 결과 |
|---|---|
| `cargo fmt --all --check` | 통과 |
| `cargo test -p dachsterm --lib --locked kube` | 252 통과, 1 ignored (새 시험 11개: `object_detail` 5, `object_overview` 6) |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | 통과 |
| `npm run typecheck`, `npm run lint`, `npm run format:check` | 통과 |
| `npx vitest run` `objectPanel.test.ts`·`actionModel.test.ts`·`podPanel.test.ts`·`treeKeys.test.ts`·`tree.test.ts`·`src/lib/i18n` | 6파일 95 통과 |
| `npx vitest run src/themes/tokens.test.mjs src/lib/i18n` | 2파일 6 통과 |
| `npx playwright test tests/ui/kube-object-panel.spec.ts` | 4 통과 (메뉴로 워크로드 패널·파드 탭에서 파드 패널로 이동·`Esc`, `E`와 더블클릭, 노드 패널의 cordon·taint·자원·요청 비율, 사라진 대상 문구) |
| 기존 spec 7개(`kube-tree`·`kube-actions`·`kube-log-search`·`kube-dashboard`·`kube-port-forward`·`kube-board`·`kube-workers`) | 93 중 89 통과. 실패 4건은 같은 PC에서 clippy가 돌던 동안 화면이 5초 안에 뜨지 않은 시간 초과였고, 그 4건만 `--workers=1`로 다시 돌려 통과 |

### 실환경 검사 (Windows, 브랜치 `verify/windows-kube`)

`npm run test:kube-detail`을 kind(`dachsterm-kv4`)와 실제 OpenSSH, 실제 앱(WebView2)으로 실행했다. 앱은 `7d1c243`의 제품 코드로 빌드했고(`npm run tauri -- build --debug --no-bundle`), 스크립트는 `cdab03e`의 것이다.

- 결과: PASS 14, 실패 0. 새 단계 `workload and node panels`는 첫 실행에서 통과했다(`PASS a workload and a node open their own panels with real rollout, pods and events`). `MEASURE MaxSessions: refused after 9 shell tabs`.
- 실행 전 고친 테스트 드리프트(`cdab03e`): 앞 단계의 파드 메뉴 기대를 여섯 항목에서 지금 메뉴의 열 항목(로그·셸·이벤트·상세·런타임·실시간 로그에 추가·로그 검색·포트 포워딩…·보이는 트리 복사·파드 삭제)으로 바꿨다. 문제 없는 Running 파드라 `에이전트에게 묻기…`는 없고 `파드 삭제`는 조회 모드에서 꺼져 있다.
- 영어 표시 확인은 `npm run test:kube-app`의 마지막 단계가 맡는다([kube-real-cluster](kube-real-cluster.md)). 그 단계가 워크로드·노드 패널의 시각이 OS 로캘(`오전`)로 나오는 것을 찾았고 `190679e`에서 `podPanel.ts`의 `formatTime`을 표시 언어로 고쳤다(재현 테스트 `podPanel.test.ts` `formatTime`).
- 남은 확인: RBAC로 `-A` 파드·이벤트 조회가 막힌 계정의 노드 패널, CronJob이 만든 Job, StatefulSet `partition`·`OnDelete` 실제 상태(지금 fixture에 없다), Mac 실기기(WKWebView에서 패널·우클릭·더블클릭).

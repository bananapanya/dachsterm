# API 작업대 실측과 검증

## AP.0 측정 범위

2026-12-06에 기존 SSH 채널의 HTTP 왕복·처리량, 후보 의존성의 비용, 웹뷰에서 큰 응답과 대시보드를 그리는 시간을 측정했다. SSH 프로브 소스는 `8de5acf`, 웹뷰 입력은 `7d1d77f`, 독립 의존성 프로브는 `1ddc2d7`에서 확인할 수 있다. 범위와 작업 순서는 [설계안 §13](../design/api-workbench.md#13-작업-단위와-순서)에 있다.

## SSH 채널 위의 HTTP

`npm run probe -- --http`는 Windows의 release 프로브로 Docker의 실제 OpenSSH에 로그인한다. HTTP 서버는 SSH 컨테이너와 네트워크를 공유하고 그 안의 루프백에만 바인드한다. 인증된 SSH 세션 하나에서 프로토콜마다 `direct-tcpip` 채널을 열고 `channel.into_stream()`을 hyper에 전달했다. SSH 창 256KiB, 패킷 32KiB, 채널 버퍼 8은 제품 연결과 같다. HTTPS는 시험 인증서를 검증하고 협상된 ALPN이 `h2`인지 확인했다.

| 프로토콜 | 작은 GET 중앙값 / p95 (ms) | 순차 요청/초 | 4MiB GET 최소 / 중앙 / 최대 (MiB/s) | 4MiB PUT 최소 / 중앙 / 최대 (MiB/s) |
| ---------------- | -------------------------: | -----------: | ----------------------------------: | ----------------------------------: |
| HTTP/1.1 | 0.545 / 0.657 | 1,789.9 | 90.62 / 179.41 / 192.53 | 59.84 / 66.07 / 235.54 |
| HTTP/2 평문(h2c) | 0.702 / 44.381 | 92.5 | 87.97 / 166.61 / 169.82 | 49.41 / 92.70 / 229.73 |
| HTTPS, ALPN h2 | 0.614 / 0.741 | 1,594.3 | 70.11 / 101.93 / 180.41 | 33.71 / 55.55 / 222.46 |

각 연결에서 첫 표본을 제외하고 작은 GET 30회, 방향별 4MiB 5회를 순차 실행했다. 한 요청의 시간을 전송 시작부터 본문 수신 완료까지 재고, PUT으로 저장한 데이터는 별도로 다시 받아 비교했다. SSH 로그인과 TLS 협상은 표본 밖이다. 측정 환경은 Windows x64, Ryzen 7 7800X3D, Docker Desktop Linux 28.5.1, Debian OpenSSH 9.2p1, nginx 1.30.6, hyper 1.12.0, h2 0.4.21이다.

처리량의 최댓값은 이 루프백과 단일 채널에서 관측한 값이다. h2c에서는 일부 작은 요청이 늦게 끝났고 원인은 확인되지 않았다. AP.5는 같은 스트림 위에서 HTTP를 처리할 수 있다. AP.11의 SSH 경유 부하는 경로와 채널 설정의 영향을 받으므로 설계대로 참고용으로 표시한다.

## 네이티브 웹뷰

`npm run probe:api-webview`는 격리된 디버그 앱의 웹뷰에서 동일한 [측정 함수](../../tests/api-render/measure.js)를 실행한다. 기본 실행 파일은 `npm run tauri -- build --debug --no-bundle`로 만든다. 기존 빌드를 사용하려면 `DACHSTERM_TEST_BINARY`에 경로를 지정한다.

- 입력은 10,000,000바이트의 ASCII JSON으로, 객체 52,355개를 포함한다. 트리는 한 번에 13행을 DOM에 두며 파싱, 첫 화면, 배열 중간으로 이동, 항목 하나 펼치기를 5회씩 측정한다.
- 대시보드는 SVG 차트 5개(10계열 × 120점)와 12행 × 7열 표에 생성한 표본을 1초마다 12회 반영한다. 다음 예정 시각까지 두 번째 `requestAnimationFrame`이 도착했는지 센다. 입력 생성, IPC와 부하 발생 엔진은 측정 구간 밖이다.
- 표의 단위는 ms이고 각 칸은 중앙값 / p95다. 두 프레임 대기는 웹뷰에 그릴 기회가 주어지기까지의 근삿값이다. 5회 또는 12회 표본의 최근접 순위 p95는 각 실행의 최댓값이다.

| 작업 | Windows WebView2 기본 모드 | macOS CI WKWebView 투명 창 | macOS CI WKWebView 표시 창 |
| ------------------------------ | -------------------------: | -------------------------: | -------------------------: |
| JSON 파싱 | 13.9 / 19.4 | 36 / 60 | 41 / 44 |
| 파싱 시작 → 첫 화면 두 프레임 | 33.3 / 33.4 | 79 / 90 | 51 / 67 |
| 중간으로 이동 → 두 프레임 | 33.3 / 33.4 | 39 / 64 | 34 / 91 |
| 항목 펼치기 → 두 프레임 | 33.4 / 33.5 | 32 / 55 | 33 / 37 |
| 대시보드 JS 갱신 | 0.4 / 0.6 | 0 / 1 | 1 / 2 |
| 대시보드 갱신 시작 → 두 프레임 | 9.5 / 18.8 | 30 / 35 | 30 / 48 |
| 다음 갱신 주기를 넘긴 횟수 | 0 / 12회 | 0 / 12회 | 0 / 12회 |

Windows 측정 환경은 Windows 11 x64(10.0.26300), Ryzen 7 7800X3D, WebView2 158.0.4370.61, 1280 × 820, DPR 1.25다. 기존 DachsTerm 0.5.7 디버그 실행 파일을 지정했다. AP.2의 2MiB 초과 응답은 명시적으로 Pretty를 열고 보이는 행을 그리는 방식으로 구현한다. AP.11에서 실제 React 화면과 IPC를 연결하면 같은 입력 규모로 다시 잰다.

macOS 26.7.2 arm64 CI에서 Apple M1 (Virtual), 1024 × 674, DPR 1로 DachsTerm을 빌드해 실행했다. 기본 투명 창과 `npm run probe:api-webview -- --visible`로 표시한 창을 각각 측정했다. WKWebView가 보고한 시간은 정수 ms이며 0은 시계 해상도 이내다. MacBook 실기기에서 제품 화면을 점검하는 단계는 AP.14다. [수정 앱 빌드와 두 모드의 측정 원본](https://github.com/bananapanya/dachsterm/actions/runs/47635444992)

### macOS에서 발견한 앱 종료

수정 전 디버그 앱이 측정 도중 종료돼 LLDB로 같은 실행을 추적했다. GPU 샘플러에서 IOKit 속성이 없는 경우에도 `then_some(Property(found))`가 소유 객체를 먼저 생성했다. 이 객체가 즉시 해제되면서 `CFRelease(NULL)`에서 앱이 종료됐다. 조회와 키 생성 모두 유효한 포인터를 받은 경우에만 소유 객체를 생성하도록 고쳤다. 수정 소스 `f7d6b38`의 GPU 모듈을 Apple Silicon에서 `rustc --edition=2024 --test src-tauri/src/resources/gpu.rs`로 빌드해 5개 검사를 통과했다. 이 중 하나는 IOKit 루트 엔트리에서 존재하지 않는 속성을 조회한다. 수정된 앱이 두 창 조건에서 측정을 마쳤다. [수정 전 호출 스택](https://github.com/bananapanya/dachsterm/actions/runs/47635316998) · [회귀 검사와 WKWebView 실측](https://github.com/bananapanya/dachsterm/actions/runs/47635444992)

## 후보 의존성

`node scripts/api-dependencies/measure.mjs`는 고정한 lock에서 기준선과 각 후보를 따로 release 빌드한 뒤 실제 기능을 호출한다. 기준선은 같은 JSON을 파싱·검사한다. 표는 독립 프로브의 실행 파일 크기에서 같은 OS의 기준선을 뺀 바이트 수다. 런타임과 암호 라이브러리 등 이미 제품이 링크하는 코드가 포함될 수 있다.

| 후보 | 실행한 기능 | Windows x64 증가량 (B) | macOS arm64 증가량 (B) |
| ------------------------------------- | -------------------------------------------------------- | ---------------------: | ---------------------: |
| h2 0.4.21 | Tokio 메모리 스트림에서 HTTP/2 요청·응답 | 840,704 | 1,065,904 |
| yaml_serde 0.10.7 | 앵커·한글이 있는 OpenAPI YAML 파싱, 잘못된 YAML 거부 | 186,368 | 203,152 |
| serde-saphyr 2.2.0 | 같은 입력과 오류 검사 | 1,142,272 | 1,097,968 |
| hdrhistogram 7.6.0 | 지연 100개 기록, p99 확인 | 9,216 | 3,360 |
| rcgen 0.14.11 | localhost 자체 서명 인증서·키 생성 | 514,048 | 303,168 |
| p12-keystore 0.4.2 | AES-256-CBC/SHA-256 PFX의 키·인증서 읽기, 틀린 암호 거부 | 820,736 | 751,040 |
| serde_json_path 0.7.2 | 조건식으로 JSON 필드 선택 | 200,192 | 244,240 |
| sxd-xpath 0.4.2 및 sxd-document 0.3.2 | XML 속성 선택 | 432,640 | 529,968 |

rustc 1.99.1의 기준선은 Windows 206,848바이트, macOS 516,928바이트다. PFX는 OpenSSL로 실행할 때마다 메모리에서 생성한다. `AP_PROBE_OPENSSL`로 OpenSSL 경로를 지정할 수 있다. 두 OS 모두 후보 8개가 기능 검사를 통과했고, 격리한 lock의 `cargo audit --json --deny warnings` 결과는 취약점·경고 0건이었다(RustSec DB `7720381ba964`). macOS 측정은 26.7.2(25G332) arm64 CI에서 수행했다. [macOS 후보별 빌드·감사 로그](https://github.com/bananapanya/dachsterm/actions/runs/47634648631)

AP.4의 OpenAPI 가져오기에는 두 후보가 같은 시험을 통과하고 양쪽 OS에서 증가량이 작은 `yaml_serde`를 사용한다. AP.6의 PFX는 확인한 PBES2 조합을 기준으로 `p12-keystore`를 사용한다. 이번 표본은 레거시 PBES1 호환성을 다루지 않았다. JSONPath·XPath는 설계한 제한 문법으로 시작하고, 측정한 두 범용 엔진은 제품 의존성에서 보류한다.

### 제품 실행 파일 증가량

`npm run build` 후 `node scripts/api-dependencies/measure-app.mjs`를 실행한다. 측정기는 커밋된 제품 소스와 같은 웹 번들을 임시 디렉터리에 복사하고, 원래 DachsTerm 실행 파일·빌드 스크립트로 기준선과 후보별 release 빌드를 만든다. 각 실행 파일은 같은 측정 인자를 받아 기능 검사를 마치면 종료 코드 42를 반환한다. 코드가 링커에서 제거되지 않았음을 이 경로로 확인한다. 표는 서명·설치 패키징 전 실행 파일의 바이트 차이다.

| 후보 | Windows x64 증가량 (B) | macOS arm64 증가량 (B) |
| ------------------------- | ---------------------: | ---------------------: |
| h2 | 687,104 | 905,840 |
| yaml_serde | 142,336 | 193,408 |
| serde-saphyr | 1,117,696 | 1,091,392 |
| hdrhistogram | 8,192 | 35,744 |
| rcgen | 99,328 | 143,104 |
| p12-keystore | 658,944 | 715,920 |
| serde_json_path | 196,608 | 257,584 |
| sxd-xpath 및 sxd-document | 380,928 | 489,424 |

기준선은 Windows 69,072,896바이트, macOS 67,964,896바이트다. Windows는 제품 소스 `f7d6b38`과 `3c9c030`의 측정기로, macOS는 같은 제품·측정기를 담은 CI 커밋 `666ebd5`로 실행했다. 양쪽에서 원래 제품 lock의 패키지 버전 731개를 유지하고 기준선과 후보 8개의 기능 경로를 모두 실행했다. 예를 들어 `rcgen`의 증가량에는 제품이 이미 사용하는 `ring`과의 코드 공유가 반영된다. 각 행을 별도로 링크했으므로 여러 후보를 함께 추가할 때의 증가량은 다시 측정한다. [macOS 실행 파일별 크기와 실행 결과](https://github.com/bananapanya/dachsterm/actions/runs/47635622465)

## 컬렉션 형식

버전 1은 컬렉션 UUID, 2칸 들여쓰기 요청 JSON과 같은 폴더의 여러 줄 본문 파일을 사용한다. Windows 임시 디렉터리에 [설계안의 요청 예시](../design/api-workbench.md#31-컬렉션-폴더)와 한글 JSON 본문을 저장했다. 컬렉션을 옮긴 뒤 UUID와 상대 본문 참조로 같은 내용을 읽었고, 본문 값 하나를 바꿔도 요청 메타데이터가 그대로임을 확인했다.

## 관련 회귀 검사

Windows에서 AP.0 변경을 넣은 작업 트리로 기존 `npm run probe`(SSH 인증·PTY·SFTP·포워딩·연결 정리), `cargo test -p dachsterm-ssh-probe --locked`(1개), 같은 크레이트의 `clippy --all-targets --locked -- -D warnings`와 `cargo fmt --all --check`를 통과했다. 새 Node 스크립트와 fixture를 포함한 `npm run typecheck`, `npm run lint`, `npm run format:check`도 통과했다.

독립 후보 크레이트에서 `cargo fmt --all --check`와 `cargo clippy --all-features --all-targets --locked -- -D warnings`를 통과했다. 제품 워크스페이스의 `node scripts/audit-dependencies.mjs`는 차단 0건, 기존 예외 1건(`chrono`), 예외 설정 오류 0건이었다. `node scripts/generate-notices.mjs`는 569개 구성요소를 기록했고 라이선스 원문 검토 대기는 0건이었다.

## AP.1 컬렉션과 사이드바

`src-tauri/src/api/`에서 v1 메타데이터를 읽고 원자적으로 저장한다. `storage/api_collections.rs`는 열린 폴더의 경로만 SQLite에 저장한다. `src/features/api/`는 사이드바가 열릴 때 로드하고 창 포커스 복귀와 트리 펼침 때 디스크를 다시 읽는다. AP.1의 원문 보기는 읽기 전용이다. 요청 편집과 저장 충돌은 아래 AP.2에서 다룬다.

Windows 11 x64에서 `4e48e9b` 위에 AP.1 변경을 적용한 미커밋 소스로 다음을 확인했다.

- `cargo test --workspace --locked`를 통과했다. 컬렉션 도메인 시험은 임시 폴더에 한글 파일과 본문을 만들고 순서·이름·외부 필드·공유 본문 보존, 이동과 다른 컬렉션으로 복사, 충돌 시 기존 파일 보존, 경로와 중첩 컬렉션 경계를 검사한다. SQLite 시험은 DB를 닫았다 다시 열어 경로 순서와 중복 제거를 확인한다.
- `npm test` 2,284건과 `npx playwright test --workers=4` 925건이 통과했다. AP.1 브라우저 시험 4건은 탭 키보드 접근, 생성·닫기·다시 열기, 검색과 접힘 복원, 손상된 요청의 읽기 전용 원문 보기를 검사한다.
- `npm run typecheck`, `npm run format:check`, `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`를 통과했다. `npm run lint`는 Git이 무시하는 로컬 `.tools/promo/capture-agent-monitor.mjs`의 기존 미사용 변수로 실패했다. `npm run lint -- --ignore-pattern ".tools/**"`는 통과했다.
- `npm run tauri -- build --debug --no-bundle` 뒤 `npm run test:api-native` 6개 시나리오가 통과했다. Windows 폴더 선택기에서 컬렉션을 만들고 이동한 컬렉션을 다시 열었다. 실제 WebView2 트리에서 요청·폴더 생성, 끌어서 순서 변경·폴더 이동·컬렉션 간 복사, 복제·이름 변경·삭제, 사이드바 다시 열기·창 포커스 복귀 시 외부 파일 변경과 손상 원문 표시, 재시작 뒤 복원과 UUID 유지를 디스크 내용과 대조했다. 같은 선택기 시험 도우미를 쓰는 `npm run test:document-editor`도 4개 시나리오를 통과했다.

AP.1 소스의 macOS 빌드와 MacBook의 폴더 선택·재시작·끌기 동작은 이번 Windows 검증에 포함되지 않았다. 실기기 검증은 AP.14에 남아 있다.

## AP.2 요청 편집과 HTTP 왕복

사이드바 요청을 두 번 누르거나 Enter를 누르면 작업 공간에 열린다. 우클릭의 ‘새 탭으로 열기’는 같은 요청의 독립 편집본을 만든다. 요청 메타데이터와 본문 파일의 리비전으로 저장 충돌을 검사한다. JSON·XML·텍스트를 편집하거나 폼·multipart·바이너리를 보낼 수 있다. 파일 첨부와 추가 CA 파일은 열린 컬렉션을 기준으로 해석한다.

전송은 이 PC에서 HTTP/1.1로 수행한다. HTTPS는 OS 신뢰 저장소와 선택한 CA를 사용한다. Rust가 리다이렉트 단계의 DNS·TCP·TLS·전송·첫 바이트·다운로드 시간을 측정한다. 인증에는 상속·없음·Basic·Bearer·헤더/쿼리 API 키를 쓴다. 인증 입력값은 탭 메모리에 두며 영구 쿠키만 OS 보안 저장소의 키로 암호화한다. 최근 500건의 요약은 컬렉션 UUID별 앱 데이터에 보관하고 URL 쿼리 값은 가린다.

기본 응답 본문 상한은 50MiB다. 이를 넘기면 받은 앞부분을 표시하고, 전체를 받을 때는 다시 전송한다는 버튼 문구를 보여 준다. ‘보내고 응답을 파일로 저장’은 처음부터 디스크로 흘린다. 2MiB 초과 JSON·XML 트리는 사용자가 명시적으로 열며 표시 영역에 들어오는 행만 마운트한다. 압축 협상과 해제는 AP.6 범위다.

### Windows 검증

제품 소스 `8926783`을 Windows 11 x64에서 검사했다.

- `npm run tauri -- build --debug --no-bundle`과 `npm run test:api-native` 9개 시나리오를 통과했다. WebView2에서 편집한 요청을 루프백 HTTP 서버에 보내 Bearer 인증, 동일 출처 리다이렉트, 실제 쿠키 재전송·삭제를 확인했다. 응답 JSONPath 결과, 타임라인, 보낸 요청 마스킹과 디스크의 기록을 대조했다. 기록 파일이 손상돼도 수신한 응답과 경고를 함께 표시했다. 격리된 HTML 미리보기, 외부 파일 변경과 편집 충돌, 미저장 요청의 이름 변경 뒤 새 경로에 저장하는 동작을 확인했다.
- 기존 Monaco 편집기 회귀 검사 `npm run test:document-editor` 4개 시나리오를 통과했다. `npx playwright test tests/ui/api-request.spec.ts tests/ui/api-response.spec.ts`에서는 Params와 URL 양방향 편집, 저장 충돌의 두 선택지, 임시 인증값 분리, 2MiB 초과 JSON 6,000개 항목 중 화면에 필요한 행만 표시하는 동작, EUC-KR XML 인코딩·XPath와 Monaco 원문·이전 응답 비교를 검사했다.
- `cargo test -p dachsterm --lib --locked api::http`에서 루프백 HTTP·HTTPS 엔진 시험 10건을 통과했다. 자체 서명 인증서의 기본 거부와 지정 CA 신뢰, TLS 검증 해제 표시, 다른 출처로 307 리다이렉트할 때 인증 헤더 제거와 POST 본문 유지, 바이너리·multipart 전송, 응답 상한과 전체 파일 저장, 쿠키 저장 실패 시 응답 보존, 시간 초과·취소 뒤 기존 파일 보존을 포함한다.
- `cargo test -p dachsterm --lib --locked api:: -- --include-ignored` 30건이 통과했다. 실제 Credential Manager를 써서 암호화한 영구 쿠키를 새 저장소 인스턴스로 복원했고, 삭제를 중단한 뒤 다시 시도해 암호화 키까지 정리했다.
- `CI=true`로 `scripts/verify-windows.ps1` 전체 자동 게이트를 통과했다. Vitest 2,298건, Chromium Playwright 930건, Rust 앱 라이브러리 1,088건 통과·23건 무시다. Clippy·포맷·빌드, 의존성 감사(기존 예외 1건)와 공지 589개, ConPTY 검증도 통과했다. 첫 로컬 실행에서는 기존 `kube-ingress.spec.ts`의 클러스터 트리 표시가 5초 안에 완료되지 않았다. 해당 시험은 단독 3회와 전체 재실행에서 통과했다.

- macOS Clippy 수정 후 `30253bd`에서 Windows 워크스페이스 Clippy와 `cargo test -p dachsterm --lib --locked local_tab_agents` 9건을 다시 통과했다.

### macOS 검증

`8926783`에서 Vitest 2,298건과 Playwright 938건이 통과했다. Clippy는 기존 로컬 에이전트 모니터의 `codex_processes` 함수가 macOS에서 미사용이라 중단됐다. 유일한 호출부와 같은 Windows 컴파일 조건을 함수 정의에 적용했다. [첫 실행과 Clippy 진단](https://github.com/bananapanya/dachsterm/actions/runs/47642193589/job/146058894635)

수정한 `30253bd`로 Apple Silicon CI에서 `bash scripts/verify-macos.sh --package`를 통과했다. Vitest 2,298건, Playwright 938건, Rust 워크스페이스 1,236건이 통과했고 Rust 시험 15건은 무시됐다. Clippy·포맷·감사·라이선스 검사를 마치고 디버그 `DachsTerm.app`을 생성했다. [전체 게이트와 앱 번들 로그](https://github.com/bananapanya/dachsterm/actions/runs/47644428941/job/146065971810)

MacBook에서 WKWebView 요청 탭, Keychain 영구 쿠키 복원과 파일 선택 대화상자를 직접 확인하는 작업은 AP.14에 남아 있다.

## AP.3 변수와 응답 추출

요청 탭의 주소와 본문 편집기는 Rust 해석기의 미리보기 결과로 변수의 값·범위와 오류를 표시한다. 보내기를 누르면 실행 중 값, 요청, 가까운 폴더, 컬렉션, 환경, 전역 순으로 값을 찾는다. 동적 표현은 한 요청 안에서 값을 재사용한다. 미리보기는 컬렉션의 연번을 소비하지 않는다. `$body`는 텍스트·JSON·XML과 URL 인코딩 폼의 본문을 서명할 때 쓴다. 바이너리·multipart는 파일을 스트리밍하며 본문 문자열 참조는 오류로 표시한다.

컬렉션 우클릭의 환경 편집에서 공유 값, 개인 덮어쓰기와 비밀 변수를 설정한다. 환경의 비밀 값은 Credential Manager·Keychain, 개인 덮어쓰기와 연번은 앱 데이터, 실행 중 값은 컬렉션·환경별 메모리에 둔다. HTTP 응답의 JSONPath, XPath, 헤더, 쿠키, 상태 코드와 정규식 첫 그룹을 추출할 수 있다. 추출 실패 시 응답에 오류가 표시되고 기존 값이 유지된다.

## AP.4 가져오기와 내보내기

API 사이드바의 추가 메뉴나 파일 드롭으로 OpenAPI 3.0·3.1, Swagger 2.0, Postman 컬렉션 v2.0·v2.1과 Postman 환경을 읽는다. URL로 제공하는 스펙도 가져올 수 있다. 컬렉션은 선택한 상위 폴더 아래에 새로 만들고 Postman 환경은 선택한 열린 컬렉션에 추가한다. 보고서에 생성 수, 변경된 이름, 변환하지 못한 항목과 위치를 표시한다. 같은 문서 안의 스키마 참조를 해석하며 외부 참조는 보고서에 남긴다. Postman 스크립트는 문서에 보존하고 단순 환경 변수 설정 패턴만 추출 규칙으로 변환한다.

curl 명령은 새 컬렉션으로 가져오거나 열린 요청의 주소에 붙여 넣고 확인해 편집본을 바꿀 수 있다. 컬렉션 우클릭으로 Postman v2.1을 저장하고, 보내기 메뉴에서 요청을 curl로 복사한다. 비밀 참조는 값을 해석하기 전에 내보낸다.

### AP.3·AP.4 Windows 검증

- Windows 11 x64에서 제품 커밋 `8035c9c`를 `npm run tauri -- build --debug --no-bundle`로 빌드했다. `npm run test:api-native` 12개 시나리오가 통과했다. WebView2에서 루프백 URL의 OpenAPI를 가져와 만든 요청과 보고서를 확인했다. Postman 환경의 임시 비밀 값이 공유 파일과 보고서에 없는지, 내보낸 컬렉션이 v2.1인지 확인했다. curl 붙여 넣기와 교체 확인 뒤 화면의 메서드와 저장한 파일의 URL을 대조했다.
- 같은 실행 파일에서 환경 편집기로 비밀 변수를 설정하고, 로그인 응답에서 추출한 값을 다음 요청 경로에 사용했다. 수신 서버에서 Bearer 값과 연번을 확인했고 미리보기 뒤에도 첫 전송의 연번이 `001`이었다.
- `cargo test -p dachsterm --lib --locked api:: -- --include-ignored` 53건이 통과했다. Credential Manager를 실제로 사용해 비밀 값의 저장·조회·삭제를 확인했다. 요청 범위 우선순위, 순환·깊이 제한, 동적 값 캐시와 서명, JSONPath·XPath 추출, 다른 출처로의 비밀 값 재전송 차단, 형식별 변환과 실패한 가져오기의 파일 정리를 포함한다.

같은 Windows 앱의 격리된 WebView2에서 [OpenAPI 3.0.0 공식 Petstore YAML 원본](https://raw.githubusercontent.com/OAI/OpenAPI-Specification/3.0.0/examples/v3.0/petstore.yaml)을 파일로 가져왔다. 생성된 요청 3개(`listPets`, `createPets`, `showPetById`), 폴더 1개, 서버 환경 1개를 디스크와 트리에서 대조했다. 가져오기 경고는 0개였고 Postman v2.1로 내보낸 뒤 새 컬렉션으로 다시 가져와도 요청 3개가 유지됐다.

### AP.3·AP.4 CI

첫 macOS 전체 CI에서 Chromium 자동완성 시험 1건이 실패했다. 실패 화면에는 기대한 변수가 표시됐고 Monaco가 제안 항목의 접근성 역할을 Windows에서는 `listitem`, macOS에서는 `option`으로 제공했다. 시험이 목록 안에서 같은 접근성 이름으로 항목을 선택하도록 고친 뒤 Windows Chromium에서 재시도 없이 4회 연속 통과했다. [첫 macOS 전체 실행](https://github.com/bananapanya/dachsterm/actions/runs/47650561778)

Windows 전체 CI는 제품 커밋 `8035c9c`에서 통과했다. Vitest 2,304건, Chromium Playwright 933건이 첫 실행에서 통과했고 기존 `kube-problems.spec.ts` 1건은 재시도에서 통과했다. Rust 앱 라이브러리는 1,110건 통과·24건 무시였으며 의존성 감사에서 기존 예외 1건, 공지 593개의 라이선스 원문 검토 대기 0건을 확인했다. [Windows 전체 게이트](https://github.com/bananapanya/dachsterm/actions/runs/47650562048/job/146085404088)

Windows 11 로컬에서 `CI=true`로 `scripts/verify-windows.ps1` 전체 게이트도 통과했다. 제품 소스는 `8035c9c`이며 Chromium UI 시험 934건이 재시도 없이 통과했다.

자동완성 시험을 수정한 `27c764b`의 Apple Silicon CI에서 `bash scripts/verify-macos.sh --package`가 통과했다. Vitest 2,304건, Playwright 942건, Rust 앱 라이브러리 1,152건 통과·16건 무시였고 디버그 `DachsTerm.app`을 생성했다. MacBook에서의 WKWebView·Keychain·파일 선택기 실기기 확인은 AP.14에 남아 있다. [macOS 전체 게이트와 앱 번들](https://github.com/bananapanya/dachsterm/actions/runs/47652275740/job/146090821070)

## AP.5~AP.13 기능과 Windows 실측

2026-12-06 Windows 11 x64에서 테스트 전용 앱 데이터, 임시 컬렉션과 Docker의 OpenSSH를 사용했다. 기능별 진입점은 [사용 안내서](../user-guide.md#api-작업대)에 있다.

| 작업 | 구현 위치 | 확인한 동작 |
|---|---|---|
| AP.5 출발지 | `request/useRequestOrigin.ts`, `api/draft.rs`, `net_tools/link.rs` | `npm run test:api-ssh -- --reuse-build`로 세션 메뉴의 미저장 요청에서 컨테이너 전용 DNS 이름을 호출해 200과 본문을 받았다. 컬렉션에 저장한 뒤 URL·프로필 ID를 읽어 비교했다. 터미널을 닫은 뒤에도 같은 프로필로 인증해 응답을 받았다. |
| AP.6 전송과 인증 | `api/http/`, `variables/CertificateEditor.tsx` | Rust 루프백 시험에서 Digest가 메서드·URI를 사용해 재전송하는지, OAuth2 두 grant의 만료·갱신과 토큰 마스킹, PEM과 PFX 각각의 상호 TLS 인증을 확인했다. Playwright로 컬렉션 기본 TLS 검증 설정과 개별 요청 재정의를 확인했다. |
| AP.7 Mock | `api/mock/`, `features/api/mock/` | Rust 실제 루프백 서버에서 경로 우선순위, 조건별 상태 코드, 순차 응답과 종료를 확인했다. Windows 실제 앱의 Mock에 OpenSSH 서버에서 원격 포워딩을 통해 접근해 경로 인자를 담은 응답을 받았다. |
| AP.8 SOAP | `api/soap.rs`, `api/exchange/wsdl.rs` | Rust에서 WSDL의 SOAP 1.1·1.2와 상대 XSD 파일을 변환했다. Chromium에서 요청 편집·저장과 Fault 코드·이유·상세를 확인했다. |
| AP.9 TCP | `api/tcp/`, `features/api/tcp/` | `npm run test:api-native`가 Windows WebView2에서 TCP 문서를 열고 앱의 루프백 TCP Mock에 메시지를 보내 응답을 받았다. |
| AP.10 실행기 | `api/runner.rs`, `api/checks.rs`, `features/api/runner/` | 같은 실제 앱에서 요청 순서를 바꾸고 운영 환경을 확인한 뒤 CSV 2행으로 HTTP 요청 4건을 보냈다. 검증 결과, 실패 시 다음 반복으로 이동, 대기 중 취소, JUnit 내보내기와 기록에 민감한 본문이 없는지 확인했다. |
| AP.11·12 측정    | `api/load/`, `api/load_records.rs`, `features/api/load/`           | Rust에서 3초간 초당 100회, 응답 10건 중 1건은 40ms 지연인 Mock을 측정했다. 도착 건수가 목표의 ±2%에 들고 실제 시작·예정 시각의 지연 분포를 구분하는지 검사했다. WebView2에서 짧은 실행을 끝내고 기록·기준선을 다시 읽었다. 원시 CSV를 내보내 헤더를 제외한 행 수가 완료 요청 수와 일치하는지 확인했다. |
| AP.12 서버 지표 | `api/load/observers.rs`, `monitoring.rs`, `kube/` | 실제 OpenSSH 세션의 CPU·메모리가 측정 시간축에 저장됐다. `node scripts/verify-api-kube.mjs`를 사용한 별도 kind·OpenSSH·WebView2 검증에서 8초 실행 중 CoreDNS 파드의 CPU 2m, 메모리 13,631,488바이트, 재시작 0회를 기록했다. 재시작 횟수를 kubectl 조회와 대조했다. |
| AP.13 가져오기 | `api/exchange/`, `features/api/exchange/` | HAR·Insomnia v4·Bruno 변환을 Rust 회귀로 확인했다. Windows 실제 앱에서 OpenAPI 변경 목록을 미리 보고 적용한 뒤 직접 편집한 헤더와 검증 조건이 남아 있음을 확인했다. |

Windows 라이브러리 테스트 실행 파일에 앱과 같은 공용 컨트롤 v6 매니페스트를 연결했다. 매니페스트가 빠지면 테스트가 시작되기 전에 Windows가 `TaskDialogIndirect`를 찾지 못해 `0xc0000139`로 종료됐다. 수정 후 정규 Cargo 경로로 API 회귀를 실행했다.

kind 검증용 클러스터와 SSH 컨테이너는 정리했다. 첫 시도에서 남은 Windows 임시 WebView 캐시 한 곳은 자동 승인 검토에서 삭제를 거부해 남아 있다.

### 로컬 자동 검사

- Windows에서 TypeScript 타입 검사, ESLint, Prettier 검사, Vite 프로덕션 빌드를 통과했다. Vitest 2,312건이 통과했다.
- Windows에서 Rust 포맷·workspace Clippy를 확인하고 `cargo test --workspace --locked`를 실행했다. 앱 라이브러리 1,148건, 에이전트 모니터 103건, SSH 프로브 1건이 통과했다. 기본 제외 24건은 이 합계에 포함하지 않았다. 이 가운데 API Windows 자격 증명 저장소 시험 2건을 따로 실행해 비밀 변수의 공유 파일 비노출, 영구 쿠키의 재시작 복원·키 정리를 확인했다.
- Chromium 전수 실행 첫 회에 935건이 통과하고 5건이 실패했다. 새 API 단축키를 기대 목록에 추가한 뒤 실패했던 모험·채팅·테마·단축키 파일 26건이 모두 통과했다. 별도로 Mock 규칙 편집·대시보드 분포 UI 2건을 확인했다.
- npm·Rust 의존성 감사를 통과했다. Windows와 macOS를 합친 의존성 624개의 라이선스 고지를 생성했고 누락된 본문은 0건이었다.

### 일반 요청과 실제 서버 측정

2026-12-07 Windows에서 진행한 요청, 이력, 저장, 프로토콜, 성능 흐름의 증거와 남은 항목은 [API 작업대 전수 검토표](api-workbench-ux.md)에 기록했다. 이 기록을 작성한 당시 빌드의 단기 측정 한도는 한 번에 60건·동시 8건·60초였다. 현재 API 성능 테스트의 동시 요청 처리와 실행 범위는 [작업대 검증 기록](api-workbench-ux.md)에 있다. Windows WebView2 앱에서 독립 WSL Linux 서버로 GET 4건을 보내 서버 로그와 대조했다. 최대 동시 요청 2건, p50 152.82ms, p95 160.49ms, 처리량 3.43건/초, 오류 0건이었다. 이 값은 이 실험의 응답 시간과 처리량이다.

### Mock 성능 결과의 측정 범위

컬렉션의 Mock 시나리오 발생기는 같은 앱 프로세스에서 실행 중인 루프백 HTTP·SOAP Mock의 규칙 처리 시간을 잰다. 외부 전달이 설정된 Mock은 성능 대상으로 선택할 수 없다. 송수신량은 본문 크기다. 이 시나리오의 숫자는 실제 서버의 TCP·TLS 연결 시간이나 네트워크 처리량을 나타내지 않는다. SSH·파드 지표는 독립 구독으로 수집해 같은 시간축에 표시한다. HTTP·SOAP·TCP 단건 요청과 순차 실행기는 각자의 실제 전송 경로를 사용한다.

시간축 파일은 실행당 최대 64MiB다. 원시 CSV를 켰을 때에도 입력 행의 실제 값과 인증정보는 실행 조건에 저장하지 않는다. 같은 조건을 불러올 때 CSV·JSON 입력 파일은 다시 선택한다. 오류 표본에는 요청 파일명·상태·처리 시간·크기와 오류 유형이 포함된다.

## AP.14 수동 검증

아래 표는 실행할 절차와 판정 기준이다. MacBook의 Apple Silicon 실기기 결과는 대기 중이다. 실행할 때 OS·앱 버전, 사용한 출발지, 실제 결과를 기록한다.

| 환경 | 절차 | 화면·데이터에서 확인할 항목 |
|---|---|---|
| Windows 11 · Apple Silicon MacBook | 폴더 선택기로 한글·공백이 있는 컬렉션을 만들고 파일을 가져온다. 종료 후 다시 연다. | 컬렉션 경로와 내용이 유지되고 외부 수정과 다시 가져오기 변경 목록이 표시된다. |
| Credential Manager · Keychain | 서로 다른 환경에 같은 이름의 비밀 변수를 만들고 환경을 바꿔 같은 요청을 보낸다. 앱 재시작 후 반복한다. | 수신 서비스가 선택한 환경의 값으로 인증한다. 요청 파일·예제·내보낸 파일에 실제 비밀 값이 없다. |
| 실제 OpenSSH | 서버에서만 접근할 수 있는 HTTP 서비스를 터널과 SSH 출발지에서 각각 호출한 뒤 연결을 끊는다. | 요청이 지정한 출발지에서 도착한다. 종료한 세션의 요청은 중단되고 다시 연결한 뒤 새 요청이 성공한다. |
| Windows · kind와 OpenSSH | 검사 앱을 빌드하고 `npm run kube:fixture -- ap12-observe up`, 같은 클러스터의 `metrics-on`, `node scripts/verify-api-kube.mjs` 순서로 실행한다. 검사 뒤 같은 클러스터의 `down`을 실행한다. | 저장한 부하 기록에 SSH 서버 CPU·메모리와 `kube-system` 파드의 CPU·메모리가 있다. CoreDNS 파드의 재시작 수가 별도 kubectl 조회와 일치한다. |
| 로컬 SOAP · TCP 서비스 | WSDL과 상대 경로 XSD를 가져와 SOAP 1.1·1.2 및 Fault를 보낸다. TCP는 길이 접두사와 분할 수신을 확인한다. | SOAPAction·Envelope·Fault 상세와 TCP 프레임 경계가 수신 서비스의 기록과 일치한다. |
| macOS 방화벽 | 루프백의 Mock을 시작하고 정지한다. 이어 LAN 바인드로 시작해 macOS가 묻는 경우 허용·거부를 각각 확인한다. | 표시된 주소에서 의도한 범위로만 접속할 수 있고, 정지 뒤 포트와 원격 포워딩이 닫힌다. |
| WKWebView · WebView2 | API 탭에서 Monaco XML과 한글을 편집한 뒤 Mock 부하 시험을 짧게 실행한다. 탭을 전환하고 결과를 다시 연다. | 입력·탭 순서가 유지되고 그래프와 p95가 갱신된다. 정지 후 수신 건수가 더 늘지 않는다. 저장한 결과의 시간·건수가 종료 화면과 일치한다. |

사용 절차는 [사용 안내서의 API 작업대](../user-guide.md#api-작업대)에서 확인한다.

# API 작업대 실측과 검증

## AP.0 측정 범위

2026-12-06에 기존 SSH 채널의 HTTP 왕복·처리량, 후보 의존성의 비용, 웹뷰에서 큰 응답과 대시보드를 그리는 시간을 측정했다. SSH 프로브 소스는 `8de5acf`, 웹뷰 입력은 `7d1d77f`, 독립 의존성 프로브는 `1ddc2d7`에서 확인할 수 있다. 범위와 작업 순서는 [설계안 §13](../design/api-workbench.md#13-작업-단위와-순서)에 있다.

## SSH 채널 위의 HTTP

`npm run probe -- --http`는 Windows의 release 프로브로 Docker의 실제 OpenSSH에 로그인한다. HTTP 서버는 SSH 컨테이너와 네트워크를 공유하고 그 안의 루프백에만 바인드한다. 인증된 SSH 세션 하나에서 프로토콜마다 `direct-tcpip` 채널을 열고 `channel.into_stream()`을 hyper에 전달했다. SSH 창 256KiB, 패킷 32KiB, 채널 버퍼 8은 제품 연결과 같다. HTTPS는 시험 인증서를 검증하고 협상된 ALPN이 `h2`인지 확인했다.

| 프로토콜 | 작은 GET 중앙값 / p95 (ms) | 순차 요청/초 | 4MiB GET 최소 / 중앙 / 최대 (MiB/s) | 4MiB PUT 최소 / 중앙 / 최대 (MiB/s) |
|---|---:|---:|---:|---:|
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
|---|---:|---:|---:|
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
|---|---|---:|---:|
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
|---|---:|---:|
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

`src-tauri/src/api/`에서 v1 메타데이터를 읽고 원자적으로 저장한다. `storage/api_collections.rs`는 열린 폴더의 경로만 SQLite에 저장한다. `src/features/api/`는 사이드바가 열릴 때 로드하고 창 포커스 복귀와 트리 펼침 때 디스크를 다시 읽는다. 요청 원문은 읽기 전용이다. 요청 편집·저장 충돌 배너는 AP.2에서 검증한다.

Windows 11 x64에서 `4e48e9b` 위에 AP.1 변경을 적용한 미커밋 소스로 다음을 확인했다.

- `cargo test --workspace --locked`를 통과했다. 컬렉션 도메인 시험은 임시 폴더에 한글 파일과 본문을 만들고 순서·이름·외부 필드·공유 본문 보존, 이동과 다른 컬렉션으로 복사, 충돌 시 기존 파일 보존, 경로와 중첩 컬렉션 경계를 검사한다. SQLite 시험은 DB를 닫았다 다시 열어 경로 순서와 중복 제거를 확인한다.
- `npm test` 2,284건과 `npx playwright test --workers=4` 925건이 통과했다. AP.1 브라우저 시험 4건은 탭 키보드 접근, 생성·닫기·다시 열기, 검색과 접힘 복원, 손상된 요청의 읽기 전용 원문 보기를 검사한다.
- `npm run typecheck`, `npm run format:check`, `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`를 통과했다. `npm run lint`는 Git이 무시하는 로컬 `.tools/promo/capture-agent-monitor.mjs`의 기존 미사용 변수로 실패했다. `npm run lint -- --ignore-pattern ".tools/**"`는 통과했다.
- `npm run tauri -- build --debug --no-bundle` 뒤 `npm run test:api-native` 6개 시나리오가 통과했다. Windows 폴더 선택기에서 컬렉션을 만들고 이동한 컬렉션을 다시 열었다. 실제 WebView2 트리에서 요청·폴더 생성, 끌어서 순서 변경·폴더 이동·컬렉션 간 복사, 복제·이름 변경·삭제, 사이드바 다시 열기·창 포커스 복귀 시 외부 파일 변경과 손상 원문 표시, 재시작 뒤 복원과 UUID 유지를 디스크 내용과 대조했다. 같은 선택기 시험 도우미를 쓰는 `npm run test:document-editor`도 4개 시나리오를 통과했다.

AP.1 소스의 macOS 빌드와 MacBook의 폴더 선택·재시작·끌기 동작은 이번 Windows 검증에 포함되지 않았다. 실기기 검증은 AP.14에 남아 있다.

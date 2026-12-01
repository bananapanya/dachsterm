# Mac 앱 검사 통로 (M.9)

Mac 실제 앱 검사를 화면·키보드·마우스를 차지하지 않고 돌리기 위한 작업의 실측과 설계다. 상태 요약은 [macos-readiness](macos-readiness.md)의 M.9에 둔다.

## 문제

- Windows의 `*-native.mjs`는 WebView2의 CDP 포트(디버그 빌드에서만 열림)로 숨긴 창을 검사한다.
- macOS의 WKWebView에는 CDP가 없다. 그래서 Mac 실기기 확인은 에이전트가 앱 창을 앞에 띄우고 System Events·CGEvent로 OS 전역 입력을 보내 창 캡처로 판정했다. 한 번에 하나만 돌고, 도는 동안 사람이 키보드·마우스를 쓰면 입력이 섞인다.
- Tauri 공식 WebDriver(`tauri-driver`)는 macOS를 지원하지 않는다. macOS를 지원하는 외부 도구는 유료 키가 필요해 제품 경계(유료 외부 서비스 의존 제외)에 맞지 않는다.

## 실측: 보이지 않는 창에서 WKWebView가 계속 도는가

2026-12-01, macOS 27.2.1 arm64. 앱이 아니라 일반 WKWebView 하네스(Swift, 포커스를 뺏지 않는 보조 앱)에 앱과 같은 xterm 6.0.0을 띄워 쟀다. 32KiB를 쓰고 write 콜백이 오면 다음 32KiB를 새 작업으로 보낸다(앱의 ACK 흐름과 같은 모양). 상태마다 150초, 여러 상태를 동시에 돌려 절대 처리량은 CPU 경합의 영향을 받는다.

완화 설정:

- **App Nap 해제**: `NSProcessInfo beginActivityWithOptions:`(userInitiated, latencyCritical).
- **가림 감지 해제**: `WKWebView _setWindowOcclusionDetectionEnabled:NO`.
- **WebKit 환경설정**: `WKPreferences`의 `_setHiddenPageDOMTimerThrottlingEnabled:NO`, `_setHiddenPageDOMTimerThrottlingAutoIncreases:NO`, `_setPageVisibilityBasedProcessSuppressionEnabled:NO`.

| 창 상태 | 완화 없음 | App Nap·가림 감지만 해제 | 모두 해제 |
|---|---|---|---|
| 보이는 창(기준) | 타이머 19회/초, rAF 60, 85~115MB/s | 같음 | 같음 |
| 투명(alpha 0, 마우스 통과), 화면 밖 | 약 40초 뒤 타이머 1회/초, rAF 30, 약 32MB/s | 약 150초 뒤 타이머 1회/초, 약 3MB/s | 타이머 19회/초, rAF 30, 약 75MB/s 유지 |
| 다른 창에 완전히 가려짐 | `visibilityState` hidden, rAF 0, 타이머 1회/초, 약 33MB/s | 약 150초 뒤 약 3MB/s | 보이는 창과 같음 |
| 숨김(`orderOut`), 최소화 | hidden, rAF 0, 타이머 1회/초, 약 33MB/s | 약 150초 뒤 약 3MB/s | 여전히 hidden, rAF 0, 타이머 7~17회/초, 약 17MB/s |

결론:

1. **숨김·최소화는 쓸 수 없다.** 완화해도 rAF가 0이라 xterm이 화면 줄을 다시 그리지 않는다. 네이티브 검사 6개가 그려진 줄(`.xterm-rows`)을 읽는다.
2. **투명 창 + 세 가지 완화가 답이다.** 창은 존재하지만 보이지 않고 마우스를 통과시킨다. 150초 동안 보이는 창에 가까운 속도를 유지했다.
3. **App Nap 해제만으로는 부족하다.** 웹 콘텐츠 프로세스가 따로 억제된다. WebKit 환경설정까지 꺼야 한다.
4. **WebKit 환경설정은 웹뷰를 만든 뒤 `webView.configuration.preferences`로 바꿔도 적용된다.** Tauri는 웹뷰 생성 전에 끼어들 수 없지만 생성 뒤 접근은 된다. wry 0.57.1은 이 설정을 하나도 건드리지 않는다.
5. 위 설정은 Apple의 비공개 API다. 디버그 빌드에만 넣고, macOS가 올라가면 다시 잰다.

이 표는 하네스 결과다. 실제 앱의 결과는 아래 "단계 1 실측"에 있다.

## 설계

디버그 빌드에서 `DACHSTERM_TEST_DATA_DIR`와 `DACHSTERM_TEST_CHANNEL_PORT`가 있을 때만 앱이 `127.0.0.1`의 그 포트에서 검사 요청을 받는다(`src-tauri/src/test_channel.rs`). Windows의 CDP 포트와 같은 조건이다. 모듈이 `cfg(all(debug_assertions, target_os = "macos"))`라 릴리스 빌드와 Windows에는 들어가지 않는다. 스크립트 쪽은 `scripts/lib/mac-channel.mjs`다.

- **코드 실행**: WKWebView의 `callAsyncJavaScript`를 page world에서 부르고 결과를 JSON 문자열로 돌려받는다. 네이티브 호출이라 앱의 CSP(`script-src 'self'`)에 막히지 않는다.
- **키**: 앱 안에서 `NSEvent`를 만들어 창의 `sendEvent:`로 보낸다. OS 전역 입력(CGEvent)을 쓰지 않으므로 사람의 키보드·마우스와 섞이지 않는다.
- **마우스**: `NSWindow.sendEvent:`는 key 창이 아닌 창의 마우스 이벤트를 버린다(첫 클릭은 창 활성화용). 그래서 웹뷰의 `mouseDown:`·`mouseUp:`·`mouseMoved:` 등을 직접 부른다.
- **입력 완료 대기**: 통로는 AppKit에 이벤트를 넘기면 바로 응답하지만, WebKit은 앞의 키가 처리될 때까지 다음 키를 잡아 둔다. 클라이언트는 페이지에서 센 실제 입력 `keyup`·`mousedown`·`mouseup` 수가 늘 때까지 기다린 뒤 반환한다. Playwright와 같은 보장이다.
- **화면**: `takeSnapshotWithConfiguration:`으로 웹뷰만 PNG로 받는다(레티나 2배 크기).
- **창**: 투명, 마우스 통과, Dock·`Cmd+Tab`에 나오지 않는 보조 앱, 시작 시 활성화하지 않음(`activate_ignoring_other_apps(false)`, 창 `focus: false`), 위의 세 가지 완화. `DACHSTERM_TEST_VISIBLE=1`이면 불투명하게 맨 앞에 띄운다(활성화는 하지 않음).
- **창을 다시 올리는 이유**: 앱이 활성화되지 않으면 창이 사람의 창들 뒤에 열린다. WebKit은 그 시점에 이미 페이지를 가려짐(hidden, rAF 0)으로 판정했고, 가림 감지를 꺼도 창이 다시 올라올 때까지 판정을 바꾸지 않는다. 그래서 감지를 끈 뒤 `orderOut` → `orderBack`(보이는 모드는 `orderFrontRegardless`)으로 다시 올린다.
- **`GET /status`**: 적용된 완화와 창 상태(보임, OS 가림 판정, 투명도, 위치). 검사가 시작할 때 완화가 모두 적용됐는지 확인한다.
- **남은 설계(단계 2)**: `scripts/lib/native-app.mjs`의 `launchNativeApp`이 macOS에서는 이 통로에 붙어 Playwright `page`와 같은 모양의 객체를 돌려준다. 로케이터(`getByRole` 등)와 `expect`의 의미를 맞추는 것이 가장 큰 일이다. 독립 창(`windows.rs`)도 투명·완화를 적용해야 한다(지금은 주 창만).

통로로 대신할 수 없는 것: 한글 입력기 조합, Keychain 승인 창, OS 파일 대화상자, Finder 끌어놓기, OS 알림, 패키지(릴리스) 앱 전용 항목(Finder 실행 `PATH`, 서명, 설치). 이것들은 지금처럼 화면 조작이나 사람 확인으로 남는다. 통로의 키는 입력기를 거치지 않는다. 선택된 입력 소스가 한글 2벌식일 때도 영문·기호가 그대로 들어갔다(아래 실측).

## 단계 1 실측

`npm run test:mac-channel`(`scripts/test-mac-channel-native.mjs`). 2026-12-01, macOS 27.2.1 arm64, `feat/m9-mac-test-channel` 미커밋 트리를 `npm run tauri -- build --debug --no-bundle`로 빌드한 `target/debug/dachsterm`. 사람이 같은 Mac에서 다른 앱을 쓰는 중이었다.

- **포커스**: 시작, 10초마다, 끝에 맨 앞 앱을 확인했고 DachsTerm이 맨 앞에 온 적이 없다.
- **완화**: App Nap, 가림 감지, 숨김 페이지 타이머 억제 2개, 가시성 기반 프로세스 억제 모두 적용(`/status`). 창은 투명, OS 판정은 가려짐인데 페이지는 `visible`.
- **왕복**: 빈 `evaluate` 50회 중앙값 0.4~0.9ms, p95 0.9~2.4ms.
- **입력**: 검색칸 클릭 → `ab1` 입력, `mousedown`·`click`·`keydown` 모두 `isTrusted: true`, `code`(`KeyA`, `Digit1`)도 맞음. `Cmd+Shift+L`이 `meta: true`, `code: KeyL`로 도착해 로컬 터미널 창이 열림. 버튼 클릭으로 zsh 탭을 열고 xterm에 친 `echo CHANNEL_$((40+2))`가 셸에서 `CHANNEL_42`로 실행됨. 이때 선택된 입력 소스는 한글 2벌식이었다.
- **150초 로컬 터미널 출력**: 16MB 덩어리를 계속 출력. 투명 창 2.1~2.3MB/s(30초 구간별 1.9~2.4), 같은 측정을 보이는 창 맨 앞으로 하면 2.4MB/s. 차이가 없으므로 이 값은 앱 출력 경로 자체의 처리량이고 억제 때문이 아니다. 페이지 타이머 19/20회/초, rAF 60회/초, `visible`이 끝까지 유지됐다.
- **동시 실행**: 150초 실행과 60초 실행 두 앱을 함께 돌려 둘 다 통과했다(데이터 폴더·포트 분리).
- **화면 캡처**: 2560×1640 PNG에 마지막 출력과 zsh 프롬프트가 그려져 있음.
- 처음 실행에서 찾아 고친 것: 마우스가 도착하지 않음(웹뷰 메서드 직접 호출로 해결), 창이 사람 창 뒤에 열려 rAF 0이라 터미널이 그려지지 않음(창 다시 올리기로 해결), 부하에서 키가 처리되기 전에 값을 읽음(입력 완료 대기로 해결).
- 확인하지 않은 것: 독립 창, 오른쪽 클릭 메뉴, 끌기, 스크롤(휠 이벤트 경로 없음), 한글 입력 소스에서 한글 문자 입력, 다른 macOS 버전.

## 단계

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 통로(코드 실행·키·마우스·화면)와 보이지 않는 창. 실제 앱에서 포커스를 뺏지 않는지, 왕복 시간, 150초 로컬 터미널 처리량, 입력이 xterm과 입력칸에 실제 입력으로 들어가는지 | 완료(위 실측) |
| 2 | `launchNativeApp`의 macOS 경로와 Playwright 모양 어댑터(로케이터, `expect`, 키보드·마우스, 화면 캡처), 휠, 독립 창 | 대기 |
| 3 | Docker가 필요 없는 스크립트부터 이식하고 Mac 실행을 `verify-macos.sh` 또는 npm 스크립트에 연결 | 대기 |

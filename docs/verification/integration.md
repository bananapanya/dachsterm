# 기능 통합(IX) 검증 기록

[설계안](../design/integration.md)의 IX.0 실측과 IX 구현의 검증을 둔다. progress에는 결론만 적는다.

- 실측 환경: MacBook(Apple Silicon, macOS, Darwin 27.2.0), Docker Desktop, 2026-11-30. Windows 실측은 하지 않았다.

## IX.0 실측 요약

| # | 항목 | 결과 | 설계 변경 |
|---|---|---|---|
| 1 | OS 알림을 눌렀을 때 | 코드 조사만. 실제 클릭은 두 OS 모두 **대기** | §2.4: 클릭으로 탭 이동은 `tap`이 오는 것을 확인한 OS에서만 켠다 |
| 2 | 실행 채널의 `kubectl port-forward` | **대기**. Docker 자원 부족으로 클러스터를 띄우지 못해 측정값 없음 | §3: IX.4는 이 실측 뒤 시작. 정리 방식은 후보만 적음 |
| 3 | `Ctrl/Cmd+Shift+P` 충돌 | 터미널·편집기·앱 키·macOS 메뉴와 겹치지 않음. 실제 앱(WebView2·WKWebView)과 한글 조합 중은 **대기** | 없음(§8 결정 1 유지) |
| 4 | `authorized_keys` 추가 스크립트 | 실제 OpenSSH(Debian dash, Alpine busybox)에서 모든 경우 의도대로. Windows 서버·fish·SELinux는 **대기** | §5.2: 옵션 붙은 같은 키, `~/.ssh`·홈 모드는 경고만, 등록 뒤 새 키로 시험 로그인, 링크 거부, 결과 줄 규약 |

## 1. OS 알림을 눌렀을 때

방법: 설치된 크레이트 소스를 읽었다(`tauri-plugin-notification` 2.8.0, `notify-rust` 4.18.2, `mac-notification-sys` 0.6.15). 실제 알림을 띄워 눌러 보지는 않았다.

사실:

- 앱은 `desktop_bridge::notification_show`에서 `app.notification().builder().title().body().show()`만 부른다. 처리기(`on_action`)나 JS `onAction` 듣는 쪽이 없다. 그래서 지금은 알림을 눌러도 앱 안에서 아무 일도 일어나지 않는다. OS가 앱을 앞으로 가져오는지는 OS 동작이고 확인하지 않았다.
- 플러그인 2.8.0의 데스크톱 구현은 처리기나 듣는 쪽이 있을 때 알림을 추적하며 띄우고, 알림 자체를 누르면 `tap`, 버튼을 누르면 그 동작 ID를 `actionPerformed`로 알린다(`desktop.rs`의 `show_tracked`, `wait`). macOS·Windows에서는 `notify-rust`의 `wait_for_response`를 알림마다 스레드 하나로 기다린다.
- 플랫폼 제한(플러그인 문서 주석): Windows는 토스트가 화면에 있을 때의 클릭만 알리고 알림 센터로 넘어간 뒤의 클릭은 알리지 않는다. macOS는 동작이 둘 이상이면 "Options" 메뉴로 묶인다.
- macOS 개발 실행(`tauri::is_dev()`)에서는 알림을 `com.apple.Terminal` 이름으로 띄운다. 클릭 결과는 패키지 앱으로만 확인할 수 있다.
- 알림마다 기다리는 스레드가 생기므로, IX.3에서 추적을 켜면 빈도 제한(`appNotificationLimiter`)이 스레드 수의 상한도 된다.

대기(사람 클릭 필요): 패키지 앱에서 알림을 띄우고 (a) 화면에 떠 있을 때 (b) 알림 센터에서 누를 때 각각 OS가 앱을 앞으로 가져오는지와, 시험용 처리기로 `tap`이 오는지. macOS·Windows 각각. 자동 클릭은 사용자가 Mac을 쓰는 중이라 하지 않았다.

## 2. 실행 채널의 `kubectl port-forward`

결과: **측정하지 못했다.** 출력 형식, 채널을 닫은 뒤 서버의 kubectl 수명, 정리 래퍼, 권한 거부 문구, 버전 차이 모두 측정값이 없다. 추정으로 채우지 않는다.

- 준비된 것: OpenSSH 서버 컨테이너(기존 `dachsterm-openssh-probe` 이미지, `/bin/sh`는 dash)에 일회용 키로 `ssh -T` 접속 확인. linux/arm64 kubectl v1.36.1·v1.27.16·v1.24.17을 dl.k8s.io에서 받아 sha256 확인(구버전 비교용 다운로드는 가능).
- 막힌 곳: `kind create cluster`(v0.32.0, 노드 이미지는 `kube-fixture.sh`의 고정값과 `kindest/node:v1.36.1`)가 두 번 모두 `could not find a log line that matches "Reached target .*Multi-User System.*|detected cgroup v1"`로 실패했다. 같은 Docker VM에서 다른 프로젝트의 kind 클러스터 6개(노드 9개)가 돌고 있어 VM load average 약 600, 여유 메모리 약 100MB였다. 단일 컨테이너 k3s로 바꾸자 Docker 데몬이 약 20분 응답하지 않아 중단했다. 다른 프로젝트의 클러스터는 건드리지 않았고, 이 측정이 만든 컨테이너·이미지·키는 지웠다.
- 다시 할 때: Docker VM 메모리가 비었을 때 이 Mac에서, 또는 Windows의 `npm run kube:fixture`(WSL kind)로. 순서: 출력 형식(stdout/stderr, `Forwarding from` 줄, `[::1]` 줄 유무) → (a) 연결은 두고 채널만 닫기(OpenSSH 다중화, 옵션은 명령줄로만) (b) 연결 전체 끊기, 각각 직후·10초 뒤·포워딩 포트에 새 접속 뒤 서버 `ps` → 표준 입력 EOF로 kubectl을 끝내는 래퍼 → `pods/portforward` 없는 RBAC의 거부 문구와 종료 코드, 없는 서비스·포트 → v1.24·v1.27 클라이언트 비교.

## 3. `Ctrl/Cmd+Shift+P` 충돌

방법과 결과:

- 터미널: xterm.js 6.0.0을 Playwright Chromium과 WebKit에 띄우고 키를 눌러 `onData`로 PTY에 갈 바이트를 받았다(스크립트는 세션 임시 폴더에 두고 저장소에 넣지 않았다).

  | 키 | Chromium | WebKit |
  |---|---|---|
  | `Ctrl+P` | `10` | `10` |
  | `Ctrl+Shift+P` | 보내지 않음 | 보내지 않음 |
  | `Cmd+Shift+P`, `Cmd+P` | 보내지 않음 | 보내지 않음 |
  | `Ctrl+Shift+S`, `Ctrl+Shift+L`(기존 앱 키) | 보내지 않음 | 보내지 않음 |

  두 엔진 모두 keydown은 `code=KeyP`, `ctrlKey`/`metaKey`, `shiftKey=true`로 페이지에 온다. 앱의 kitty 키보드 지원은 수정자가 붙은 Enter만 다르게 보내므로(`kittyKeyboard.ts`) 이 키는 바뀌지 않는다. 따라서 터미널 안의 프로그램(vim, tmux, CLI 에이전트)은 지금도 DachsTerm에서 `Ctrl+Shift+P`를 받지 못하고, 앱이 이 키를 가져가도 잃는 것이 없다. `Ctrl+P`는 그대로 터미널로 간다.
- 내장 편집기: Monaco 0.57.0의 명령 목록 키는 F1뿐이다(`standaloneCommandsQuickAccess.js`). `Ctrl/Cmd+Shift+P` 바인딩은 없다.
- 앱의 다른 키: `src`에 `KeyP`를 쓰는 곳이 없다. IX.1 회귀 테스트(`tests/ui/shortcuts.spec.ts`)가 이 키를 눌러 아무 창도 열리지 않음을 확인한다.
- macOS 메뉴: `macos_menu.rs`의 메뉴에 `⇧⌘P`(페이지 설정 등) 항목이 없다.

대기:

- Windows WebView2 실제 앱에서 브라우저 단축키가 먼저 가져가지 않는지(기존 `Ctrl+Shift` 키와 같은 경로라 문제를 예상하지 않음).
- macOS WKWebView 패키지 앱에서 `Cmd+Shift+P`가 페이지에 오는지.
- 한글 조합 중에 눌렀을 때 조합 글자가 남는지(Windows 물리 IME, Mac 한글 입력기). 기존 `Ctrl/Cmd+Shift` 키와 같은 처리라 IX.2의 팔레트 실기기 확인과 함께 한다.

## 4. `authorized_keys` 추가 스크립트

환경(이미지를 새로 빌드하지 못해 기존 검사 이미지에 전용 sshd 설정을 얹었다):

| 서버 | 이미지 | OpenSSH | `/bin/sh` | 로그인 셸 |
|---|---|---|---|---|
| Debian 12 | `dachsterm-openssh-probe` | 9.2p1 Debian-2+deb12u10 | dash 0.5.12 | bash 5.2, dash, zsh 5.9 |
| Alpine 3.22.1 | `dachsterm-git-https` + `apk add openssh-server` | 10.0p2 | busybox 1.37.0 | ash |

- 두 서버 모두 `sshd -T`가 `strictmodes yes`. 처음 접속용 키는 root 소유 `/etc/ssh/bootstrap/%u`에 두어 `~/.ssh` 상태와 무관하게 접속했다.
- 실행: `ssh -T … "sh -c '<스크립트>'" < new.pub`(PTY 없는 실행 채널, 공개키는 표준 입력). 한 줄로 이으면 2,715바이트이고 `!`·줄바꿈·연속 백슬래시를 쓰지 않아 csh 계열 로그인 셸에서도 깨지지 않는다.
- Mac 보조: `$SHELL -c`를 bash 3.2·zsh·tcsh·csh·ksh·dash로, 안쪽 sh를 bash 3.2·dash로 바꿔 12조합 모두 `added` → `present`.

결과 줄 규약: 마지막 줄은 항상 `DT_RESULT <상태>`, 경고는 그 앞의 `DT_WARN <이유>`. 키 내용은 출력하지 않는다. 종료 코드 0 추가, 10 이미 있음, 11 옵션과 함께 이미 있음, 20 입력 거부, 21 지원하지 않는 서버, 22 대상 거부(링크·파일 아님), 23 쓰기 실패.

| 경우 | 결과 | 모드(`.ssh`/파일) | 새 키 로그인 |
|---|---|---|---|
| a. `~/.ssh` 없음 | `added` 0 | 700 / 600 | 성공 |
| a2. 같은 키로 다시 | `present` 10, 파일 그대로 | — | — |
| b. 다른 키 2줄 + `from=` 옵션, 마지막 줄 개행 없음 | `added` 0, 3줄(붙지 않음) | 700 / 600 | 성공 |
| c. 같은 키가 다른 주석으로 | `present` 10, sha256 같음 | 그대로 | 성공 |
| c2. 같은 키가 `from="10.0.0.1"`과 함께 | `present_with_options` 11, 그대로 | 그대로 | 실패(`Refused by key options`) |
| d. 디렉터리 0755 + 파일 0644 | `added` 0 | 755 / **600** | 성공 |
| d. 디렉터리 0775 + 파일 0664 | `DT_WARN ssh_dir_writable`, `added` | 775 / 600 | Debian 성공, **Alpine 실패** |
| e. 홈 0775 | `DT_WARN home_writable`, `added` | — | Debian 성공, **Alpine 실패**(0757은 둘 다 실패) |
| f. 빈 입력, 두 줄, 개인키 머리, `no-pty` 접두 | 모두 `bad_input` 20, 파일 sha256 같음 | — | — |
| g. `authorized_keys`가 심볼릭 링크 | `keys_symlink` 22, 대상 파일 그대로 | — | (sshd는 링크를 따라감) |

StrictModes 모드 판정(키를 직접 넣어 확인):

| 디렉터리 / 파일 | Debian 9.2p1 | Alpine 10.0p2 |
|---|---|---|
| 700/600, 755/600, 700/644, 755/644 | 허용 | 허용 |
| 775/600, 700/664 | 허용 | 거부 |
| 757/600, 700/606, 700/666 | 거부 | 거부 |

Debian 패치는 그 그룹의 구성원이 본인뿐일 때만 group 쓰기를 허용한다. 다른 사용자를 그룹에 넣자 775·664·홈 775 모두 거부됐다. 거부 때 서버 로그는 `Authentication refused: bad ownership or modes for directory|file …`이고 클라이언트에는 `Permission denied (publickey).`만 보인다. 앱은 서버 로그를 볼 수 없으므로 원인을 직접 알아낼 수 없다.

Mac 보조 검사(bash 3.2·BSD awk와 dash 결과 같음): CRLF 파일의 같은 키 `present`, 주석 처리된 같은 키는 `added`, `command="echo <키>"`처럼 옵션 문자열 안에만 있으면 `added`(오탐 없음), 이스케이프된 따옴표가 있는 옵션 뒤의 키 `present_with_options`, `.ssh`가 일반 파일 22, `.ssh`가 디렉터리 링크면 `added`, 읽기 전용 파일 23, 탭·CR·잘못된 base64·`ssh-dss` 입력 20.

측정한 스크립트(IX.7 구현의 출발점):

```sh
# authorized_keys installer (readable form). Each non-comment line is joined with a
# single space into one line, so every line must end in a way that stays valid sh
# when joined: after ';', '{', 'then', 'do', 'else', '|', '||', '&&' or an awk
# program fragment inside single quotes. No '!' and no newline-dependent syntax.
# Exit: 0 added, 10 present, 11 present with options, 20 bad input,
#       21 unsupported server, 22 refused target, 23 write failure.
umask 077;
LC_ALL=C; export LC_ALL;
case "$(uname -s 2>/dev/null)" in ""|CYGWIN*|MINGW*|MSYS*|Windows*) echo "DT_RESULT unsupported_os"; exit 21;; esac;
command -v awk >/dev/null 2>&1 || { echo "DT_RESULT no_awk"; exit 21; };
{ [ -n "${HOME:-}" ] && cd "$HOME"; } || { echo "DT_RESULT no_home"; exit 22; };
T='^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh[.]com|sk-ecdsa-sha2-nistp256@openssh[.]com)$';
key=$(awk -v T="$T" '
 { n++; line = $0 }
 END {
  split(line, f, " ");
  ok = (n == 1 && length(line) <= 8192 && line ~ /^[^ ]+ [^ ]+( |$)/ && (line ~ /[[:cntrl:]]/) == 0);
  ok = (ok && f[1] ~ T && f[2] ~ /^AAAA[A-Za-z0-9+\/]+=*$/ && length(f[2]) % 4 == 0);
  if (ok) print line; else exit 1
 }') || { echo "DT_RESULT bad_input"; exit 20; };
kt=${key%% *}; rest=${key#* }; kb=${rest%% *};
wr() { ls -ldL "$1" 2>/dev/null | awk '{ m = $1; if (substr(m, 6, 1) == "w" || substr(m, 9, 1) == "w") print "y" }'; };
[ -n "$(wr .)" ] && echo "DT_WARN home_writable";
d=.ssh; f=.ssh/authorized_keys;
if [ -d "$d" ]; then
 [ -n "$(wr "$d")" ] && echo "DT_WARN ssh_dir_writable";
elif [ -e "$d" ] || [ -L "$d" ]; then
 echo "DT_RESULT ssh_dir_not_dir"; exit 22;
else
 mkdir "$d" && chmod 700 "$d" || { echo "DT_RESULT mkdir_failed"; exit 23; };
fi;
if [ -L "$f" ]; then echo "DT_RESULT keys_symlink"; exit 22; fi;
if [ -e "$f" ]; then
 [ -f "$f" ] || { echo "DT_RESULT keys_not_file"; exit 22; };
 [ -r "$f" ] || { echo "DT_RESULT keys_unreadable"; exit 23; };
 found=$(awk -v t="$kt" -v b="$kb" -v T="$T" '
  BEGIN { bs = sprintf("%c", 92); found = 0 }
  {
   s = $0; sub(/\r$/, "", s); sub(/^[ \t]+/, "", s);
   if (s == "" || substr(s, 1, 1) == "#") next;
   split(s, g, " "); opts = 0;
   if (g[1] ~ T) opts = 0; else {
    q = 0; L = length(s);
    for (i = 1; i <= L; i++) {
     c = substr(s, i, 1);
     if (q) { if (c == bs) i++; else if (c == "\"") q = 0 }
     else if (c == "\"") q = 1;
     else if (c == " " || c == "\t") break
    }
    s = substr(s, i); split(s, g, " "); opts = 1
   }
   if (g[1] == t && g[2] == b) { if (opts == 0) { found = 1; exit } found = 2 }
  }
  END { print found }' "$f") || { echo "DT_RESULT keys_unreadable"; exit 23; };
 [ "$found" = 1 ] && { echo "DT_RESULT present"; exit 10; };
 [ "$found" = 2 ] && { echo "DT_RESULT present_with_options"; exit 11; };
 [ -w "$f" ] || { echo "DT_RESULT keys_not_writable"; exit 23; };
 if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then p='\n%s\n'; else p='%s\n'; fi;
else
 p='%s\n';
fi;
printf "$p" "$key" >> "$f" || { echo "DT_RESULT write_failed"; exit 23; };
chmod 600 "$f" 2>/dev/null || echo "DT_WARN chmod_failed";
if command -v restorecon >/dev/null 2>&1; then restorecon -F "$d" "$f" >/dev/null 2>&1; fi;
echo "DT_RESULT added"; exit 0
```

대기:

- Windows OpenSSH 서버: 환경 없음. 기본 셸이 cmd·PowerShell이면 `DT_RESULT` 줄이 없으므로 그것으로 "지원하지 않는 서버"를 판정하고, Cygwin·MSYS sh는 `uname` 검사로 21이 된다는 것은 추론이다.
- fish·tcsh 로그인 셸을 sshd 경유로(설치 빌드가 Docker 과부하로 실패). tcsh·csh는 Mac 로컬 `$SHELL -c`로만 확인했다.
- SELinux `restorecon`(컨테이너에 SELinux 없음), 원격 macOS(bash 3.2를 Mac 로컬에서만 확인).
- 동시에 두 번 실행할 때의 중복 추가: 잠금이 없다. 앱이 한 번에 하나만 실행하면 된다.

## IX.1 검증

대상: `feat/ix1-action-catalog` 미커밋 작업 트리, macOS.

- `npm run typecheck`, `npm run lint`, `npm run format:check` 통과.
- `npx vitest run`: 130 파일, 1471 테스트 통과. 새 테스트: `src/app/actionCatalog.test.ts`(계약 5건), `src/app/useHandoffRouter.test.ts`(3건).
- `npx playwright test`(chromium·webkit 프로젝트): 633 통과. 새 테스트 3건: `tests/ui/shortcuts.spec.ts`(도움말 문구·키 표시, 제목 줄·사이드바·연결 트리의 키 안내, 각 키가 여는 창, `Ctrl/Cmd+Shift+P`가 비어 있음)와 `port-tools.spec.ts`의 `서비스 연결로 보기`가 받는 쪽이 있을 때만 나오고 `serviceCheck`를 보내는지. 키 표시 기댓값은 IX.1 전 `ShortcutList.tsx`의 문구다.
- 미확인: Windows에서의 실행(키 표시의 Windows 형태는 테스트 기댓값으로만 확인), 실제 앱(WebView2·WKWebView).

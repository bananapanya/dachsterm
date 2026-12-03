# 기능 통합(IX) 검증 기록

[설계안](../design/integration.md)의 IX.0 실측과 IX 구현의 검증을 둔다. progress에는 결론만 적는다.

- 실측 환경: MacBook(Apple Silicon, macOS, Darwin 27.2.0), Docker Desktop, 2026-11-30. Windows 실측은 하지 않았다.

## IX.0 실측 요약

| # | 항목 | 결과 | 설계 변경 |
|---|---|---|---|
| 1 | OS 알림을 눌렀을 때 | 코드 조사만. 실제 클릭은 두 OS 모두 **대기** | §2.4: 클릭으로 탭 이동은 `tap`이 오는 것을 확인한 OS에서만 켠다 |
| 2 | 실행 채널의 `kubectl port-forward` | 래퍼 없이는 채널을 닫아도 연결이 끊겨도 서버에 kubectl이 남는다. 표준 입력 EOF 래퍼로 모든 경우 정리됨. 제품 엔진(russh)의 채널 닫기는 IX.4에서 실제 OpenSSH와 kind의 실제 kubectl로 확인. systemd 호스트는 **대기** | §3: 래퍼 필수, 채널 표준 입력을 열어 둠, 화살표 오른쪽은 컨테이너 포트, 프로세스 종료를 터널 종료로 처리 |
| 3 | `Ctrl/Cmd+Shift+P` 충돌 | 터미널·편집기·앱 키·macOS 메뉴와 겹치지 않음. Mac 실제 앱(`tauri dev`)과 한글 조합 중은 IX.2에서 사람이 확인. Windows WebView2·물리 IME는 **대기** | 없음(§8 결정 1 유지) |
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

첫 시도는 Docker 자원 부족(다른 프로젝트의 kind 클러스터 6개)으로 클러스터를 띄우지 못했다. 사용자가 다른 컨테이너를 모두 멈춘 뒤 다시 측정했다.

환경: kind v0.32.0 단일 노드(이미지는 `kube-fixture.sh`와 같은 고정값, 서버 v1.37.0), SSH 서버는 `dachsterm-openssh-probe`로 띄운 컨테이너(Debian 12, OpenSSH 9.2, `/bin/sh`는 dash, `kind` 네트워크). 실행은 `ssh -T`(PTY 없는 실행 채널). 대상은 nginx 디플로이먼트와 서비스 `web`(`http 80→80`, `alt 9090→8080`). kubectl linux/arm64 v1.36.1·v1.27.16·v1.24.17은 dl.k8s.io에서 받아 sha256을 확인했다. 서버에 curl이 없어 접속 확인은 python3로 했다.

### 출력 형식

```text
$ ssh -T pf 'kubectl -n pf port-forward --address 127.0.0.1 svc/web :80'
stdout [0.178s] Forwarding from 127.0.0.1:36395 -> 80
stdout [3.209s] Handling connection for 36395
stderr (없음)
```

- `pod/<이름> :80`, `deploy/web :80`도 같은 형식이다. 포트 여러 개(`:80 :9090`)는 줄도 여러 개다.
- `--address 127.0.0.1`이면 `[::1]` 줄이 없고 리스너도 `127.0.0.1` 하나다. `--address`를 빼거나 `localhost`면 `Forwarding from [::1]:<n> -> 80` 줄이 더 나온다.
- **화살표 오른쪽은 서비스 포트가 아니라 컨테이너 포트(targetPort)다.** `svc/web :9090` → `-> 8080`, `:http` → `-> 80`.
- `Handling connection for <n>`은 로컬 포트에 TCP 연결이 들어올 때마다 stdout에 한 줄씩 나온다.

### 채널이 끝난 뒤 kubectl의 수명

클라이언트의 표준 입력은 열어 둔 채로 측정했다. 표준 입력이 `/dev/null`이면 ssh가 시작하자마자 EOF를 보낸다.

래퍼 없이 실행하면 **세 경우 모두 kubectl이 남는다.**

| 경우 | 직후·10초 뒤 서버 | 포워딩 포트에 새 연결 |
|---|---|---|
| (a) 연결은 두고 채널만 닫기(OpenSSH 다중화, 세션 클라이언트 `kill -9`) | `kubectl` 살아 있음(부모는 sshd 세션, fd 0/1/2는 pipe). sshd가 자식이 살아 있는 동안 CLOSE에 답하지 않아 채널이 반쯤 열린 채로 남음 | 그 연결은 `ECONNRESET`, 이때 kubectl이 SIGPIPE로 끝나고(종료 상태 141) 다음 연결은 거부 |
| (b) 연결 전체 끊기(마스터 `kill -9`) | PID 1로 재입양된 채 살아 있음 | 같음 |
| (c) 다중화 없는 연결의 클라이언트 `kill -9` | 같음 | 같음 |

즉 kubectl은 다음 연결이 와서 `Handling connection` 줄을 끊긴 stdout에 쓸 때까지 서버의 포트를 잡고 있고, 그 첫 연결은 실패한다. 연결이 오지 않으면 끝나지 않는다.

래퍼 `sh -c 'kubectl … & p=$!; cat >/dev/null; kill "$p"; wait "$p"'`:

- (a)·(b)·(c) 모두 채널이 끝난 뒤 1~15ms 안에 kubectl과 `cat`이 사라졌고, 10초 뒤와 새 연결 뒤에도 남은 프로세스가 없었다. (a)에서는 sshd가 `exit-status`와 CLOSE를 보내 채널도 정상으로 닫혔다.
- 래퍼 안에서도 `Forwarding from`과 `Handling connection` 줄이 클라이언트에 그대로 온다(백그라운드 kubectl의 fd 0은 `/dev/null`, 1/2는 채널 pipe).
- (b)·(c)에서는 dash의 `wait`가 시그널로 끝난 작업에 대해 `Terminated`를 닫힌 stderr에 쓰다가 sh가 SIGPIPE로 끝난다. kubectl은 그 전에 TERM을 받아 결과는 같지만, `wait "$p" 2>/dev/null`로 쓰면 sh도 정상 종료한다.
- EOF 없이 CLOSE만 보내는 클라이언트(paramiko 5.1.0으로 확인): 래퍼는 CLOSE 뒤 1ms 안에 표준 입력 EOF를 받아 정리했다. 래퍼가 없으면 10초 동안 서버가 CLOSE에 답하지 않았고 kubectl도 남았다. 비 PTY 실행 채널에서 sshd는 채널 종료를 프로세스의 표준 입력 EOF로 전달한다.

### 오류 문구와 종료 코드

모두 stderr로 나오고 stdout은 비어 있다. v1.36.1 기준.

| 경우 | stderr | 종료 코드 |
|---|---|---|
| `pods/portforward` 권한 없음(get·list만 있는 서비스 계정, svc·pod 모두) | `error: error upgrading connection: unable to upgrade connection: pods "web-…" is forbidden: User "system:serviceaccount:pf:viewer" cannot create resource "pods/portforward" in API group "" in the namespace "pf"` | 1 |
| 없는 서비스 / 파드 / 네임스페이스 | `Error from server (NotFound): services "nope" not found` 등 | 1 |
| 없는 서비스 포트 / 이름 포트 | `error: Service web does not have a service port 8081` / `error: Service 'web' does not have a named port 'nope'` | 1 |
| 파드의 그 포트에서 아무것도 듣지 않음 | 처음에는 `Forwarding from …`이 정상으로 나오고, 첫 연결 때 `… an error occurred forwarding 33605 -> 81: … connection refused …` 뒤 `error: lost connection to pod`로 **프로세스가 끝남** | 1 |

서비스를 대상으로 해도 권한 오류에는 해석된 파드 이름이 나온다.

### 클라이언트 버전 차이(서버 1.37.0)

- 버전 차이로 거부되지 않았다. 1.24·1.27은 `kubectl version`에서만 경고를 내고 port-forward 출력에는 섞이지 않는다.
- 전송 방식: 1.36.1은 WebSocket, 1.27.16은 SPDY.
- `Forwarding from` 형식, IPv6 줄 규칙, 서비스·포트·NotFound 문구는 세 버전이 같다.
- 권한 오류: 1.24·1.27에는 `unable to upgrade connection: ` 부분이 없다.
- 대상 포트가 거부할 때: 1.27은 `error: lost connection to pod`와 종료 코드 1, **1.24는 klog 줄 `lost connection to pod`만 남기고 종료 코드 0**. 1.36은 klog 줄이 `"Unhandled Error" err="…"` 구조화 형식이다.

대기:

- systemd·logind가 있는 실제 서버. 컨테이너에는 systemd가 없어 PID 1이 sshd였다. `KillUserProcesses` 설정에 따라 (b)의 재입양 뒤 동작이 다를 수 있다. 래퍼는 이와 무관하게 표준 입력 EOF로 끝난다.
- 제품 엔진(russh `Runner::stream`)의 채널 닫기. 앱을 빌드하지 않았다. EOF 없는 CLOSE에 대한 sshd 동작은 paramiko로 대신 확인했다. IX.4 구현 때 Rust 수명 테스트와 kind 실측으로 확인한다.
- Windows 서버, OpenSSH 외 sshd.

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
- ~~macOS WKWebView에서 `Cmd+Shift+P`가 페이지에 오는지~~: IX.2 뒤 `tauri dev` 실행으로 확인(아래 IX.2 검증). 패키지 앱은 보지 않았다.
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

## IX.2 검증

대상: `feat/ix2-command-palette` 미커밋 작업 트리, macOS.

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과.
- `npx vitest run`: 131 파일, 1480 테스트 통과. 새 테스트 `src/app/paletteSearch.test.ts` 9건: 빈 검색의 묶음 순서와 최근 항목, 낱말 모두 일치(제목·보조 문구·묶음 제목), 대소문자·NFD, 제목 일치 우선과 최근 항목의 동점 처리, 최근 목록 저장(중복 제거, 20개 상한, 손상 값·저장소 차단), 항목 종류별 실행 경로(연결·로컬 셸·열린 탭·스니펫·네트워크 도구·게임·설정 분류), 막힌 이유 표시와 팔레트 자신 제외.
- `npx playwright test`: chromium·webkit 프로젝트 639 통과. 새 테스트: `tests/ui/palette.spec.ts` 5건(터미널 포커스에서 열기·검색·`Esc` 뒤 포커스 복귀, 화살표·`Enter`·최근 묶음, 막힌 항목, 설정 분류·네트워크 도구 실행, 시작 화면 안내), `tests/ui/palette.webkit.spec.ts` 1건(`Cmd+Shift+P`, 위쪽 배치, 포커스 복귀). `shortcuts.spec.ts`는 도움말에 `명령 팔레트` 줄을 더하고, IX.1의 "`Ctrl/Cmd+Shift+P`가 비어 있음" 확인을 "팔레트를 연다"로 바꿨다.
- Mac 실제 앱(2026-11-30, 사람): `dev` `3df0726`을 `npm run tauri -- dev`로 띄워 확인했다. 터미널 포커스에서 `Cmd+Shift+P`로 열리고 `Esc`로 터미널에 포커스가 돌아옴, 팔레트 검색창에서 한글 조합 중 `Enter`는 실행하지 않음, 터미널에서 한글 조합 중 `Cmd+Shift+P`를 눌러도 글자가 남거나 깨지지 않음, 저장된 연결 접속·로컬 셸 열기·스니펫이 선택된 명령 창 열기, 고른 항목이 `최근` 묶음에 나옴. 패키지 앱(`.app`)은 아니다(macos-readiness M.30).
- 미확인: Windows 실행, WebView2 실제 앱의 키 전달과 물리 IME 조합 중 동작([§3](#3-ctrlcmdshiftp-충돌)의 대기), Mac 패키지 앱.


## IX.3 검증

대상: `feat/ix3-activity` 미커밋 작업 트리, macOS. 같은 Mac의 1420 포트에 다른 작업 트리의 개발 서버가 떠 있어, Playwright는 이 트리의 Vite를 1421 포트로 띄우는 임시 설정(기본 설정에서 `baseURL`·`webServer`만 바꿈)으로 실행했다.

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과.
- `npx vitest run`: 135 파일, 1505 테스트 통과. 새 테스트: `src/lib/activity.test.ts`(상한 200, 반복 합치기, 읽음, 변경 알림, 본문 정리, OS 알림 조건과 빈도 제한, 다른 창 메시지 검증), `transferActivity.test.ts`(첫 읽기 무시, 실패 1회, 큐가 빌 때 완료 한 번, 일시정지 대기), `tunnelActivity.test.ts`(시작 실패, 스스로 끝남과 사용자 중지 구분), `chatActivity.test.ts`(대기 시작 1회, 턴 완료), `useHandoffRouter.test.ts` 2건(돌아갈 곳별 분기, 사라진 탭·창). 기존 `terminalNotify`·`useProblemAlerts` 테스트에 목록 기록 확인을 더했다.
- `npx playwright test`: chromium·webkit 프로젝트 643건 중 640 통과, 3건 실패(`dialog-layout.spec.ts` 설정·팝업 목록 2건, `kube-tree.spec.ts` 시간 경과 1건). 실행 중 이 Mac의 load average가 170~196이었다(다른 작업 트리 넷이 동시에 빌드·검사). 실패한 파일만 다시 돌리면 `dialog-layout` 설정·팝업 목록 24/24(`--repeat-each=2`), `kube-tree`·`kube-problems` 135/135(`--repeat-each=3`) 통과. 새 테스트 `tests/ui/activity.spec.ts` 4건(`--repeat-each=5`로 20/20, 읽지 않은 항목이 있을 때만 표시, 최신순·항목 선택 시 넘겨주기와 읽음, 팔레트로 빈 목록 열기·비우기·바깥 클릭, 실제 앱 화면의 팔레트 `활동 보기`).
- Rust: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked`: 782 통과, 8 무시. 새 테스트 `tunnels::tests` 2건(종료 이유 우선순위, 직렬화 이름).
- Mac 패키지 앱(M.31, 2026-12-01, 에이전트 자동 조작): debug `.app`을 최소 `PATH`와 격리 데이터 폴더로 띄우고 `connect:fixture`의 OpenSSH(127.0.0.1:42222)에 키로 접속해 확인했다. `dev` `c3bd9de`에서 활동 표시와 탭 이동, 앱 뒤에서의 기록, 팔레트, 독립 창 기록의 전달과 창 이동, 실제 SFTP 업로드 완료, 터널 시작 실패와 연결 끊김, 터널 창 이동, 모두 읽음·비우기·`Esc`가 의도대로였다.
  - 찾은 결함(수정): 탭을 독립 창으로 옮기면 그 탭이 주 창에서 빠져, 옮기기 전 항목은 "그 탭은 이미 닫혔습니다"를, 그 세션의 전송 항목은 "탭이 열려 있지 않아… 다시 연결하면"을 띄웠다. 넘겨주기 `tab`·`transfers`에 연결 ID를 담아, 주 창에 탭이 없으면 `terminal-<연결 ID>` 창을 앞으로 가져오게 했다(`useHandoffRouter.ts`). `useHandoffRouter.test.ts`에 재현 1건. `3c4fcfa` 위 수정 트리의 `.app`에서 두 항목 모두 독립 창이 앞으로 오고 오류가 없음을 확인했다.
  - 수정 뒤 게이트(같은 트리, 미커밋): typecheck·lint·prettier 통과, `npx vitest run` 143 파일 1567 통과, `tests/ui/activity.spec.ts` 4/4.
  - OS 알림은 앱 앞·뒤 모두 배너가 뜨지 않았고 시스템 설정 알림 목록에 앱이 없었다(macos-readiness M.36). 사람이 macOS 허용 요청에 허용한 뒤로는 앱 뒤에서 일으킨 로컬 탭 알림이 배너로 떴다. 알림을 눌렀을 때의 동작(IX.0(1))은 아직 대기다.
  - IX.3 밖에서 함께 본 것: 독립 창은 분리 전 출력을 다시 그릴 때 셸 훅 주입 명령(`DachsTermHook…`)을 그대로 보여 준다(주 창은 `directoryHook.ts`의 필터로 숨기지만 `windows.rs`의 재생 버퍼에는 원래 출력이 남는다). 독립 창의 파일 보기는 업로드가 끝나도 목록을 다시 읽지 않았고, 연결이 독립 창에 있으면 주 창 터널 창은 "먼저 연결하세요"라고 한다. 같은 이유로 그 세션의 전송 항목 제목에 세션 이름이 빠진다.
- 미확인: Windows 실제 앱, 하이라이트 규칙·쿠버네티스 문제·채팅·업데이트 출처와 전송 실패 항목의 실제 앱 동작, OS 알림 표시와 클릭.

## IX.7 검증

대상: `feat/ix7-ssh-key-install`(IX.3이 들어간 `dev` `4ec2052`를 병합한 뒤), macOS(Apple Silicon), 2026-11-30. 실제 OpenSSH 검사는 병합 전 커밋 `7ec6e59`의 내용으로 돌렸다(병합으로 바뀐 Rust는 IX.3·AT.8 쪽이고 `key_install`과 `remote_exec`는 그대로다).

- `npm run typecheck`, `npm run lint`, `npx prettier --check src`, `npm run build` 통과.
- `npx vitest run`: 136 파일, 1511 테스트 통과(병합 전 132 파일 1486). 새 테스트: `src/features/keyInstall/keyInstall.test.ts` 5건(SSH 세션만, 결과·경고·시험 접속 문구, 전환 제안 조건, 전환 인자), `useHandoffRouter.test.ts`에 `installKey` 분기와 삭제된 세션 1건.
- `npx playwright test`: chromium·webkit 647 통과. 병합 뒤 전체 실행에서 `dialog-layout.spec.ts`의 `pms-retro-light 560` 1건이 대화상자를 5초 안에 찾지 못해 실패했고 그 테스트만 다시 돌려 통과했다. 병합 전 실행에서는 `file-tab.spec.ts` 미리보기와 `kube-tree.spec.ts` 각 1건이 같은 식으로 실패했다가 다시 돌려 통과했다(모두 이 변경과 관계없는 화면, 같은 시각 Docker 부하). 새 테스트 `tests/ui/key-install.spec.ts` 4건: 키 만들기 결과에서 넘겨주기와 확인 전 미실행·SSH 세션만·서버·경유·계정 표시, 호스트키 카드와 진행 문구, 결과·경고·시험 접속 뒤 인증 전환(`save_session` 인자)과 기본 포커스, Passphrase 칸과 취소(`disconnect`) 뒤 폼 복귀, 시험 접속이 없으면 전환 제안 없음, 세션 폼에서 연 키 만들기에는 버튼 없음. 이 저장소 밖 다른 세션의 vite가 1420 포트를 잡고 있어 같은 설정에 포트만 바꾼 임시 설정으로 이 작업 트리의 서버를 띄워 실행했다.
- Rust: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test -p dachsterm --lib --locked` 791건 통과(병합 뒤). 새 테스트 `key_install` 9건: 결과 줄 해석(경고·종료 코드 불일치·결과 없음·모르는 상태), 그리고 실제 스크립트를 `/bin/sh -c` 한 줄로 임시 홈에서 실행해 추가·재실행 `present`·다른 주석·다른 줄 보존과 개행 없는 마지막 줄·파일 0644 → 0600·옵션 붙은 같은 키·입력 거부 5종(`.ssh`를 만들지 않음)·링크 거부·그룹 쓰기 `.ssh` 경고와 모드 유지. `remote_exec` 3건 통과.
- 실제 OpenSSH(`node scripts/run-engine-probe.mjs --key-install-only`, Debian OpenSSH 검사 환경, 제품 엔진): 비밀번호 세션으로 새 Ed25519 키 추가 → `added`·경고 없음·키만으로 시험 접속 성공, 다시 → `present`·성공. Passphrase 키: Passphrase 없이 `added`·시험 접속 건너뜀, Passphrase로 `present`·성공, 틀린 Passphrase는 시험 접속 실패. 그 키로 인증을 바꾼 세션의 터미널 접속 성공. 모든 실행 뒤 연결 등록이 남지 않음. probe 본체는 `PASS Phase 1 product engine probes`로 끝났고, runner 종료 코드 1은 마지막 컨테이너 삭제(`docker rm`)가 Docker 과부하로 30초 제한을 넘긴 것이다.
- 전체 `npm run probe:engine`(2026-12-01, `dev` `e80e371`, macOS): 끝까지 통과(`PASS` 64줄, 종료 코드 0). IX.7 세 항목(추가·중복, Passphrase 키의 시험 접속, 바꾼 키로 터미널 로그인)과 전에 실패하던 LFS 자격 증명 항목도 통과했다.
- Mac 실제 앱(M.33, 2026-12-01): debug `.app`을 빈 환경의 `open`(`PATH=/usr/bin:/bin:/usr/sbin:/sbin`)과 격리한 데이터 폴더로 띄우고, 사람 대신 손쉬운 사용(System Events)으로 버튼을 누르고 값을 넣었다. 세션 선택과 `Enter`는 앱을 앞으로 가져와 키 입력으로, 세션 행 더블클릭은 CGEvent로 했다. 서버는 OpenSSH 검사 이미지 컨테이너, 세션은 비밀번호를 저장하지 않은 비밀번호 인증.
  - 도구 → SSH 키 만들기(Passphrase, scratchpad 폴더) → 결과의 `세션에 등록…` → 확인 창(키 경로·지문, SSH 세션 선택, 서버·계정·`~/.ssh/authorized_keys`, Passphrase 칸) → `등록` → 저장 안 된 비밀번호 카드 → 호스트키 카드(컨테이너 호스트키 지문과 같음) → "추가했습니다"·"새 키만으로 시험 접속에 성공했습니다"·전환 제안, 기본 포커스 `닫기`. 서버 파일은 `.ssh` 700·`authorized_keys` 600, 기존 3줄 뒤 1줄 추가, 지문 일치.
  - `이 세션의 인증을 이 키로 바꾸기`(Passphrase 저장 안 함) → DB에 `auth=key`·새 키 경로·비밀 없음. 세션을 더블클릭하면 Passphrase 창이 뜨고, 넣으면 터미널 로그인 성공.
  - 키 인증으로 바뀐 세션에 두 번째 Passphrase 키 등록: 등록용 로그인이 지금 키의 Passphrase를 카드로 묻고, 추가·시험 접속 성공, 전환 제안은 "지금 인증 방식은 다른 개인키입니다".
  - 찾아서 고친 결함 3건(`fix/m33-key-install-findings`): (1) Passphrase로 암호화된 OpenSSH 키는 주석이 암호화 구역 안에 있어 등록한 줄에서 주석이 빠졌다. 같은 키의 `.pub` 파일 주석을 쓰게 했다(`ssh_keys::public`, 세션 폼의 키 정보도 같이 나아짐). (2) 확인 창 실행 단계의 서버 질문 카드(`<form>`)가 대화상자 본문의 마지막 form으로 잡혀 카드 버튼 줄이 대화상자 바닥줄 스타일(음수 여백·sticky)을 받아 카드에 가로 스크롤이 생겼다. 카드를 `div`로 감쌌다. (3) IX.7 이전부터 있던 결함: 비밀을 저장하지 않은 세션을 연결 트리에서 `Enter`로 열면 같은 `Enter`가 새로 뜬 인증 창 입력란에서 빈 값으로 제출되어 곧바로 "개인키 또는 Passphrase를 확인하세요"로 실패했다(실제 앱에서 두 번 재현). 행의 `Enter`에서 기본 동작을 막았다. 세 가지 모두 고친 앱으로 다시 확인했다(두 번째 키 줄에 주석 `m33b-check`, 카드 가로 스크롤 없음, `Enter`로 Passphrase 창이 뜨고 기다림).
  - 수정 검증(미커밋 트리, `dev` `e80e371` 기준): 새 테스트는 고치기 전 코드로 실패를 확인했다. `key_install::tests::an_encrypted_key_line_keeps_its_comment`, `ssh_keys` 주석 단언(다른 키의 `.pub`는 쓰지 않음), Playwright `connection-enter.spec.ts`(chromium)·`connection-enter.webkit.spec.ts`(webkit), `key-install.spec.ts`의 카드 단계(가로 넘침 없음·버튼 줄 `position: static`·`auth_reply`). typecheck·lint·format, vitest 143 파일 1567, Playwright 667, fmt·clippy, `cargo test -p dachsterm --lib` 807 통과·10 무시.
- 결론: §9의 IX.7 완료 기준(스크립트의 중복·권한 Rust 검사, UI 검사, OpenSSH 검사 환경에서 등록 뒤 그 키로 접속)을 모두 통과해 IX.7은 완료다. 아래 미확인 항목은 완료 기준 밖이며 IX.10 회귀에서 본다.
- 미확인: Windows 실제 앱의 화면 조작과 실행, Mac 패키지 앱에서 Passphrase를 OS 저장소(Keychain)에 저장하는 전환, 경유지가 있는 세션과 OTP 서버의 실제 등록, csh·fish 로그인 셸 서버(IX.0(4)의 대기 그대로), Windows OpenSSH 서버(지원하지 않음 안내만 단위 테스트).

## IX.4 검증

대상: `feat/ix4-kube-port-forward`, macOS. 아래 숫자는 처음 구현한 트리(`dev` `44ccb96` 기준)의 결과이고, IX.3이 병합된 `dev`(`4ec2052`)를 합친 뒤 다시 돌린 결과는 이 절 끝에 있다.

- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked`: 라이브러리 794 통과, 9 무시. 새 테스트는 `kube::port_forward` 12건(명령줄, 래퍼 문자열, `Forwarding from` 파서·조각난 출력·상한, 대상 검사, 등록부의 하나·연결·전체 닫기, 열기 전 실패 분류, 열린 뒤 끝난 이유, 이 PC 클러스터의 셸 없는 인자 분해, 이 PC의 `sh`로 래퍼 수명 2건)과 실제 SSH 1건(`#[ignore]`, 아래), `kube::forward_ports` 2건(서비스·파드 포트), `kube::state` 1건(IX.0에서 측정한 1.36·1.27·1.24 거부 문구).
  - 래퍼 수명(macOS `/bin/sh`): 표준 입력을 닫으면 대역 kubectl과 스크립트가 5초 안에 끝남, 대역 kubectl이 먼저 끝나면 표준 입력이 열려 있어도 스크립트가 그 종료 코드로 끝남.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과. `npm test`: 132 파일, 1487 통과. 새 테스트: `portForwardModel.test.ts` 6건, `actionModel.test.ts`에 서비스 묶음 메뉴 1건.
- Playwright(chromium·webkit 프로젝트): 644건 중 643 통과, `dialog-layout.spec.ts`의 `pms-retro-light 560: settings and popup layout inventory` 1건이 180초 제한을 넘겼고 단독 재실행에서 통과했다(같은 Docker에서 다른 프로젝트의 kind 클러스터가 CPU를 쓰던 때). 새 테스트 `tests/ui/kube-port-forward.spec.ts` 5건: 파드 메뉴 → 포트 고르기 전 `열기` 비활성 → 연 뒤 주소 표시와 머리의 `열린 포트 1` → 목록에서 닫기, 거부 문구, 선언 포트 없는 파드의 직접 입력과 범위 검사, 백엔드가 알린 종료의 안내와 지우기, 서비스 묶음 메뉴가 서비스 대상으로 포트를 조회. 1420 포트를 다른 세션의 개발 서버가 쓰고 있어 이 작업 트리의 Vite를 1431 포트로 띄운 설정으로 실행했다.
- 실제 SSH(`npm run probe:kube-forward`, `npm run connect:fixture -- up`의 경유지: Debian, OpenSSH, `/bin/sh` dash): 제품 경로(russh 실행 채널, 래퍼, `Tunnels` 임시 터널, 등록부)를 그대로 쓰고 kubectl만 같은 줄을 찍고 TCP를 받는 Python 대역으로 바꿨다. 통과(2회).
  - 사용자 닫기: 터널로 내 PC 포트에 접속해 응답을 받음 → 닫기 → `Closed` 알림, 서버의 대역 프로세스 0개, 내 PC 포트 닫힘, 등록 비어 있음.
  - kubectl이 먼저 끝남: `Exited { "error: lost connection to pod" }`, 터널·등록 정리, 서버 프로세스 0개.
  - 권한 거부 문구로 끝남: `Refused(Forbidden)`, 아무것도 등록되지 않음.
  - 연결 전체 끊기: 알림이 오고 등록이 비고, 미리 열어 둔 두 번째 연결에서 서버 프로세스 0개.
  - 검사 서버가 부하로 느려(원격 명령 한 번 1~5초) 검사용 접속에 3회 재시도와 터미널 출력 ACK를 넣었다. ACK가 없으면 연결 전체의 채널이 멈춘다.
- 실제 kubectl과 kind(`npm run test:kube-forward`, `bash scripts/kube-fixture.sh ix4 up`, `DACHSTERM_KUBE_FIXTURE=ix4`): kind v0.32.0 단일 노드, 서버와 kubectl v1.37.0, SSH 서버는 kind 네트워크의 OpenSSH 컨테이너. 제품의 SSH 연결·`open`·`forward_ports::read`를 그대로 쓰고 서버 상태는 `docker exec`로 따로 봤다. `dev` `f66b66a`에 검사만 더한 트리에서 통과(2회, 34~41초).
  - 포트 조회: 서비스 `web`은 `80 http → http`, `9090 alt → 8080`, 파드 `lone`은 `80 http nginx`. `view` 권한 계정도 조회는 된다. 없는 서비스는 `Blocked`.
  - 서비스 `svc/web:80`: 내 PC 포트로 nginx 첫 화면을 받음 → 닫기 → `Closed`, 서버의 `port-forward` 프로세스 0개, 내 PC 포트 닫힘.
  - 거부: `view` 권한 계정 `Forbidden`, 없는 서비스 `NotFound`, 없는 서비스 포트 8081 `NoSuchPort`. 아무것도 등록되지 않고 서버 프로세스도 남지 않음.
  - 파드 삭제: `pod/lone:80`을 연 뒤 파드를 지우면 **kubectl이 30초 동안 끝나지 않았다**. 그 뒤 첫 연결이 실패하면서 `Exited { "error: lost connection to pod" }`로 끝났고 터널·등록·서버 프로세스가 정리됐다. 그때까지 화면에는 열린 포트로 남는다(설계안 §3과 사용자 안내에 적음).
  - 연결 전체 끊기: 알림이 오고 등록이 비고 서버 프로세스 0개.
  - 측정 전 Docker 엔진이 응답하지 않아 Docker Desktop을 다시 시작했고, 다른 프로젝트의 kind 노드는 측정 동안 멈췄다.
- 대기:
  - systemd·logind가 있는 실제 서버.
  - 실제 앱 조작: Mac `tauri dev`·패키지 앱에서 메뉴 → 확인 창 → 브라우저로 열기, 이 PC 클러스터의 패키지 앱(Finder 실행 `PATH`)에서 로컬 kubectl 포워딩(macos-readiness M.34). Windows 실행 전체.
- IX.3 병합 뒤(`dev` `4ec2052`를 합친 트리, 커밋 전): `cargo fmt --check`·`clippy -D warnings` 통과, `cargo test --workspace` 라이브러리 797 통과·9 무시, typecheck·lint·format·build 통과, `npm test` 136 파일·1512 통과, Playwright(chromium·webkit, 1431 포트 설정) 648 통과. 병합으로 `KubeWorkspace.tsx`가 401줄이 되어 `Phase` 타입을 `kubeModel.ts`의 `WorkspacePhase`로 옮겼다(396줄).
- IX.7 병합 뒤(`dev` `35eac6a`를 합친 트리, 커밋 전): fmt·clippy 통과, `cargo test --workspace` 라이브러리 806 통과·9 무시, typecheck·lint·format·build 통과, `npm test` 137 파일·1518 통과, Playwright 652 통과.
- 병합한 `dev`(`f66b66a`)에서 `npm run probe:kube-forward` 통과(29초).
- kind 검사를 더한 트리(커밋 전, 프런트엔드 변경 없음): fmt·clippy 통과, `cargo test --workspace` 라이브러리 806 통과·10 무시.
- `probe:kube-forward`는 병합 전 트리에서만 통과했다. 병합 뒤 다시 돌리려 했으나 Docker가 응답하지 않았다(이 Mac의 load average 약 180, `docker ps`도 30초 안에 답하지 않음). 병합으로 들어온 `tunnels.rs` 변경(IX.3)은 종료 이유 필드를 더한 것뿐이라 이 경로의 동작은 같다고 보지만 실행으로 확인하지는 않았다.

## IX.6 검증

대상: `feat/ix6-tool-handoffs`(`origin/dev` `48fa76d`에서 갈라짐, 끝낼 때 `origin/dev`는 그대로였다), 커밋 전 작업 트리, macOS(Apple Silicon), 2026-12-01. Rust는 고치지 않았다. Playwright는 `DACHSTERM_UI_PORT=1431`로 이 트리의 Vite를 띄워 실행했다.

- `npm run lint`, `npm run format:check` 통과.
- `npm run typecheck`와 `npm run build`는 **통과하지 못했다.** 둘 다 `vite.config.ts(7,21): error TS2591: Cannot find name 'process'` 한 줄에서 멈춘다. `48fa76d`가 `vite.config.ts`에 `process.env`를 더했는데 `npm ci`로 받은 `node_modules`에는 `@types/node`가 없다. 이 변경을 걷어낸(`git stash`) 같은 커밋에서도 같은 줄이 나온다. 이 파일은 이 작업의 범위가 아니라 고치지 않았다. 그 줄을 빼고 본 결과: `src`만 넣은 임시 tsconfig의 `tsc --noEmit`은 오류 0, `tsc --noEmit -p tsconfig.tests.json`의 오류는 그 한 줄뿐, `npx vite build`는 `✓ built`.
- `npm test`(vitest): 146 파일, 1579 테스트 통과(이 변경 전 144 파일 1570). 새 테스트 9건.
  - `src/app/useHandoffRouter.test.ts` 2건: `portOpenCheck`(이 PC·세션 출발지, 삭제된 세션은 `UserError`), `forwardPort`(받는 쪽 호출, 삭제된 세션, 연결된 터미널 탭이 없을 때의 `UserError`). `can`이 두 종류에 true인지도 본다.
  - `src/app/tunnelTerminal.test.ts` 3건: 그 세션의 연결된 SSH 탭만 고름, 끊긴·연결 중·파드·로컬 탭 제외, 세션을 고치기 전 서버(호스트·포트·계정·경유지)에 붙은 탭 제외.
  - `src/features/tools/rowOffers.test.ts` 3건: 열림이 아닌 여섯 결과 모두 경로 추적 제안, 열림 행은 점검한 원격 출발지가 지금 출발지와 같을 때만 터널 제안, 터미널 탭 없음·포워딩 금지(bash·nc로 확인한 행)의 막힘 이유.
  - `src/features/kube/ingressModel.test.ts` 1건: TLS 규칙이 있으면 `https://`, 없으면 `http://`, 와일드카드·호스트 없음은 대상 없음.
- Playwright 전체(`DACHSTERM_UI_PORT=1431 npx playwright test --workers=2`, chromium·webkit 프로젝트): 681 통과(6.2분). 새 테스트 12건.
  - `tests/ui/port-tools.spec.ts` 5건: 열림이 아닌 행 → `경로 추적으로 보기` → 구역이 열리고 포커스가 `실행`에 있으며 `net_trace`는 누르기 전까지 0회, `닫기`는 실행 중인 추적을 취소. 출발지가 바뀐 목록의 추적은 `실행`이 비활성이고 새 점검이 구역을 닫음. 원격 출발지에서 점검한 열림 행만 `이 포트를 내 PC로 열기`가 나오고 `forwardPort`를 보내며 `tunnel_start`는 부르지 않음(이 PC에서 점검한 목록, 닫힌 행에는 없음. bash로 확인한 행은 이유와 함께 비활성). 터미널 탭이 없는 세션은 이유와 함께 비활성이고 받는 쪽이 없으면 항목이 없음. `portOpenCheck`를 받으면 대상만 채우고(쓰던 포트 값 유지, 포커스는 포트 칸) `net_port_check` 0회, `Enter`를 눌러야 시작, 세션이 딸려 오면 출발지를 맞추되 점검은 하지 않음.
  - `tests/ui/service-tool.spec.ts` 2건: `serviceCheck`를 받으면 대상·형식만 채우고 `net_service_check` 0회, `점검`을 눌러야 시작. 세션이 딸려 오면 출발지 로그인(`net_connect`)만 하고 연결된 뒤에도 점검하지 않음. 고치기 전에는 출발지가 준비되면 바로 점검했다.
  - `tests/ui/tunnels.spec.ts` 1건: 받은 `호스트:포트`가 있는 `서버 포트 열기` 창은 `터널 열기`를 누르기 전 `tunnel_start` 0회, 누르면 그 대상으로 `local` 터널 하나(`url_open` 없음), `실행 중`에 나오고 버튼은 `열려 있음`, `중지`하면 다시 열 수 있음.
  - `tests/ui/kube-ingress.spec.ts` 3건: 받는 쪽이 없으면 `서비스 연결로 보기` 없음. 있으면 호스트 행에서 `http://`·`https://` 대상과 세션 ID를 보내고, 호스트 없는 행은 이유와 함께 비활성, 경로 행에는 없음. 이 PC의 kubeconfig 클러스터는 출발지가 이 PC.
  - `tests/ui/connection-enter.spec.ts` 1건: 연결 트리의 SSH 세션 메뉴에 받는 쪽이 있을 때만 `포트 개통 확인…`이 나오고 세션 호스트와 이 PC 출발지를 보냄.
- 줄 수: `App.tsx` 711(그대로), `TunnelPanel.tsx` 467·`KubeTree.tsx` 440(고치지 않음), `KubeWorkspace.tsx` 396 → 397, `ConnectionTree.tsx` 370 → 381, `IngressView.tsx` 288 → 313.
- 실행하지 않은 검증:
  - Windows 네이티브 검사 `npm run test:port-tools`(와 `test:service-tools`): macOS에서 실행할 수 없고 Docker도 띄우지 않았다. `scripts/lib/service-tools-stages.mjs`의 `port check row to service check` 단계가 넘겨받자마자 점검이 시작되는 데 기대고 있어, 대상이 채워지고 결과가 없음을 본 뒤 `점검`을 누르게 고쳤다. 새 단계 `scripts/lib/tool-handoff-stages.mjs`(터미널이 연결된 뒤 실행)는 닫힌 행의 추적 구역이 시작되지 않은 채 열리는지, 열림 행의 터널 창에서 `터널 열기` 전에는 터널이 없고 누른 뒤 내 PC 포트로 에코가 오는지와 `중지`, 연결 트리의 `포트 개통 확인…`이 대상만 채우는지를 본다. 두 파일 모두 `node --check`·eslint·prettier만 통과한 상태다.
  - 실제 앱(Mac `tauri dev`·패키지 앱, Windows)에서의 메뉴 조작, 실제 SSH 서버를 거친 임시 터널, 실제 클러스터의 인그레스 호스트.
- 병합 뒤(팀장): `vite.config.ts`의 타입 오류는 `dev` `32d1a52`에서 고쳤고, 그것을 병합한 이 브랜치(`1960e96`)에서 `npm run typecheck`·`npm run build`·`npm run format:check`가 통과했다.
- 결론: §9의 단위·UI 자동 검사는 통과했다. 실제 앱과 실제 서버 확인이 남아 IX.6은 검증 대기다.
- Windows 네이티브(2026-12-03, `verify/windows-native`, [기록](windows-2026-12-02.md)): `npm run test:port-tools`의 `tool-handoff-stages`가 실제 앱과 Docker OpenSSH로 통과했다. 닫힌 행의 `경로 추적으로 보기`는 시작 전 상태로 열리고, 열림 행의 `이 포트를 내 PC로 열기`는 `터널 열기` 전에는 터널이 없고 누르면 연결된 SSH 탭으로 임시 로컬 터널을 만들어 내 PC 포트로 에코가 오며 `중지`로 닫힌다. 연결 트리의 `포트 개통 확인…`은 대상만 채운다. 같은 실행에서 `local port list` 단계가 20초 대기를 넘어 한 번 실패했고(다른 작업 트리의 빌드와 겹친 부하), 그 단계부터 다시 돌린 `--list-only` 7개와 `test:service-tools` 18개가 통과했다. 실제 클러스터의 인그레스 호스트는 쿠버네티스 검증 몫으로 남는다.

## IX.5 검증

대상: `feat/ix5-ask-agent`(`origin/dev` `c68a0d0`에서 갈라짐, 끝낼 때 `origin/dev` `d0a35d4`를 병합. 겹치는 파일 없이 fast-forward), 커밋 전 작업 트리, macOS(Apple Silicon), 2026-12-01. Rust는 고치지 않았다. Playwright는 `DACHSTERM_UI_PORT=1434`로 이 트리의 Vite를 띄워 실행했다.

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과(병합 뒤).
- `npm test`(vitest): 병합 전 154 파일 1637 테스트(이 변경 전 150 파일 1619), 병합 뒤 157 파일 1665 테스트 통과. 새 테스트 18건.
  - `src/lib/agentDraft.test.ts` 5건: ESC 시퀀스(CSI·OSC)·제어 문자·방향 문자(RLO, LRI/PDI, RLM, ZWSP) 제거와 줄바꿈 정리, 안에 백틱 세 개·네 개짜리 줄이 있어도 더 긴 울타리로 감싸 안에서 블록이 닫히지 않음, 끝을 남기는 자르기(줄 시작·한글 글자 경계), 경고 줄 위치, 16KiB 상한(가장 긴 출력의 앞만 잘리고 `(앞부분 생략…)`이 붙으며 짧은 블록은 그대로, 긴 출력 셋도 4KiB 안으로).
  - `src/features/chat/chatDraft.test.ts` 3건: 쓰던 글 뒤에 빈 줄 하나로 붙음, 입력창이 그려지기 전의 글은 기다렸다가 한 번만 전달되고 다시 그려진 입력창에 되풀이되지 않음, 먼저 놓은 입력창이 새 입력창을 떼지 않음.
  - `src/features/terminal/agentDraft.test.ts` 3건: SSH 탭은 그 세션·서버 폴더(서버 형식이 아니면 폴더 없음), 로컬 셸은 이 PC, 파드·Telnet·시리얼·FTP·WSL은 없음. 실패한 명령·선택 영역 초안의 내용과 블록.
  - `src/features/kube/agentDraft.test.ts` 4건: 문제 초안의 대상·종류·컨테이너 상태·이벤트(최신 순으로 고른 뒤 경고 먼저), 이벤트를 못 읽은 이유, 파드가 아닌 문제에는 컨테이너·이벤트 없음, 원인 초안의 로그 끝 50줄과 상한, 로그 줄 초안의 앞부분 생략.
  - `src/app/useHandoffRouter.test.ts` 1건: `askAgent`가 SSH·이 PC 위치로 받는 쪽에 가고, 삭제된 세션은 `UserError`. `can('askAgent')`도 본다.
  - `src/app/tabMenu.test.ts` 1건: `선택 영역을 채팅에 넣기`가 받을 수 있는 탭에만, 선택이 없으면 비활성, `터미널 검색` 바로 뒤.
  - `src/features/terminal/commandMarks.test.ts` 1건: `failedAt`이 명령 줄과 다음 프롬프트 직전까지의 출력을 읽고, 줄바꿈된 긴 명령을 이어 붙이며, 성공한 줄·대체 화면에서는 없음.
- Playwright(`DACHSTERM_UI_PORT=1434 npx playwright test <아래 spec> --workers=2`): 병합 전 199 통과(2.4분), 병합 뒤 199 통과(1.8분). 대상은 새 `ask-agent.spec.ts`와 고친 화면의 기존 spec(`chat`, `chat.webkit`, `chat-launcher`, `kube-problems`, `kube-log-search`, `kube-tree`, `kube-workspace`, `connection-enter`(+webkit), `highlight`, `terminal-visibility`, `terminal-hangul`, `terminal-font`, `terminal-contrast`, `inband`, `shortcuts`, `workspace`, `themes`, `dialog-layout`, `ui-consistency`).
  - `tests/ui/ask-agent.spec.ts` 10건: 열린 채팅이 없으면 `채팅으로 열기`(이 PC 설명, 받은 폴더)가 열리고 새 채팅 입력창에 초안이 들어가 포커스를 받으며 `chat_send` 0회. SSH 위치는 서버 설명이고 서버 형식이 아닌 폴더는 비움, 삭제된 세션은 오류 문구. 열린 채팅이 있으면 `에이전트에게 묻기` 창에 같은 위치의 끝나지 않은 채팅만 나오고(끝난 채팅·다른 서버 채팅 제외) 고르면 쓰던 글 뒤에 붙으며 `chat_send` 0회, `새 채팅…`은 `채팅으로 열기`를 거쳐 새 채팅에 넣음. 터미널 실패 막대는 받는 쪽이 있을 때만 버튼이고 메뉴가 명령 줄·출력(색 코드 제거)을 담은 `askAgent`를 보냄. 쿠버네티스 문제 목록 행·트리의 문제 파드(정상 파드에는 없음)·파드 로그 줄·원인 보기·로그 검색 결과에서 보내는 초안. 받는 쪽이 없거나 이 PC의 kubeconfig 클러스터면 항목 없음.
- 줄 수: `App.tsx` 711·`KubeTree.tsx` 440·`terminal/session.ts` 400(고치지 않음), `KubeWorkspace.tsx` 397 → 398, `ChatComposer.tsx` 321 → 339, `useChatTabs.tsx` 291 → 313, `KubeTreeScreen.tsx` 277 → 299, `commandMarks.ts` 276 → 309.
- 실행하지 않은 검증:
  - 실제 앱(Mac `tauri dev`·패키지 앱, Windows)에서의 메뉴 조작, 로그인된 CLI 에이전트가 있는 서버에서 초안이 입력창에 들어가고 보낸 뒤 답이 오는지(§9 실환경). 사람이 확인한다.
  - WKWebView에서 로그 줄 우클릭(macOS의 낱말 선택 뒤 그 줄 하나가 잡히는지)과 실패 막대 클릭. Playwright webkit 프로젝트에는 이 경로의 spec이 없다.
- 결론: §9의 단위·UI 자동 검사는 통과했다. 실제 앱과 실제 서버 확인이 남아 IX.5는 검증 대기다.

## IX.8 검증

대상: `feat/ix8-server-scope`(`origin/dev` `ed10903`에서 갈라짐, 끝낼 때 다시 받은 `origin/dev`도 `ed10903`이라 병합할 것이 없었다), 커밋 전 작업 트리, macOS(Apple Silicon), 2026-12-01. Rust·IPC·넘겨주기 종류는 바꾸지 않았다. Playwright는 `DACHSTERM_UI_PORT=1438`로 이 트리의 Vite를 띄워 실행했다.

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과.
- `npm test`(vitest): 161 파일, 1699 테스트 통과. 새 테스트 20건(새 파일 3개).
  - `src/app/serverScope.test.ts` 9건: SSH 터미널·파일·찾기·검토 탭은 사이드바가 따르는 터미널의 세션, 로컬 셸·파드·FTP·Telnet·시리얼·삭제된 세션·탭 없음은 범위 없음. 채팅 탭은 연결된 같은 서버 탭, 같은 서버의 끊긴 탭, 없으면 없음이고, 세션을 고치기 전 서버에 붙은 탭은 뒤로 미룸. 도구 출발지 기본값은 연결돼 있고 지금 서버에 붙은 탭일 때만. 개수는 배치 순서의 탭·채팅, 실행·시작 중인 저장·임시 터널만(`kube-pf`·멈춤·오류·다른 연결 제외). `nextTab`이 포커스된 탭 다음으로 돌고 없으면 첫 탭.
  - `src/app/serverItems.test.ts` 6건: 일곱 항목의 ID·제목·순서·묶음 제목, 단축키 없음. 실행은 화면 열기와 넘겨주기만(`portOpen`은 서버 호스트, `fileSearch`는 파일 보기 폴더·`name`, 채팅은 셸 폴더와 함께). 채팅 탭에서는 `파일 보기` 전에 터미널 탭을 앞으로. 터미널 없음·연결 끊김·셸 폴더 모름·파일 보기 폴더 없음·이미 보는 쿠버네티스 화면(작업 공간 고정 세션 포함)의 막힘 문구.
  - `src/app/chatTarget.test.ts` 3건: 따라갈 터미널의 서버·셸 폴더와 연결 공유, 받은 폴더와 서버 형식이 아닌 폴더, 로컬 셸은 이 PC, 파드와 없음은 이유.
  - `src/app/paletteSearch.test.ts` 2건: 빈 검색에서 서버 묶음이 `최근`보다 위이고 서버 항목은 `최근`으로 가지 않음, 같은 점수에서 서버 항목이 앞(최근이 있으면 그것이 먼저), 서버 이름 낱말로 찾기.
- Playwright 전체(`DACHSTERM_UI_PORT=1438 npx playwright test --workers=2`, chromium·webkit): 748 통과(4.5분). 기존 `palette`(+webkit)·`tools`(`로컬`이 기본이고 백엔드에 묻지 않음)·`chat-launcher`·`connection-enter`(+webkit)·`session-manager`·`tunnels`·`review`·`themes`·`ui-consistency`가 그대로 통과. 새 테스트 11건.
  - `tests/ui/server-scope.spec.ts` 10건(fixture `tests/ui/fixtures/server-scope.tsx`가 실제 `CommandPalette`·`paletteItems`·`ConnectionTree`·`useSessionBadges`를 가짜 세션으로 띄움): SSH 터미널·파일·채팅 탭에서 첫 묶음이 `이 서버 · prod-web`과 일곱 항목, 로컬 셸·파드·FTP 탭에서는 묶음 없음. 끊긴 탭의 `서버 포트 열기…`는 이유와 함께 비활성이고 `Enter`해도 아무것도 부르지 않음. `prod 포트 개통`으로 찾아 `Enter`하면 `portOpenCheck { host, profileId: null }` 하나만 보내고, `서버 포트 열기…`·`파일 이름으로 찾기…`·`채팅으로 열기…`는 창 열기·넘겨주기만. 고른 뒤에도 서버 항목은 제 묶음에 있고 `최근`이 생기지 않음. 트리: 열린 것이 없는 행은 클래스가 `profile-card` 그대로이고 표시가 없음, `prod-web`에 탭 2·채팅 1·터널 1, 다른 서버의 포트 포워딩은 세지 않음, FTP 세션은 탭 1. 탭 표시는 누를 때마다 t1 → t2 → t1, 채팅 표시는 채팅 탭, 터널 표시는 터널의 터미널 탭으로 간 뒤 터널 창. 행에서 `Tab`으로 표시에 닿고 `Enter`로 다음 탭. 200px 사이드바에서 표시가 행 안에 잘리지 않음.
  - `tests/ui/server-scope.webkit.spec.ts` 1건: WebKit에서 200px 사이드바의 세 표시가 행 버튼 오른쪽 한 줄에 있고, 열린 것이 없는 행은 `display: block` 그대로.
- 줄 수: `App.tsx` 709 → 706, `ConnectionTree.tsx` 381 → 385, `actionCatalog.ts` 397(고치지 않음), `useChatTabs.tsx` 313 → 300, `useAppActions.tsx` 159 → 178. 새 파일은 모두 110줄 이하.
- Windows 네이티브 검사의 선택자: `scripts/` 안의 `.profile-card`·`.profile-target`(`test-native.mjs`, `verify-terminal-basics.mjs`, `verify-agent-terminal.mjs`, `native-workspace.mjs`, `lib/kube-native.mjs`, `lib/tool-handoff-stages.mjs` 등)은 행 `<article>`과 그 안의 행 버튼을 이름으로 찾는다. 표시는 `<article>` 안, 행 버튼 밖의 형제라 `.profile-target`의 글자와 `.profile-card`의 수가 바뀌지 않는다. 스크립트는 고치지 않았다.
- 실행하지 않은 검증:
  - 실제 앱(Mac `tauri dev`·패키지 앱, Windows): SSH 탭·그 파일 탭·채팅 탭의 팔레트 묶음과 각 항목이 여는 화면, 트리 표시가 탭·채팅·터널을 열고 닫을 때 바뀌는지(터널은 2초 안), 터널 표시가 그 서버의 터널 창을 여는지, SSH 탭에서 연 네트워크 도구가 로그인 없이 그 서버를 출발지로 고르고 점검은 시작하지 않는지, 파일·검토 탭에서 `Ctrl/Cmd+Shift+A`의 `새 채팅` 위치, 검토 탭에서 사이드바 Git이 그 터미널을 가리키는지. 사람이 확인한다(IX.10의 M 항목).
  - Windows WebView2에서의 표시 배치와 네이티브 검사 전체 실행.
- 결론: §9의 단위·UI 자동 검사는 통과했다. 실제 앱 확인이 남아 IX.8은 검증 대기다.

## IX.9 검증

대상: 브랜치 `feat/ix9-workspaces`(작업 폴더 `../dachsterm-ix9`), Windows 11 x64, 2026-12-02. `dev`에는 병합하지 않았다. 끝낼 때 `dev`(`0966300`, I18N.3 편집기·쿠버네티스·네이티브 오류까지)를 다시 병합했다. 설계는 [설계안](../design/integration.md) §6.2와 그 "구현(IX.9)" 문단, 사용자 결정은 §8의 9~12다. 구현은 세 덩어리다: (1) 저장소·IPC, 터미널 탭과 배치, 탭별 폴더, 창 셋, 팔레트·탭 메뉴, 인증 창·금고 대기열 (2) 채팅과 터널 (3) 이름 붙인 폴더. Playwright는 `DACHSTERM_UI_PORT=1431`, chromium으로 실행했다.

- 정적 검사: `npm run typecheck`, `npm run lint`, `npm run format:check`는 마지막 병합(`30f4a87`) 뒤에 통과했다. `cargo fmt --all --check`는 `a2657cc`에서 통과했다.
- Rust:
  - `cargo test -p dachsterm --lib --locked named_workspaces`는 7개 통과다. 덩어리 1, `a2657cc`, `30f4a87`(네이티브 번역 목록이 바뀐 병합)에서 실행했다.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`는 덩어리 1의 Rust 오류를 `native.namedWorkspaces.*` 키로 옮긴 뒤 한 번 통과했다. 그 뒤 IX.9의 Rust는 바뀌지 않았다. 두 병합이 가져온 `dev`의 Rust로는 브랜치에서 다시 돌리지 않았고, `dev`에 병합한 뒤 그 트리에서 clippy와 `cargo test named_workspaces` 7개가 통과했다.
- vitest(바꾼 파일만):
  - 덩어리 1: 7파일 44개. `workspaceRestore.test.ts`의 기대값 하나가 틀려서(보이던 탭을 건너뛰면 남은 첫 탭이 보임) 고친 뒤 9개 통과했다.
    - 새 시험 `workspaceRestore.test.ts` 9개: 지워진 세션 건너뛰기와 이름, 빈 칸 없애기, `restoreShape`, `openIn`, `seat`의 도착 순서.
    - 새 시험 `workspaceItems.test.ts` 2개.
    - 새 시험 `useAuthQueue.test.tsx`(jsdom): 겹친 인증 요청이 순서대로 처리되고 취소하면 다음으로 넘어감. 금고가 풀리면 대기한 열기를 모두 실행하고, 취소·끄기에서는 버림.
  - 덩어리 2: `workspaceWaits.test.ts` 5개 통과. 같은 세션의 SSH 탭이 계획에 있는 채팅만 기다림, 먼저 연결된 탭으로 터널·채팅을 염, 오류·닫힘이면 채팅은 자기 연결로 열고 터널은 계속 기다림, `stop`.
  - 덩어리 3: 6파일 41개 통과(`workspaceFolderItems`, `folderActions`, `recentFolders`, `workspaceWaits`, i18n, `paletteSearch`).
  - 첫 병합(`a2657cc`) 뒤: 10파일 59개 통과. 팔레트 묶음이 ID로 바뀌어 `workspace`·`workspaceFolder`로 옮긴 부분을 포함한다.
  - 둘째 병합 뒤: `src/lib/i18n` 2파일 4개, `hangulLiterals.test.mjs` 2개 통과. IX.9 코드에 한국어 문자열이 남지 않았다.
- Playwright:
  - 덩어리 1: `named-workspace.spec.ts` 12개 통과. 인증 창을 쓰는 `session-form`·`connection-enter`·`agent-sign`과 `workspace` spec은 합쳐 30개 통과.
  - 덩어리 3: `named-workspace`(폴더 창 포함), `address-bar`(이름 붙인 폴더가 최근 폴더보다 앞), `folder-actions`, `palette`, `file-search`가 56개 통과.
  - 첫 병합 뒤: `named-workspace`, `palette`, `folder-actions`, `address-bar`가 43개 통과.
  - fixture `tests/ui/fixtures/named-workspace.html|tsx`는 저장·열기·목록·폴더 창을 실제 컴포넌트로 띄운다.
- 실제 앱(Windows, 이 PC 셸만):
  - `npm run tauri -- build --debug --no-bundle`가 `a2657cc`에서 성공했다. 프런트엔드 빌드를 포함한다.
  - `npm run test:named-workspace`(`scripts/test-named-workspace-native.mjs`)를 한 번 실행했다. 세 단계가 `PASS`였다.
    - (1) Windows PowerShell 탭 둘을 좌우로 열고 오른쪽을 폴더로 옮긴 뒤 탭 메뉴로 저장했다. `named_workspace_get`이 `split`/`row`, 오른쪽 탭의 `folder`, `focused: 1`을 돌려줬고 셸 출력은 저장되지 않았다.
    - (2) 앱을 다시 켜면 아무 탭도 열리지 않았다. 팔레트로 열자 확인 창에 `열 탭 2개`가 나오고 두 탭이 좌우로 열렸으며, 오른쪽 탭은 그 폴더에서 시작했다.
    - (3) 폴더를 지우고 다시 열면 그 탭이 홈에서 시작하고 "저장한 폴더를 열 수 없어 홈 폴더에서 열었습니다."를 표시했다.
  - 세 단계가 끝난 뒤 임시 폴더 정리 `rmSync`가 `ENOTEMPTY`로 실패해 종료 코드는 1이었다. WebView2가 앱이 끝난 뒤에도 잠시 프로필 폴더를 쥐고 있어서다. 다른 네이티브 검사처럼 `maxRetries: 10, retryDelay: 200`을 넣었다. 고친 스크립트(`56d97cf`)를 같은 디버그 앱(`a2657cc` 빌드)으로 한 번 더 돌려 세 단계 PASS와 종료 코드 0을 확인했다(2026-12-02).
  - 이 스크립트는 `verify-windows.ps1 -Native`의 `test-workspace-native` 다음에 연결했다.
- 줄 수: `App.tsx` 711(dev) → 704. 나머지는 설계안 "구현(IX.9)" 문단에 있다.
- 실행하지 않은 검증:
  - 실제 OpenSSH(Docker 엔진이 꺼져 있음). 확인할 것:
    - SSH 탭 복원과 `cd` 입력, 인증 창이 여러 개 겹칠 때의 순서와 취소.
    - 금고가 잠긴 상태에서 연 뒤 풀기.
    - 연결 뒤 체크한 터널 켜기와 실패 시 활동 목록.
    - 같은 연결을 쓰는 채팅 열기, tmux 세션, 이름 붙인 폴더를 SSH 탭에서 팔레트로 열기.
  - `named-workspace.webkit.spec.ts`: macOS에서만 실행한다.
  - Mac 실기기: WKWebView 창 셋, 이 PC 셸 복원, `Cmd` 단축키.
  - 고친 네이티브 스크립트의 재실행.
- 결론: 단위·UI 자동 검사와 이 PC 셸의 실제 앱 저장·복원은 통과했다. 실제 SSH·터널·채팅 복원과 Mac 확인이 남아 IX.9는 검증 대기다.
- 실제 SSH(Windows, 2026-12-03, `verify/windows-native` `2e4d4ae`, [기록](windows-2026-12-02.md)): 새 검사 `npm run test:named-workspace:ssh`(`scripts/verify-named-workspace-ssh.mjs`, `verify-windows.ps1 -Native`에 연결)가 Docker OpenSSH로 7단계 통과했다.
  - SSH 탭 복원: 공백이 든 서버 폴더와 실행 중 터널을 저장하고 다시 열면 그 폴더에서 연결되고, 체크한 터널이 새 연결로 켜진다.
  - 이름 붙인 폴더(`/etc`)를 SSH 탭에서 팔레트로 열면 파일 보기가 그 폴더로 간다.
  - 터널 포트를 다른 프로세스가 쥐고 있으면 활동 목록에 터널을 켜지 못했다는 항목이 남고 탭은 연결된다.
  - 암호를 저장하지 않은 두 세션: A의 인증 창만 뜨고 B는 기다리며, A를 취소하면 B의 창이 뜨고 연결된다.
  - tmux 탭은 폴더를 저장하지 않고 같은 tmux 세션에 다시 붙는다(앞에서 남긴 표식이 화면에 있음).
  - 금고를 잠근 뒤 두 탭 작업 공간을 열면 금고 창 하나만 뜨고 탭은 열리지 않으며, 풀면 두 탭이 모두 연결된다.
  - 채팅 복원은 이 검증에서 뺐다(사람 확인으로 남음). Mac 확인도 남는다.

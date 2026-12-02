//! What a finished kubectl run means. Nothing else in the app reads kubectl's words (rules §6).
use crate::ui_text::MessageKey as Msg;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum KubeState {
    Ready,
    KubectlMissing,
    ConfigMissing,
    ConfigUnreadable,
    AuthFailed,
    /// The kubeconfig's `exec` credential plugin would not run, usually because it is not on PATH.
    AuthPluginFailed {
        message: String,
    },
    Forbidden,
    ContextMissing,
    Unreachable,
    /// The server would not open another channel on this connection (`MaxSessions`).
    ChannelLimit,
    /// The pod is gone: deleted, or replaced under a new name.
    NotFound,
    /// `top` has no metrics-server to read from. Requests and limits are shown instead.
    MetricsMissing,
    /// A query hit the app's time or output limit. Set by the runner, not read from kubectl's words.
    TimedOut,
    TooLarge,
    Unknown {
        message: String,
    },
}

const MAX_MESSAGE: usize = 300;
const CREDENTIALS_FAILED: &str = "getting credentials: ";

/// `E1108 12:02:11.123456 ...`: klog repeats these before the one line that means anything.
fn is_klog(line: &str) -> bool {
    let bytes = line.as_bytes();
    bytes.len() > 5
        && matches!(bytes[0], b'E' | b'W' | b'I' | b'F')
        && bytes[1..5].iter().all(u8::is_ascii_digit)
        && bytes[5] == b' '
}

fn last_line(text: &str) -> &str {
    text.lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty() && !is_klog(line))
        .unwrap_or_default()
}

/// Why a write failed, in the server's own words. RBAC decides what is allowed (design KV.6), so a
/// refusal is shown as it came rather than turned into one of the states below.
pub fn server_refusal(exit: Option<u32>, stderr: &[u8]) -> String {
    if matches!(exit, Some(126 | 127)) {
        return Msg::NATIVE_STATE_UNABLE_TO_EXECUTE_KUBECTL.into();
    }
    unknown_text(last_line(&String::from_utf8_lossy(stderr)), exit)
}

/// kubectl exits 1 for nearly everything, so the last line that is not klog's decides.
pub fn classify(exit: Option<u32>, stderr: &[u8]) -> KubeState {
    if exit == Some(0) {
        return KubeState::Ready;
    }
    if matches!(exit, Some(126 | 127)) {
        return KubeState::KubectlMissing;
    }
    let text = String::from_utf8_lossy(stderr);
    // client-go adds an install hint after this line, so it is not the last one, and klog has
    // said the same thing earlier with a URL in front. Measured with kubectl 1.36 (KV.11).
    if let Some(at) = text.rfind(CREDENTIALS_FAILED) {
        let reason = text[at..].lines().next().unwrap_or_default();
        return KubeState::AuthPluginFailed {
            message: reason.chars().take(MAX_MESSAGE).collect(),
        };
    }
    let line = last_line(&text);
    let has = |needle: &str| line.contains(needle);
    if has("You must be logged in to the server") {
        KubeState::AuthFailed
    } else if has("(NotFound)") {
        KubeState::NotFound
    } else if has("Error from server (Forbidden)") {
        KubeState::Forbidden
    } else if has("context was not found") {
        KubeState::ContextMissing
    } else if has("Metrics API not available")
        || has("metrics not available yet")
        || has("Metrics not available")
    {
        KubeState::MetricsMissing
    } else if has("was refused") || has("Unable to connect to the server") {
        KubeState::Unreachable
    } else if has("error loading config file") && has("permission denied") {
        KubeState::ConfigUnreadable
    } else if has("no such file or directory") && line.starts_with("error: stat") {
        KubeState::ConfigMissing
    } else {
        KubeState::Unknown {
            message: unknown_text(line, exit),
        }
    }
}

/// What the no-op `sh -c 'exit 0'` run in a container before opening a shell tab found.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ShellCheck {
    Ready,
    /// A distroless image: `sh` itself could not start.
    NoShell,
    /// The container is not running, such as a crash loop between attempts.
    NotRunning,
    Blocked {
        state: KubeState,
    },
}

/// Measured against containerd in KV.0 and KV.4. Once
/// kubectl has reached the container, 126 and 127 are the container's codes rather than the
/// missing-kubectl signal, and kubectl says so on its own line.
pub fn classify_shell(exit: Option<u32>, stderr: &[u8]) -> ShellCheck {
    if matches!(exit, Some(126 | 127))
        && String::from_utf8_lossy(stderr).contains("command terminated with exit code")
    {
        return ShellCheck::NoShell;
    }
    // Like `classify_forward`: the words around the permission differ by version. The kind
    // fixture's kubectl says `error: unable to upgrade connection: pods "x" is forbidden: ...`
    // without `Error from server (Forbidden)`, so the resource it names decides.
    if last_line(&String::from_utf8_lossy(stderr)).contains("cannot create resource \"pods/exec\"")
    {
        return ShellCheck::Blocked {
            state: KubeState::Forbidden,
        };
    }
    let state = classify(exit, stderr);
    let KubeState::Unknown { message } = &state else {
        return match state {
            KubeState::Ready => ShellCheck::Ready,
            state => ShellCheck::Blocked { state },
        };
    };
    if message.contains("exec: \"sh\"")
        || message.contains("executable file not found")
        || (message.contains("exec") && message.contains("no such file or directory"))
    {
        ShellCheck::NoShell
    } else if message.contains("container not found") || message.contains("not created or running")
    {
        ShellCheck::NotRunning
    } else {
        ShellCheck::Blocked { state }
    }
}

/// Why an address gave no metrics. It is an answer, not a failure: most ports have none.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoMetrics {
    NotFound,
    Refused,
    NotPrometheus,
}

#[derive(Debug, PartialEq)]
pub enum ProxyRead {
    Answered,
    Absent(NoMetrics),
    Blocked(KubeState),
}

/// `get --raw` through a pod's proxy. Both words were measured in KV.0: a 404 from the port, and a
/// port nothing listens on. A pod that is gone also says NotFound, and that one is a real failure.
pub fn classify_proxy(exit: Option<u32>, stderr: &[u8]) -> ProxyRead {
    match classify(exit, stderr) {
        KubeState::Ready => ProxyRead::Answered,
        KubeState::NotFound
            if String::from_utf8_lossy(stderr)
                .contains("could not find the requested resource") =>
        {
            ProxyRead::Absent(NoMetrics::NotFound)
        }
        KubeState::Unknown { message } if message.contains("connection refused") => {
            ProxyRead::Absent(NoMetrics::Refused)
        }
        state => ProxyRead::Blocked(state),
    }
}

/// Why `port-forward` would not open, among the cases measured in IX.0(2).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ForwardRefusal {
    /// RBAC has no `create` on `pods/portforward`.
    Forbidden,
    /// The service, pod or namespace is not there.
    NotFound,
    /// The service has no such port.
    NoSuchPort,
}

#[derive(Debug, PartialEq)]
pub enum ForwardStop {
    Refused(ForwardRefusal),
    Other(KubeState),
}

/// The words differ by version: 1.24 and 1.27 have no `unable to upgrade connection:` in the
/// permission error, so only the part every version prints is looked for.
pub fn classify_forward(exit: Option<u32>, stderr: &[u8]) -> ForwardStop {
    let text = String::from_utf8_lossy(stderr);
    let line = last_line(&text);
    if line.contains("cannot create resource \"pods/portforward\"") {
        ForwardStop::Refused(ForwardRefusal::Forbidden)
    } else if line.contains("(NotFound)") {
        ForwardStop::Refused(ForwardRefusal::NotFound)
    } else if line.contains("does not have a service port")
        || line.contains("does not have a named port")
    {
        ForwardStop::Refused(ForwardRefusal::NoSuchPort)
    } else {
        ForwardStop::Other(classify(exit, stderr))
    }
}

/// `--previous` with no earlier instance. Between restarts kubelet has already collected it, and
/// then the sentence comes on stdout with exit code 0.
pub fn no_previous_logs(exit: Option<u32>, stdout: &[u8], stderr: &[u8]) -> bool {
    let unavailable = stdout.starts_with(b"unable to retrieve container logs for");
    let missing = exit != Some(0)
        && String::from_utf8_lossy(stderr).contains("previous terminated container");
    unavailable || missing
}

fn unknown_text(line: &str, exit: Option<u32>) -> String {
    if line.is_empty() {
        return match exit {
            Some(code) => Msg::NATIVE_STATE_KUBECTL_EXITED_WITH_CODE.format(&[("code", &code)]),
            None => Msg::NATIVE_STATE_UNABLE_TO_DETERMINE_KUBECTL_EXIT.into(),
        };
    }
    line.chars()
        .filter(|c| !c.is_control())
        .take(MAX_MESSAGE)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_exec_plugin_that_will_not_run_is_named_for_what_it_is() {
        let stderr = concat!(
            "E1109 13:57:29.014232   65129 memcache.go:265] \"Unhandled Error\" err=<\n",
            "\tcouldn't get current server API group list: Get \"https://127.0.0.1:1/api\": ",
            "getting credentials: exec: executable aws not found\n >\n",
            "Unable to connect to the server: getting credentials: exec: executable aws not found\n",
            "\nIt looks like you are trying to use a client-go credential plugin that is not installed.\n",
            "\nTo learn more about this feature, consult the documentation available at:\n",
            "      https://kubernetes.io/docs/reference/access-authn-authz/authentication/\n",
        );
        assert_eq!(
            classify(Some(1), stderr.as_bytes()),
            KubeState::AuthPluginFailed {
                message: "getting credentials: exec: executable aws not found".into()
            }
        );
    }

    /// Every line here is what real kubectl printed in KV.0.
    #[test]
    fn reads_the_measured_kubectl_messages() {
        let cases = [
            (
                "error: You must be logged in to the server (the server has asked for the client to provide credentials)",
                KubeState::AuthFailed,
            ),
            (
                "Error from server (Forbidden): pods is forbidden: User \"probe\" cannot list resource \"pods\"",
                KubeState::Forbidden,
            ),
            (
                "Error in configuration: context was not found for specified context: nope",
                KubeState::ContextMissing,
            ),
            (
                "The connection to the server 127.0.0.1:1 was refused - did you specify the right host or port?",
                KubeState::Unreachable,
            ),
            (
                "Unable to connect to the server: context deadline exceeded (Client.Timeout exceeded while awaiting headers)",
                KubeState::Unreachable,
            ),
            (
                "error: error loading config file \"/etc/rancher/rke2/rke2.yaml\": open /etc/rancher/rke2/rke2.yaml: permission denied",
                KubeState::ConfigUnreadable,
            ),
            (
                "error: stat /home/probe/.kube/none: no such file or directory",
                KubeState::ConfigMissing,
            ),
            (
                "error: Metrics API not available",
                KubeState::MetricsMissing,
            ),
        ];
        for (line, expected) in cases {
            assert_eq!(classify(Some(1), line.as_bytes()), expected, "{line}");
        }
    }

    #[test]
    fn reads_the_measured_exec_and_log_messages() {
        let no_shell = "error: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec \"f7\": OCI runtime exec failed: exec failed: unable to start container process: exec: \"sh\": executable file not found in $PATH";
        assert_eq!(
            classify_shell(Some(1), no_shell.as_bytes()),
            ShellCheck::NoShell
        );
        assert_eq!(
            classify_shell(
                Some(1),
                b"error: unable to upgrade connection: container not found (\"c\")"
            ),
            ShellCheck::NotRunning
        );
        assert_eq!(classify_shell(Some(0), b""), ShellCheck::Ready);
        assert_eq!(
            classify_shell(
                Some(1),
                b"Error from server (NotFound): pods \"nopod\" not found"
            ),
            ShellCheck::Blocked {
                state: KubeState::NotFound
            }
        );
        assert_eq!(
            classify(
                Some(1),
                b"error: error from server (NotFound): pods \"nopod\" not found in namespace \"m1\""
            ),
            KubeState::NotFound
        );
        assert!(no_previous_logs(
            Some(1),
            b"",
            b"Error from server (BadRequest): previous terminated container \"main\" in pod \"web\" not found"
        ));
        assert!(no_previous_logs(
            Some(0),
            b"unable to retrieve container logs for containerd://7b8c",
            b""
        ));
        assert!(!no_previous_logs(Some(0), b"crashing-now\n", b""));
        assert!(!no_previous_logs(Some(1), b"", b"error: something else"));
    }

    #[test]
    fn a_container_without_sh_is_told_apart_from_a_missing_kubectl() {
        assert_eq!(
            classify_shell(Some(127), b"command terminated with exit code 127"),
            ShellCheck::NoShell
        );
        assert_eq!(
            classify_shell(Some(127), b"sh: 1: /opt/kubectl: not found"),
            ShellCheck::Blocked {
                state: KubeState::KubectlMissing
            }
        );
        let stat = "error: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec \"f7\": OCI runtime exec failed: exec failed: unable to start container process: exec: \"/bin/cat\": stat /bin/cat: no such file or directory";
        assert_eq!(
            classify_shell(Some(1), stat.as_bytes()),
            ShellCheck::NoShell
        );
        let forbidden = "Error from server (Forbidden): pods \"a\" is forbidden: User \"p\" cannot create resource \"pods/exec\" in API group \"\" in the namespace \"n\"";
        // What the kind fixture's kubectl printed for an account without `pods/exec` (KV.9 check
        // on Windows, 2026-12-02).
        let upgrade = "error: unable to upgrade connection: pods \"stuck-1\" is forbidden: User \"system:serviceaccount:kv9-workers:limited\" cannot create resource \"pods/exec\" in API group \"\" in the namespace \"kv9-workers\"";
        for line in [forbidden, upgrade] {
            assert_eq!(
                classify_shell(Some(1), line.as_bytes()),
                ShellCheck::Blocked {
                    state: KubeState::Forbidden
                },
                "{line}"
            );
        }
    }

    /// The lines are what real kubectl printed in KV.0.
    #[test]
    fn a_port_without_metrics_is_an_answer_and_a_gone_pod_is_not() {
        assert_eq!(classify_proxy(Some(0), b""), ProxyRead::Answered);
        assert_eq!(
            classify_proxy(
                Some(1),
                b"Error from server (NotFound): the server could not find the requested resource"
            ),
            ProxyRead::Absent(NoMetrics::NotFound)
        );
        assert_eq!(
            classify_proxy(
                Some(1),
                b"Error from server (ServiceUnavailable): error trying to reach service: dial tcp 10.244.0.5:9: connect: connection refused"
            ),
            ProxyRead::Absent(NoMetrics::Refused)
        );
        assert_eq!(
            classify_proxy(
                Some(1),
                b"Error from server (NotFound): pods \"api-1\" not found"
            ),
            ProxyRead::Blocked(KubeState::NotFound)
        );
        assert_eq!(
            classify_proxy(
                Some(1),
                b"Error from server (Forbidden): pods \"api-1\" is forbidden: cannot get resource \"pods/proxy\""
            ),
            ProxyRead::Blocked(KubeState::Forbidden)
        );
    }

    #[test]
    fn klog_lines_before_the_message_do_not_count() {
        let stderr = "E1108 12:02:11.000000   100 memcache.go:265] \"Unhandled Error\" err=\"Forbidden\"\n\
                      W1108 12:02:12.000000   100 loader.go:1] was refused\n\
                      error: You must be logged in to the server (Unauthorized)\n\n";
        assert_eq!(classify(Some(1), stderr.as_bytes()), KubeState::AuthFailed);
    }

    #[test]
    fn exit_codes_and_empty_output() {
        assert_eq!(
            classify(Some(0), b"E1108 12:02:11.0 warning"),
            KubeState::Ready
        );
        assert_eq!(
            classify(Some(127), b"sh: 1: kubectl: not found"),
            KubeState::KubectlMissing
        );
        assert_eq!(classify(Some(126), b""), KubeState::KubectlMissing);
        assert_eq!(
            classify(Some(1), b""),
            KubeState::Unknown {
                message: "kubectl이 종료 코드 1로 끝났습니다.".into()
            }
        );
        assert_eq!(
            classify(None, b""),
            KubeState::Unknown {
                message: "kubectl 종료 상태를 알 수 없습니다.".into()
            }
        );
    }

    #[test]
    fn an_unknown_line_is_shown_short_and_without_control_characters() {
        let line = format!("error: odd\u{1b}[31m {}", "x".repeat(1000));
        let KubeState::Unknown { message } = classify(Some(1), line.as_bytes()) else {
            panic!("expected Unknown");
        };
        assert_eq!(message.chars().count(), MAX_MESSAGE);
        assert!(!message.contains('\u{1b}'));
    }

    #[test]
    fn a_word_in_a_klog_line_is_not_mistaken_for_the_message() {
        assert!(is_klog("E1108 12:02:11.000000 x"));
        assert!(!is_klog("Error from server"));
        assert!(!is_klog("E110 x"));
    }
    /// Every line here is what kubectl 1.36, 1.27 or 1.24 printed in IX.0(2).
    #[test]
    fn reads_the_measured_port_forward_refusals() {
        let refused = |line: &str| classify_forward(Some(1), line.as_bytes());
        for line in [
            "error: error upgrading connection: unable to upgrade connection: pods \"web-1\" is forbidden: User \"system:serviceaccount:pf:viewer\" cannot create resource \"pods/portforward\" in API group \"\" in the namespace \"pf\"",
            "error: error upgrading connection: pods \"web-1\" is forbidden: User \"v\" cannot create resource \"pods/portforward\" in API group \"\" in the namespace \"pf\"",
        ] {
            assert_eq!(
                refused(line),
                ForwardStop::Refused(ForwardRefusal::Forbidden)
            );
        }
        assert_eq!(
            refused("Error from server (NotFound): services \"nope\" not found"),
            ForwardStop::Refused(ForwardRefusal::NotFound)
        );
        for line in [
            "error: Service web does not have a service port 8081",
            "error: Service 'web' does not have a named port 'nope'",
        ] {
            assert_eq!(
                refused(line),
                ForwardStop::Refused(ForwardRefusal::NoSuchPort)
            );
        }
        assert_eq!(
            refused("error: lost connection to pod"),
            ForwardStop::Other(KubeState::Unknown {
                message: "error: lost connection to pod".into()
            })
        );
        assert_eq!(
            classify_forward(Some(127), b""),
            ForwardStop::Other(KubeState::KubectlMissing)
        );
    }
}

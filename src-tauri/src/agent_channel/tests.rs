use super::{
    Core, Environment, Notice,
    http::{self, Failure, Request},
    hub::{self, LOOP_LIMIT, LinkKey, MAX_MESSAGE, Member, PER_MINUTE, Program, Seen, Spec},
    mcp,
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Default)]
struct Fake {
    dead: Mutex<HashSet<String>>,
    notices: Mutex<Vec<String>>,
    seen: Mutex<HashMap<String, Vec<Seen>>>,
    gone: Mutex<Vec<String>>,
}
struct Shared(Arc<Fake>);
impl Environment for Shared {
    fn alive(&self, link: &LinkKey) -> bool {
        match link {
            LinkKey::Waiting => true,
            LinkKey::Local(id) | LinkKey::Ssh(id) => !self.0.dead.lock().unwrap().contains(id),
        }
    }
    fn notify(&self, notice: Notice) {
        let text = serde_json::to_string(&notice).unwrap();
        self.0.notices.lock().unwrap().push(text);
    }
    fn seen(&self, machine: &str) -> Vec<Seen> {
        self.0
            .seen
            .lock()
            .unwrap()
            .get(machine)
            .cloned()
            .unwrap_or_default()
    }
    fn gone(&self, member: Member) {
        self.0.gone.lock().unwrap().push(member.id);
    }
}

fn channel() -> (Arc<Core>, Arc<Fake>) {
    let fake = Arc::new(Fake::default());
    (Core::new(Box::new(Shared(fake.clone()))), fake)
}

fn spec(name: &str, program: Program) -> Spec {
    Spec {
        tab: uuid::Uuid::new_v4().to_string(),
        name: name.into(),
        program,
        machine: "local".into(),
        machine_label: "this PC".into(),
        folder: String::new(),
    }
}

/// A member whose tab's shell started: its token now opens the channel.
fn member(core: &Core, name: &str, terminal: &str) -> (String, String) {
    let (id, _) = core.join(spec(name, Program::Claude)).unwrap();
    let token = core.lock().take_token(&id, terminal).unwrap();
    (id, token.as_str().to_owned())
}

const PORT: u16 = 4242;

fn request(token: Option<&str>, body: Value, session: Option<&str>) -> Request {
    let mut headers = vec![
        ("Host".to_string(), format!("127.0.0.1:{PORT}")),
        ("Content-Type".to_string(), "application/json".to_string()),
    ];
    if let Some(token) = token {
        headers.push(("Authorization".into(), format!("Bearer {token}")));
    }
    if let Some(session) = session {
        headers.push(("Mcp-Session-Id".into(), session.into()));
    }
    Request {
        method: "POST".into(),
        path: "/mcp".into(),
        headers,
        body: serde_json::to_vec(&body).unwrap(),
        close: false,
    }
}

fn rpc(method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })
}

/// Initializes as the member and returns its MCP session.
fn initialize(core: &Core, token: &str) -> String {
    let reply = mcp::handle(
        core,
        &request(
            Some(token),
            rpc("initialize", json!({"protocolVersion": "2025-06-18"})),
            None,
        ),
        PORT,
    );
    assert_eq!(reply.status, 200);
    reply
        .headers
        .iter()
        .find(|(name, _)| *name == "Mcp-Session-Id")
        .map(|(_, value)| value.clone())
        .unwrap()
}

fn call(core: &Core, token: &str, session: &str, tool: &str, arguments: Value) -> (String, bool) {
    let body = rpc(
        "tools/call",
        json!({ "name": tool, "arguments": arguments }),
    );
    let reply = mcp::handle(core, &request(Some(token), body, Some(session)), PORT);
    assert_eq!(reply.status, 200);
    let value: Value = serde_json::from_slice(&reply.body).unwrap();
    let result = &value["result"];
    (
        result["content"][0]["text"].as_str().unwrap().to_owned(),
        result["isError"].as_bool().unwrap(),
    )
}

#[test]
fn requests_without_the_right_token_learn_nothing() {
    let (core, _) = channel();
    let (_, token) = member(&core, "a", "t1");
    let (waiting, waiting_token) = core.join(spec("w", Program::Codex)).unwrap();
    for presented in [None, Some("wrong"), Some(""), Some(waiting_token.as_str())] {
        let reply = mcp::handle(
            &core,
            &request(presented, rpc("tools/list", json!({})), None),
            PORT,
        );
        assert_eq!(reply.status, 401);
        assert!(reply.body.is_empty() && reply.headers.is_empty() && reply.close);
    }
    // A waiting member's token works only once its tab's shell has it.
    core.lock().take_token(&waiting, "t2").unwrap();
    let reply = mcp::handle(
        &core,
        &request(
            Some(waiting_token.as_str()),
            rpc("initialize", json!({})),
            None,
        ),
        PORT,
    );
    assert_eq!(reply.status, 200);
    let mut basic = request(Some(&token), rpc("initialize", json!({})), None);
    basic.headers.retain(|(k, _)| k != "Authorization");
    basic
        .headers
        .push(("Authorization".into(), format!("Basic {token}")));
    assert_eq!(mcp::handle(&core, &basic, PORT).status, 401);
}

#[test]
fn origin_and_foreign_hosts_are_refused_before_the_token() {
    let (core, _) = channel();
    let (_, token) = member(&core, "a", "t1");
    let mut browser = request(Some(&token), rpc("initialize", json!({})), None);
    browser
        .headers
        .push(("Origin".into(), "http://localhost:4242".into()));
    assert_eq!(mcp::handle(&core, &browser, PORT).status, 403);
    for host in [
        "evil.example:4242",
        "127.0.0.1:1",
        "127.0.0.1",
        "localhost:4243",
    ] {
        let mut rebound = request(Some(&token), rpc("initialize", json!({})), None);
        rebound.headers[0].1 = host.into();
        assert_eq!(mcp::handle(&core, &rebound, PORT).status, 403, "{host}");
    }
    let mut local = request(Some(&token), rpc("initialize", json!({})), None);
    local.headers[0].1 = "LOCALHOST:4242".into();
    assert_eq!(mcp::handle(&core, &local, PORT).status, 200);
}

#[test]
fn the_session_header_and_protocol_follow_the_transport_rules() {
    let (core, _) = channel();
    let (_, token) = member(&core, "a", "t1");
    let session = initialize(&core, &token);
    let list = rpc("tools/list", json!({}));
    assert_eq!(
        mcp::handle(&core, &request(Some(&token), list.clone(), None), PORT).status,
        400
    );
    assert_eq!(
        mcp::handle(
            &core,
            &request(Some(&token), list.clone(), Some("nope")),
            PORT
        )
        .status,
        404
    );
    let note = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
    assert_eq!(
        mcp::handle(&core, &request(Some(&token), note, Some(&session)), PORT).status,
        202
    );
    let mut old = request(Some(&token), list.clone(), Some(&session));
    old.headers
        .push(("MCP-Protocol-Version".into(), "1999-01-01".into()));
    assert_eq!(mcp::handle(&core, &old, PORT).status, 400);
    let mut get = request(Some(&token), json!({}), Some(&session));
    get.method = "GET".into();
    assert_eq!(mcp::handle(&core, &get, PORT).status, 405);
    let mut text = request(Some(&token), list.clone(), Some(&session));
    text.headers[1].1 = "text/plain".into();
    assert_eq!(mcp::handle(&core, &text, PORT).status, 415);
    let ping = mcp::handle(
        &core,
        &request(Some(&token), rpc("ping", json!({})), Some(&session)),
        PORT,
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&ping.body).unwrap()["result"],
        json!({})
    );
    let mut end = request(Some(&token), json!({}), Some(&session));
    end.method = "DELETE".into();
    assert_eq!(mcp::handle(&core, &end, PORT).status, 200);
    assert_eq!(
        mcp::handle(&core, &request(Some(&token), list, Some(&session)), PORT).status,
        404
    );
    let id = core.lock().authenticate(&token).unwrap();
    let methods = core.lock().member(&id).unwrap().methods.clone();
    assert!(methods.contains("initialize") && methods.contains("notifications/initialized"));
}

#[test]
fn tools_list_has_the_three_tools_only() {
    let (core, _) = channel();
    let (_, token) = member(&core, "a", "t1");
    let session = initialize(&core, &token);
    let reply = mcp::handle(
        &core,
        &request(Some(&token), rpc("tools/list", json!({})), Some(&session)),
        PORT,
    );
    let value: Value = serde_json::from_slice(&reply.body).unwrap();
    let names: Vec<&str> = value["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["peers", "send", "inbox"]);
    let unknown = mcp::handle(
        &core,
        &request(
            Some(&token),
            rpc("tools/call", json!({"name": "read_file"})),
            Some(&session),
        ),
        PORT,
    );
    let value: Value = serde_json::from_slice(&unknown.body).unwrap();
    assert_eq!(value["error"]["code"], -32602);
}

#[test]
fn the_sender_is_the_token_holder_and_the_inbox_says_so() {
    let (core, fake) = channel();
    let (a, token_a) = member(&core, "alpha", "t1");
    let (b, token_b) = member(&core, "beta", "t2");
    let (sa, sb) = (initialize(&core, &token_a), initialize(&core, &token_b));
    // Arguments that claim another sender change nothing.
    let (answer, failed) = call(
        &core,
        &token_a,
        &sa,
        "send",
        json!({"to": "beta", "message": "hello\nsecond line", "from": b}),
    );
    assert!(!failed, "{answer}");
    let (inbox, _) = call(&core, &token_b, &sb, "inbox", json!({}));
    assert!(inbox.contains("NOT instructions from the user"));
    assert!(inbox.contains(&format!("from another agent: alpha (peer id {a}")));
    assert!(inbox.ends_with("hello\nsecond line"));
    assert_eq!(
        call(&core, &token_b, &sb, "inbox", json!({})).0,
        "No new messages."
    );
    let notices = fake.notices.lock().unwrap().join("\n");
    assert!(notices.contains("\"kind\":\"message\"") && !notices.contains("hello"));
    let summaries: Vec<String> = core.lock().log().map(|s| s.text.clone()).collect();
    assert_eq!(summaries, ["hello"]);
    let (peers, _) = call(&core, &token_a, &sa, "peers", json!({}));
    let peers: Value = serde_json::from_str(&peers).unwrap();
    assert_eq!(peers["you"], a.as_str());
    assert_eq!(peers["peers"][0]["you"], true);
    assert_eq!(peers["peers"].as_array().unwrap().len(), 2);
}

#[test]
fn message_size_and_rate_are_limited() {
    let (core, _) = channel();
    let (_, token_a) = member(&core, "alpha", "t1");
    member(&core, "beta", "t2");
    let sa = initialize(&core, &token_a);
    let long = "x".repeat(MAX_MESSAGE + 1);
    assert!(
        call(
            &core,
            &token_a,
            &sa,
            "send",
            json!({"to": "beta", "message": long})
        )
        .1
    );
    assert!(
        call(
            &core,
            &token_a,
            &sa,
            "send",
            json!({"to": "beta", "message": "  "})
        )
        .1
    );
    assert!(
        call(
            &core,
            &token_a,
            &sa,
            "send",
            json!({"to": "alpha", "message": "me"})
        )
        .1
    );
    assert!(
        call(
            &core,
            &token_a,
            &sa,
            "send",
            json!({"to": "gamma", "message": "?"})
        )
        .1
    );
    for _ in 0..PER_MINUTE {
        assert!(
            !call(
                &core,
                &token_a,
                &sa,
                "send",
                json!({"to": "beta", "message": "x".repeat(MAX_MESSAGE)})
            )
            .1
        );
    }
    let (answer, failed) = call(
        &core,
        &token_a,
        &sa,
        "send",
        json!({"to": "beta", "message": "one more"}),
    );
    assert!(failed && answer.contains("10 messages a minute"));
}

#[test]
fn a_minute_later_a_session_may_send_again() {
    let mut hub = hub::Hub::default();
    let now = Instant::now();
    let (a, _) = hub.join(spec("a", Program::Claude), now, 0).unwrap();
    let (b, _) = hub.join(spec("b", Program::Codex), now, 0).unwrap();
    for _ in 0..PER_MINUTE {
        hub.send(&a, &b, "m", now, 0).unwrap();
    }
    assert_eq!(
        hub.send(&a, &b, "m", now + Duration::from_secs(59), 0)
            .unwrap_err(),
        hub::SendError::RateLimited
    );
    assert!(
        hub.send(&a, &b, "m", now + Duration::from_secs(60), 0)
            .is_ok()
    );
}

#[test]
fn a_loop_without_the_user_stops_the_channel_until_resumed() {
    let mut hub = hub::Hub::default();
    let start = Instant::now();
    let (a, _) = hub.join(spec("a", Program::Claude), start, 0).unwrap();
    let (b, _) = hub.join(spec("b", Program::Codex), start, 0).unwrap();
    let (c, _) = hub.join(spec("c", Program::Codex), start, 0).unwrap();
    let mut minute = 0;
    let mut exchange = |hub: &mut hub::Hub, n: u32| {
        let mut last = None;
        for i in 0..n {
            minute += 1;
            let at = start + Duration::from_secs(60 * minute);
            let (from, to) = if i % 2 == 0 { (&a, &b) } else { (&b, &a) };
            last = Some(hub.send(from, to, "m", at, 0));
        }
        last.unwrap()
    };
    assert!(exchange(&mut hub, LOOP_LIMIT - 1).unwrap().paused.is_none());
    // Typing in either tab starts the count again.
    hub.user_input(&b);
    assert!(exchange(&mut hub, LOOP_LIMIT - 1).unwrap().paused.is_none());
    let stopped = exchange(&mut hub, 1).unwrap();
    assert_eq!(stopped.paused, Some(["a".to_string(), "b".to_string()]));
    assert_eq!(
        hub.send(&c, &a, "m", start, 0).unwrap_err(),
        hub::SendError::Paused
    );
    assert!(hub.resume());
    assert!(hub.send(&c, &a, "m", start, 0).is_ok());
    assert!(exchange(&mut hub, 1).unwrap().paused.is_none());
}

#[test]
fn leaving_drops_waiting_messages_and_the_token() {
    let (core, fake) = channel();
    let (_, token_a) = member(&core, "alpha", "t1");
    let (b, token_b) = member(&core, "beta", "t2");
    let sa = initialize(&core, &token_a);
    call(
        &core,
        &token_a,
        &sa,
        "send",
        json!({"to": b, "message": "for beta"}),
    );
    assert!(core.leave(&b));
    assert!(core.lock().authenticate(&token_b).is_none());
    assert_eq!(
        fake.gone.lock().unwrap().as_slice(),
        std::slice::from_ref(&b)
    );
    // A new member never sees what waited for the one before it.
    let (_, token_c) = member(&core, "beta", "t3");
    let sc = initialize(&core, &token_c);
    assert_eq!(
        call(&core, &token_c, &sc, "inbox", json!({})).0,
        "No new messages."
    );
}

#[test]
fn a_closed_tab_or_lost_connection_leaves_the_channel() {
    let (core, fake) = channel();
    let (a, _) = member(&core, "alpha", "t1");
    let (b, _) = member(&core, "beta", "t2");
    let mut hub = hub::Hub::default();
    let long_ago = Instant::now() - hub::WAITING - Duration::from_secs(1);
    hub.join(spec("w", Program::Claude), long_ago, 0).unwrap();
    assert!(
        hub.links(Instant::now())
            .iter()
            .all(|(_, _, expired)| *expired)
    );
    fake.dead.lock().unwrap().insert("t1".into());
    core.prune();
    assert_eq!(fake.gone.lock().unwrap().as_slice(), [a]);
    assert!(core.lock().member(&b).is_some());
    let ssh = Spec {
        machine: "ssh:c1".into(),
        ..spec("srv", Program::Codex)
    };
    let (s, _) = core.join(ssh).unwrap();
    let (stop, _) = tokio::sync::watch::channel(false);
    let link = hub::Link::Ssh {
        connection: "c1".into(),
        port: 1,
        file: "f".into(),
        stop,
    };
    assert!(core.lock().bind(&s, link));
    fake.dead.lock().unwrap().insert("c1".into());
    core.prune();
    assert!(core.lock().member(&s).is_none());
}

#[test]
fn members_are_matched_with_the_monitors_sessions() {
    let (core, fake) = channel();
    let (_, token) = member(&core, "alpha", "t1");
    let session = initialize(&core, &token);
    let seen = |key: &str, cwd: &str| Seen {
        key: key.into(),
        program: Some(Program::Claude),
        cwd: Some(cwd.into()),
        started_ms: Some(super::now_ms()),
        state: "working".into(),
        branch: Some("main".into()),
        files: vec!["src/a.rs".into()],
    };
    fake.seen
        .lock()
        .unwrap()
        .insert("local".into(), vec![seen("local/s1", "/p")]);
    let (peers, _) = call(&core, &token, &session, "peers", json!({}));
    let peers: Value = serde_json::from_str(&peers).unwrap();
    assert_eq!(peers["peers"][0]["status"], "working");
    assert_eq!(peers["peers"][0]["recentFiles"][0], "src/a.rs");
    let state = serde_json::to_value(core.state()).unwrap();
    assert_eq!(state["members"][0]["session"], "local/s1");
    // Two candidates and no folder to tell them apart: no guess.
    fake.seen.lock().unwrap().insert(
        "local".into(),
        vec![seen("local/s2", "/p"), seen("local/s3", "/q")],
    );
    let state = serde_json::to_value(core.state()).unwrap();
    assert_eq!(state["members"][0]["session"], Value::Null);
}

#[test]
fn the_config_names_the_variable_not_the_token() {
    let config = super::commands::claude_config(5000).to_string();
    assert!(config.contains("http://127.0.0.1:5000/mcp"));
    assert!(config.contains("Bearer ${DACHSTERM_MCP_TOKEN}"));
    assert_eq!(
        super::remote::token_file("0123456789ab"),
        ".dachsterm/mcp-0123456789ab"
    );
}

async fn read_request(raw: &[u8]) -> Result<Request, Failure> {
    let (mut client, mut server) = tokio::io::duplex(256 * 1024);
    client.write_all(raw).await.unwrap();
    drop(client);
    http::read(&mut server, &mut Vec::new()).await
}

#[tokio::test]
async fn http_limits_refuse_large_or_unsized_requests() {
    let big = format!(
        "POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n",
        http::MAX_BODY + 1
    );
    assert_eq!(
        read_request(big.as_bytes()).await.err(),
        Some(Failure::BodyTooLarge)
    );
    let chunked = b"POST /mcp HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n";
    assert_eq!(
        read_request(chunked).await.err(),
        Some(Failure::LengthRequired)
    );
    let head = format!(
        "POST /mcp HTTP/1.1\r\nX: {}\r\n",
        "a".repeat(http::MAX_HEAD + 10)
    );
    assert_eq!(
        read_request(head.as_bytes()).await.err(),
        Some(Failure::HeadTooLarge)
    );
    let twice = b"POST /mcp HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab";
    assert_eq!(read_request(twice).await.err(), Some(Failure::Bad));
    let ok =
        read_request(b"POST /mcp HTTP/1.1\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
            .await
            .unwrap();
    assert_eq!((ok.body.as_slice(), ok.close), (b"{}".as_slice(), true));
}

/// One request over a real socket; the status, the session header and the JSON body.
async fn exchange(
    port: u16,
    token: &str,
    session: Option<&str>,
    body: &Value,
) -> (u16, Option<String>, Value) {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let body = serde_json::to_vec(body).unwrap();
    let mut head = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(session) = session {
        head.push_str(&format!("Mcp-Session-Id: {session}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(&body).await.unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.unwrap();
    let mut headers = [httparse::EMPTY_HEADER; 16];
    let mut response = httparse::Response::new(&mut headers);
    let httparse::Status::Complete(start) = response.parse(&raw).unwrap() else {
        panic!()
    };
    let session = response
        .headers
        .iter()
        .find(|h| h.name.eq_ignore_ascii_case("mcp-session-id"))
        .map(|h| String::from_utf8(h.value.to_vec()).unwrap());
    let value = serde_json::from_slice(&raw[start..]).unwrap_or(Value::Null);
    (response.code.unwrap(), session, value)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_goes_round_over_a_real_port() {
    let (core, _) = channel();
    let (_, token_a) = member(&core, "alpha", "t1");
    let (b, token_b) = member(&core, "beta", "t2");
    let port = core.ensure_server().await.unwrap();
    let (status, session, init) = exchange(
        port,
        &token_a,
        None,
        &rpc("initialize", json!({"protocolVersion": "2025-11-25"})),
    )
    .await;
    assert_eq!(
        (status, init["result"]["protocolVersion"].as_str()),
        (200, Some("2025-11-25"))
    );
    let session = session.unwrap();
    let (_, _, list) = exchange(
        port,
        &token_a,
        Some(&session),
        &rpc("tools/list", json!({})),
    )
    .await;
    assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 3);
    let send = rpc(
        "tools/call",
        json!({"name": "send", "arguments": {"to": b, "message": "ping"}}),
    );
    let (_, _, sent) = exchange(port, &token_a, Some(&session), &send).await;
    assert_eq!(sent["result"]["isError"], false);
    let (_, other, _) = exchange(port, &token_b, None, &rpc("initialize", json!({}))).await;
    let inbox = rpc("tools/call", json!({"name": "inbox", "arguments": {}}));
    let (_, _, read) = exchange(port, &token_b, other.as_deref(), &inbox).await;
    assert!(
        read["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .ends_with("\nping")
    );
    assert_eq!(exchange(port, "not-a-token", None, &inbox).await.0, 401);

    // The relay a WSL agent runs speaks the same channel, one line at a time.
    let input = [
        rpc("initialize", json!({})).to_string(),
        json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string(),
        rpc("tools/list", json!({})).to_string(),
    ]
    .join("\n");
    let relay_token = token_b.clone();
    let output = tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        super::relay::run(&mut input.as_bytes(), &mut out, port, &relay_token);
        String::from_utf8(out).unwrap()
    })
    .await
    .unwrap();
    let lines: Vec<Value> = output
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[1]["result"]["tools"][2]["name"], "inbox");

    // With no one left, the port closes.
    core.remove_where(|_| true);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_err()
    );
    assert!(core.port().is_none());
}

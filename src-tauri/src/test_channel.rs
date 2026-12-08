//! A local test channel for the macOS app, built into debug builds only. WKWebView has no CDP
//! endpoint like WebView2, so native checks reach the real app through this: they run code in the
//! page, send key and mouse events into the app's own window, and take snapshots of the web view.
//! Nothing here goes through the OS input system, so a person can keep using the keyboard and
//! mouse while checks run, and several apps can run at once with their own data folders.
//!
//! It opens only when both `DACHSTERM_TEST_DATA_DIR` and `DACHSTERM_TEST_CHANNEL_PORT` are set,
//! like the WebView2 debugging port. The window is then transparent, lets the mouse through, and
//! does not take focus; `DACHSTERM_TEST_VISIBLE=1` keeps it visible for a person.
//!
//! Protocol (HTTP/1.1 on 127.0.0.1, one request per connection, JSON bodies):
//! - `GET /status`: which throttling settings were turned off, and whether the window is visible.
//! - `POST /eval {label?, body, timeoutMs?}`: runs `body` as an async function body in the page
//!   world. The caller returns a string (JSON) from it; the reply is `{ok, value}` or `{ok, error}`.
//! - `POST /key {label?, down, characters, unmodified, keyCode, modifiers}`.
//! - `POST /mouse {label?, kind, button, x, y, clickCount, modifiers}`; x and y are CSS pixels
//!   from the web view's top left.
//! - `POST /screenshot {label?}`: the web view as PNG.
//! - `GET /windows`: labels of the open windows. `POST /resize {label?, width, height}`: the
//!   web view's size in CSS pixels.
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObjectProtocol};
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSEventType, NSImage,
    NSWindow, NSWindowOcclusionState,
};
use objc2_foundation::{
    NSActivityOptions, NSDictionary, NSError, NSPoint, NSProcessInfo, NSString, ns_string,
};
use objc2_web_kit::{WKContentWorld, WKWebView};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// Port for the channel, only when the run is an isolated test run.
pub fn port() -> Option<u16> {
    std::env::var_os("DACHSTERM_TEST_DATA_DIR")?;
    std::env::var("DACHSTERM_TEST_CHANNEL_PORT")
        .ok()?
        .parse()
        .ok()
}

/// The web view's own store for a test run. WebKit ignores a data folder, so without one every run
/// would share `localStorage`. `mac-channel.mjs` names it the same way to remove it afterwards.
pub fn data_store(directory: &std::ffi::OsStr) -> [u8; 16] {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(directory.as_encoded_bytes());
    digest[..16].try_into().expect("a SHA-256 has 32 bytes")
}

/// Opens the main window of a test run with its own web store.
pub fn open_main(app: &AppHandle) -> tauri::Result<()> {
    let config = &app.config().app.windows[0];
    if let (false, Some(store)) = (config.create, config.data_store_identifier) {
        tauri::WebviewWindowBuilder::from_config(app, config)?
            .data_store_identifier(store)
            .build()?;
    }
    Ok(())
}

fn visible() -> bool {
    std::env::var("DACHSTERM_TEST_VISIBLE").is_ok_and(|v| v == "1")
}

/// Settings turned off at start, reported by `/status` so a check can tell they took effect.
static APPLIED: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
static EVENT_NUMBER: AtomicIsize = AtomicIsize::new(1);

/// Called from `setup`. Hides the window and starts the listener.
pub fn start(app: &AppHandle, port: u16) {
    // Without this the app is napped about 40 s after its window stops being visible, and timers
    // fall to one per second. The activity lives for the process, so its token is never ended.
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiated | NSActivityOptions::LatencyCritical,
        ns_string!("DachsTerm test channel"),
    );
    std::mem::forget(activity);
    APPLIED.lock().unwrap().push("app-nap");
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    if let Some(window) = app.get_webview_window("main") {
        prepare(&window);
    }
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("test channel: cannot listen on {port}: {error}");
            return;
        }
    };
    let app = app.clone();
    // The listener lives as long as the test app; the process exit closes it.
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || serve(&app, stream));
        }
    });
}

/// Makes a window transparent and keeps its page running: the main window at start, and
/// detached terminal windows when they open (`windows.rs`).
pub fn prepare(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|platform| {
        // SAFETY: wry hands out its live WKWebView and NSWindow on the main thread.
        let web = unsafe { &*platform.inner().cast::<WKWebView>() };
        let window = unsafe { &*platform.ns_window().cast::<NSWindow>() };
        keep_running(web);
        if !visible() {
            window.setAlphaValue(0.0);
            window.setIgnoresMouseEvents(true);
        }
        // The window opened behind the person's windows and WebKit already judged the page
        // hidden; it judges again only when the window is ordered in. The transparent window
        // stays at the back, a visible one comes to the front without activating the app.
        window.orderOut(None);
        if visible() {
            window.orderFrontRegardless();
        } else {
            window.orderBack(None);
        }
    });
}

/// WebKit stops timers and painting for pages it thinks nobody sees. These private settings keep
/// the page running in a transparent window; they take effect after the web view exists.
fn keep_running(web: &WKWebView) {
    let mut names = Vec::new();
    // SAFETY: each private selector is checked before it is sent and takes one BOOL.
    unsafe {
        if web.respondsToSelector(sel!(_setWindowOcclusionDetectionEnabled:)) {
            let _: () = msg_send![web, _setWindowOcclusionDetectionEnabled: false];
            names.push("occlusion");
        }
        let preferences = web.configuration().preferences();
        if preferences.respondsToSelector(sel!(_setHiddenPageDOMTimerThrottlingEnabled:)) {
            let _: () = msg_send![&*preferences, _setHiddenPageDOMTimerThrottlingEnabled: false];
            names.push("hidden-timers");
        }
        if preferences.respondsToSelector(sel!(_setHiddenPageDOMTimerThrottlingAutoIncreases:)) {
            let _: () =
                msg_send![&*preferences, _setHiddenPageDOMTimerThrottlingAutoIncreases: false];
            names.push("hidden-timers-increase");
        }
        if preferences.respondsToSelector(sel!(_setPageVisibilityBasedProcessSuppressionEnabled:)) {
            let _: () = msg_send![
                &*preferences,
                _setPageVisibilityBasedProcessSuppressionEnabled: false
            ];
            names.push("process-suppression");
        }
    }
    let mut applied = APPLIED.lock().unwrap();
    for name in names {
        if !applied.contains(&name) {
            applied.push(name);
        }
    }
}

enum Reply {
    Json(Value),
    Png(Vec<u8>),
}

type Outcome = Result<Reply, String>;

fn serve(app: &AppHandle, mut stream: TcpStream) {
    let outcome = read_request(&mut stream).and_then(|(path, body)| route(app, &path, body));
    let (status, kind, bytes) = match outcome {
        Ok(Reply::Json(value)) => ("200 OK", "application/json", value.to_string().into_bytes()),
        Ok(Reply::Png(bytes)) => ("200 OK", "image/png", bytes),
        Err(error) => (
            "500 Internal Server Error",
            "application/json",
            json!({ "ok": false, "error": error })
                .to_string()
                .into_bytes(),
        ),
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        bytes.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&bytes);
}

fn read_request(stream: &mut TcpStream) -> Result<(String, Value), String> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    let path = line.split_whitespace().nth(1).unwrap_or("/").to_owned();
    let mut length = 0;
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).map_err(|e| e.to_string())?;
        let header = header.trim_end();
        if header.is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().map_err(|_| "bad content-length")?;
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    let body = if body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&body).map_err(|e| e.to_string())?
    };
    Ok((path, body))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Eval {
    body: String,
    timeout_ms: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Key {
    down: bool,
    characters: String,
    unmodified: String,
    key_code: u16,
    #[serde(default)]
    modifiers: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Mouse {
    kind: String,
    #[serde(default)]
    button: String,
    x: f64,
    y: f64,
    #[serde(default = "one")]
    click_count: isize,
    #[serde(default)]
    modifiers: Vec<String>,
}

#[derive(Deserialize)]
struct Resize {
    width: f64,
    height: f64,
}

fn one() -> isize {
    1
}

fn parse<T: serde::de::DeserializeOwned>(body: Value) -> Result<T, String> {
    serde_json::from_value(body).map_err(|e| e.to_string())
}

fn route(app: &AppHandle, path: &str, body: Value) -> Outcome {
    if path == "/status" {
        let applied = APPLIED.lock().unwrap().clone();
        return on_web_view(
            app,
            "main",
            Duration::from_secs(5),
            move |_, window, reply| {
                let frame = window.frame();
                let _ = reply.try_send(Ok(Reply::Json(json!({
                "applied": applied,
                "visible": visible(),
                "window": {
                    "isVisible": window.isVisible(),
                    "occlusionVisible": window.occlusionState().contains(NSWindowOcclusionState::Visible),
                    "onActiveSpace": window.isOnActiveSpace(),
                    "alpha": window.alphaValue(),
                    "frame": [frame.origin.x, frame.origin.y, frame.size.width, frame.size.height],
                },
            }))));
            },
        );
    }
    if path == "/windows" {
        let labels: Vec<String> = app.webview_windows().into_keys().collect();
        return Ok(Reply::Json(json!({ "labels": labels })));
    }
    let label = body
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or("main")
        .to_owned();
    match path {
        "/eval" => {
            let request: Eval = parse(body)?;
            let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(30_000));
            on_web_view(app, &label, timeout, move |web, _, reply| {
                evaluate(web, &request.body, reply)
            })
        }
        "/key" => {
            let request: Key = parse(body)?;
            on_web_view(
                app,
                &label,
                Duration::from_secs(5),
                move |web, window, reply| {
                    let _ = reply.try_send(key(web, window, &request));
                },
            )
        }
        "/mouse" => {
            let request: Mouse = parse(body)?;
            on_web_view(
                app,
                &label,
                Duration::from_secs(5),
                move |web, window, reply| {
                    let _ = reply.try_send(mouse(web, window, &request));
                },
            )
        }
        "/resize" => {
            let request: Resize = parse(body)?;
            let window = app
                .get_webview_window(&label)
                .ok_or_else(|| format!("no window {label}"))?;
            window
                .set_size(tauri::LogicalSize::new(request.width, request.height))
                .map_err(|e| e.to_string())?;
            Ok(Reply::Json(json!({ "ok": true })))
        }
        "/screenshot" => on_web_view(app, &label, Duration::from_secs(10), |web, _, reply| {
            snapshot(web, reply)
        }),
        _ => Err(format!("unknown path {path}")),
    }
}

/// Runs `work` on the main thread with the window's web view and waits for its reply.
fn on_web_view(
    app: &AppHandle,
    label: &str,
    timeout: Duration,
    work: impl FnOnce(&WKWebView, &NSWindow, mpsc::SyncSender<Outcome>) + Send + 'static,
) -> Outcome {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("no window {label}"))?;
    let (sender, receiver) = mpsc::sync_channel(1);
    window
        .with_webview(move |platform| {
            // SAFETY: wry hands out its live WKWebView and NSWindow on the main thread.
            let web = unsafe { &*platform.inner().cast::<WKWebView>() };
            let window = unsafe { &*platform.ns_window().cast::<NSWindow>() };
            work(web, window, sender);
        })
        .map_err(|e| e.to_string())?;
    receiver
        .recv_timeout(timeout)
        .map_err(|_| format!("no reply in {} ms", timeout.as_millis()))?
}

fn evaluate(web: &WKWebView, body: &str, reply: mpsc::SyncSender<Outcome>) {
    let mtm = MainThreadMarker::new().expect("with_webview runs on the main thread");
    let block = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
        let outcome = if let Some(error) = unsafe { error.as_ref() } {
            Ok(json!({ "ok": false, "error": format!("{error:?}") }))
        } else {
            // SAFETY: WebKit passes a valid object or nil for the call's duration.
            match unsafe { result.as_ref() } {
                None => Ok(json!({ "ok": true, "value": null })),
                Some(value) => match value.downcast_ref::<NSString>() {
                    Some(text) => Ok(json!({ "ok": true, "value": text.to_string() })),
                    None => Err(format!("the page returned a non-string {value:?}")),
                },
            }
        };
        let _ = reply.try_send(outcome.map(Reply::Json));
    });
    let body = NSString::from_str(body);
    // SAFETY: no arguments; the page world is where the app's own script runs.
    unsafe {
        web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
            &body,
            None,
            None,
            &WKContentWorld::pageWorld(mtm),
            Some(&block),
        );
    }
}

fn modifier_flags(names: &[String]) -> NSEventModifierFlags {
    let mut flags = NSEventModifierFlags::empty();
    for name in names {
        flags |= match name.as_str() {
            "shift" => NSEventModifierFlags::Shift,
            "control" => NSEventModifierFlags::Control,
            "option" => NSEventModifierFlags::Option,
            "command" => NSEventModifierFlags::Command,
            _ => NSEventModifierFlags::empty(),
        };
    }
    flags
}

fn uptime() -> f64 {
    NSProcessInfo::processInfo().systemUptime()
}

/// Key events go to the window's first responder, so the web view takes that first.
fn key(web: &WKWebView, window: &NSWindow, request: &Key) -> Outcome {
    let responder = window.firstResponder();
    if responder
        .as_deref()
        .map(|r| r as *const _ as *const AnyObject)
        != Some(web as *const _ as *const AnyObject)
    {
        window.makeFirstResponder(Some(web));
    }
    let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        if request.down { NSEventType::KeyDown } else { NSEventType::KeyUp },
        NSPoint::new(0.0, 0.0),
        modifier_flags(&request.modifiers),
        uptime(),
        window.windowNumber(),
        None,
        &NSString::from_str(&request.characters),
        &NSString::from_str(&request.unmodified),
        false,
        request.key_code,
    )
    .ok_or("NSEvent refused the key")?;
    window.sendEvent(&event);
    Ok(Reply::Json(json!({ "ok": true })))
}

fn mouse(web: &WKWebView, window: &NSWindow, request: &Mouse) -> Outcome {
    let right = request.button == "right";
    let kind = match (request.kind.as_str(), right) {
        ("down", false) => NSEventType::LeftMouseDown,
        ("up", false) => NSEventType::LeftMouseUp,
        ("down", true) => NSEventType::RightMouseDown,
        ("up", true) => NSEventType::RightMouseUp,
        ("drag", _) => NSEventType::LeftMouseDragged,
        ("move", _) => NSEventType::MouseMoved,
        (other, _) => return Err(format!("unknown mouse kind {other}")),
    };
    let y = if web.isFlipped() {
        request.y
    } else {
        web.bounds().size.height - request.y
    };
    let location = web.convertPoint_toView(NSPoint::new(request.x, y), None);
    let pressure = if matches!(request.kind.as_str(), "down" | "drag") {
        1.0
    } else {
        0.0
    };
    let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        kind,
        location,
        modifier_flags(&request.modifiers),
        uptime(),
        window.windowNumber(),
        None,
        EVENT_NUMBER.fetch_add(1, Ordering::Relaxed),
        request.click_count,
        pressure,
    )
    .ok_or("NSEvent refused the mouse event")?;
    // `NSWindow.sendEvent` drops these for a window that is not key (the first click would only
    // activate it), so they go to the web view's own handlers.
    match kind {
        NSEventType::LeftMouseDown => web.mouseDown(&event),
        NSEventType::LeftMouseUp => web.mouseUp(&event),
        NSEventType::RightMouseDown => web.rightMouseDown(&event),
        NSEventType::RightMouseUp => web.rightMouseUp(&event),
        NSEventType::LeftMouseDragged => web.mouseDragged(&event),
        _ => web.mouseMoved(&event),
    }
    Ok(Reply::Json(json!({ "ok": true })))
}

fn snapshot(web: &WKWebView, reply: mpsc::SyncSender<Outcome>) {
    let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        // SAFETY: WebKit passes a valid image or error for the call's duration.
        let outcome = match (unsafe { image.as_ref() }, unsafe { error.as_ref() }) {
            (Some(image), _) => png(image),
            (None, Some(error)) => Err(format!("{error:?}")),
            (None, None) => Err("no snapshot".into()),
        };
        let _ = reply.try_send(outcome);
    });
    // SAFETY: a nil configuration snapshots the visible bounds.
    unsafe { web.takeSnapshotWithConfiguration_completionHandler(None, &block) };
}

fn png(image: &NSImage) -> Outcome {
    let tiff = image.TIFFRepresentation().ok_or("no TIFF data")?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("no bitmap")?;
    let properties: Retained<NSDictionary<_, AnyObject>> = NSDictionary::new();
    // SAFETY: an empty property dictionary is valid for PNG.
    let data =
        unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &properties) }
            .ok_or("no PNG data")?;
    Ok(Reply::Png(data.to_vec()))
}

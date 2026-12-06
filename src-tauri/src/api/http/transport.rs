use super::{
    INVALID,
    connection::ms,
    model::{Hop, HttpProxy, ProxyKind},
};
use crate::{
    net_tools::dial::{ByteStream, Dialer, Failure},
    proxy_protocol::{http_connect, socks5},
    storage::{MAX_PROXY_FIELD, Result, valid_host},
    ui_text::MessageKey as Msg,
};
use std::time::{Duration, Instant};

pub(super) async fn open(
    dialer: &Dialer,
    host: &str,
    port: u16,
    proxy: Option<&HttpProxy>,
    wait: Duration,
    hop: &mut Hop,
) -> Result<Box<dyn ByteStream>> {
    let proxy = proxy.filter(|_| matches!(dialer, Dialer::Local));
    let (dial_host, dial_port) = if let Some(proxy) = proxy {
        if !valid_host(&proxy.host)
            || !valid_host(host)
            || proxy.port == 0
            || proxy.username.len() > MAX_PROXY_FIELD
            || proxy.password.len() > MAX_PROXY_FIELD
            || proxy.username.chars().any(char::is_control)
            || proxy.username.is_empty() && !proxy.password.is_empty()
        {
            return Err(INVALID.into());
        }
        (proxy.host.as_str(), proxy.port)
    } else {
        (host, port)
    };
    let traced = dialer.dial_traced(dial_host, dial_port, wait).await;
    let mut stream = traced
        .result
        .map_err(|error| match error {
            Failure::Unknown(detail) => detail,
            Failure::TimedOut => Msg::NATIVE_API_HTTP_TIMEOUT.into(),
            Failure::Prohibited => Msg::NATIVE_PORT_CHECK_THE_SERVER_DENIED_THIS_CONNECTION.into(),
            Failure::ConnectFailed => Msg::NATIVE_DIAL_SERVER_FAILED_TO_ESTABLISH_THE.into(),
            Failure::Refused | Failure::Unreachable => {
                Msg::NATIVE_DIAL_FAILED_TO_CONNECT_TO_THIS.into()
            }
        })?
        .into_stream();
    hop.connect_ms = ms(traced.took);
    hop.dns_ms = traced.resolved.map(|r| ms(r.took));
    if let Some(proxy) = proxy {
        // The proxy resolves the destination. Include the lookup of the proxy itself in
        // the connection cost rather than reporting it as a lookup of the destination.
        hop.connect_ms += hop.dns_ms.take().unwrap_or_default();
        let start = Instant::now();
        let auth = (!proxy.username.is_empty())
            .then_some((proxy.username.as_str(), proxy.password.as_str()));
        match proxy.kind {
            ProxyKind::Http => http_connect(&mut stream, host, port, auth).await?,
            ProxyKind::Socks5 => socks5(&mut stream, host, port, auth).await?,
        }
        hop.connect_ms += ms(start.elapsed());
    }
    Ok(stream)
}

use super::text;
use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
pub(in crate::kube) struct ServiceAddress {
    host: String,
    ports: Vec<ServicePort>,
}

#[derive(Debug, PartialEq, Serialize)]
struct ServicePort {
    port: u16,
    tls: bool,
}

impl ServiceAddress {
    pub(super) fn from_service(
        namespace: &str,
        name: &str,
        host: &str,
        ports: &str,
    ) -> Option<Self> {
        let host = text(host);
        let host = if host.is_empty() || host == "None" {
            format!("{}.{}.svc", text(name), text(namespace))
        } else {
            host
        };
        let ports: Vec<_> = ports
            .split_terminator(',')
            .filter_map(|item| {
                let mut fields = item.split(':');
                let port = fields.next()?.parse::<u16>().ok().filter(|p| *p > 0)?;
                let name = fields.next()?;
                let protocol = fields.next()?;
                let tls = match protocol {
                    "https" => true,
                    "http" | "kubernetes.io/h2c" => false,
                    _ => name.split('-').next() == Some("https") || port == 443,
                };
                Some(ServicePort { port, tls })
            })
            .collect();
        (!ports.is_empty()).then_some(Self { host, ports })
    }
}

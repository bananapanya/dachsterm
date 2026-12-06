use super::{INVALID, request::Exchange};
use crate::storage::Result;
use digest_auth::{AlgorithmType, AuthContext, HttpMethod, Qop};
use hyper::{HeaderMap, header};
use url::Position;

pub(super) fn answer(
    headers: &HeaderMap,
    exchange: &Exchange<'_>,
) -> Result<Option<header::HeaderValue>> {
    let Some(mut challenge) = headers
        .get_all(header::WWW_AUTHENTICATE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .filter(|v| {
            v.get(..7)
                .is_some_and(|s| s.eq_ignore_ascii_case("Digest "))
        })
        .filter_map(|v| digest_auth::parse(&v[7..]).ok())
        .filter(|c| c.qop.as_ref().is_some_and(|q| q.contains(&Qop::AUTH)))
        .filter(|c| {
            matches!(
                c.algorithm.algo,
                AlgorithmType::MD5 | AlgorithmType::SHA2_256
            )
        })
        .max_by_key(|c| c.algorithm.algo == AlgorithmType::SHA2_256)
    else {
        return Ok(None);
    };
    challenge.qop = Some(vec![Qop::AUTH]);
    let context = AuthContext::new_with_method(
        exchange.input.auth.username.as_str(),
        exchange.secret,
        &exchange.url[Position::BeforePath..Position::AfterQuery],
        None::<&[u8]>,
        HttpMethod(exchange.method.as_str().into()),
    );
    let authorization = challenge
        .respond(&context)
        .map_err(|_| INVALID)?
        .to_header_string();
    let mut value = header::HeaderValue::from_str(&authorization).map_err(|_| INVALID)?;
    value.set_sensitive(true);
    Ok(Some(value))
}

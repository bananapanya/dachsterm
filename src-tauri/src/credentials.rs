use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use zeroize::Zeroizing;
// Not the bundle identifier: this is the one 0.5.8 and earlier used, kept so the passwords saved
// under it can still be read.
fn entry(id: &str) -> Result<keyring::Entry> {
    keyring::Entry::new("app.dachsterm.desktop", id)
        .map_err(|_| Msg::NATIVE_CREDENTIALS_CANNOT_USE_OS_SECURITY_VAULT.into())
}
pub fn get(id: &str) -> Result<Zeroizing<String>> {
    entry(id)?
        .get_password()
        .map(Zeroizing::new)
        .map_err(|_| Msg::NATIVE_CREDENTIALS_UNABLE_TO_READ_SAVED_CREDENTIALS.into())
}
pub fn get_optional(id: &str) -> Result<Option<Zeroizing<String>>> {
    match entry(id)?.get_password() {
        Ok(value) => Ok(Some(Zeroizing::new(value))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(Msg::NATIVE_CREDENTIALS_UNABLE_TO_READ_SAVED_CREDENTIALS.into()),
    }
}
pub fn set(id: &str, value: &str) -> Result<()> {
    entry(id)?
        .set_password(value)
        .map_err(|_| Msg::NATIVE_CREDENTIALS_FAILED_TO_SAVE_TO_OS.into())
}
pub fn delete(id: &str) -> Result<()> {
    match entry(id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(Msg::NATIVE_CREDENTIALS_FAILED_TO_DELETE_FROM_OS.into()),
    }
}

use crate::{sftp, storage::Result, ui_text::MessageKey as Msg};
use std::path::{Component, Path};
pub fn component(name: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > 255
        || matches!(name, "." | "..")
        || name.chars().any(|c| c.is_control() || "/\\:".contains(c))
    {
        return Err(Msg::NATIVE_TRANSFER_QUEUE_UNSAFE_FILE_NAME_PATH_TRAVERSAL.into());
    }
    #[cfg(windows)]
    {
        let base = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        if name.ends_with([' ', '.'])
            || name.contains(['<', '>', '"', '|', '?', '*'])
            || matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (base.len() == 4
                && (base.starts_with("COM") || base.starts_with("LPT"))
                && base.as_bytes()[3].is_ascii_digit())
        {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_FILE_NAME_IS_UNSAFE_AND.into());
        }
    }
    Ok(())
}
pub(super) fn remote_path(value: &str) -> Result<()> {
    sftp::path(value)?;
    if !value.starts_with('/')
        || value != "/" && value.split('/').skip(1).any(|p| component(p).is_err())
    {
        return Err(Msg::NATIVE_TRANSFER_QUEUE_A_NORMALIZED_REMOTE_ABSOLUTE_PATH.into());
    }
    Ok(())
}
pub(super) fn local_path(value: &Path) -> Result<()> {
    if !value.is_absolute()
        || value.as_os_str().len() > 4096
        || value
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err(Msg::NATIVE_TRANSFER_QUEUE_A_NORMALIZED_LOCAL_ABSOLUTE_PATH.into());
    }
    for c in value.components() {
        if let Component::Normal(n) = c {
            component(
                n.to_str()
                    .ok_or(Msg::NATIVE_TRANSFER_QUEUE_UTF8_FILE_NAMES_ARE.text())?,
            )?;
        }
    }
    Ok(())
}

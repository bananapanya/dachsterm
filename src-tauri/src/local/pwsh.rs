//! Where PowerShell 7 is installed. From 7.7 on it ships only as an MSIX package, whose files sit in
//! a folder users cannot list; the package puts a `pwsh.exe` alias into the user's `WindowsApps`
//! folder instead. The MSI of 7.6 and earlier used Program Files.
use std::path::PathBuf;

/// The MSI's copy first: with both installed, that is also the one `pwsh` starts from `PATH`.
fn places(program_files: Option<PathBuf>, local_app_data: Option<PathBuf>) -> Vec<PathBuf> {
    [
        program_files.map(|folder| folder.join("PowerShell/7/pwsh.exe")),
        local_app_data.map(|folder| folder.join("Microsoft/WindowsApps/pwsh.exe")),
    ]
    .into_iter()
    .flatten()
    .collect()
}

/// The alias is a link only the system can follow; `is_file` still answers for the alias itself.
#[cfg(windows)]
pub(super) fn find() -> Option<PathBuf> {
    let folder = |name| std::env::var_os(name).map(PathBuf::from);
    places(folder("ProgramFiles"), folder("LOCALAPPDATA"))
        .into_iter()
        .find(|program| program.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_msi_folder_comes_before_the_package_alias() {
        assert_eq!(
            places(Some("pf".into()), Some("local".into())),
            [
                PathBuf::from("pf/PowerShell/7/pwsh.exe"),
                PathBuf::from("local/Microsoft/WindowsApps/pwsh.exe"),
            ]
        );
    }

    #[test]
    fn a_missing_folder_leaves_the_other_place() {
        assert_eq!(
            places(None, Some("local".into())),
            [PathBuf::from("local/Microsoft/WindowsApps/pwsh.exe")]
        );
        assert!(places(None, None).is_empty());
    }
}

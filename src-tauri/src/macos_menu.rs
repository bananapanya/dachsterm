//! The macOS menu bar: Tauri's default without Close Window. Its Command+W closed the only window
//! and quit with every connection open, so the key now reaches the page, which closes a tab
//! (`appShortcuts.ts`). The web view relies on the Edit items for copy and paste, and Quit keeps
//! Command+Q. Windows has no menu bar, so this has no counterpart there.
//!
//! About and Check for Updates open the same Settings categories Windows users reach from the
//! title bar, and the help items open the app's pages; the page carries all of them out.
use crate::ui_text::MessageKey as Msg;
use tauri::{
    AppHandle, Emitter, Manager, Runtime,
    menu::{
        HELP_SUBMENU_ID, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
    },
};

/// The event the main window's page receives for one of the items below, with the item's id.
const PAGE_EVENT: &str = "app-menu";
/// Items that open Settings in the main window, which comes forward for them.
const SETTINGS_ITEMS: [&str; 2] = ["about", "checkUpdates"];
/// Items that open one of the app's pages in the browser.
const LINK_ITEMS: [&str; 5] = ["guide", "website", "github", "issues", "sponsor"];

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, title: Msg) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, id, title.text(), true, None::<&str>)
}

/// Whether the page carries out this item, and whether the main window must come forward for it.
/// The predefined items are carried out by the OS.
fn page_item(id: &str) -> Option<bool> {
    if SETTINGS_ITEMS.contains(&id) {
        Some(true)
    } else if LINK_ITEMS.contains(&id) {
        Some(false)
    } else {
        None
    }
}

pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    let Some(show) = page_item(id) else {
        return;
    };
    if show && let Some(window) = app.get_webview_window("main") {
        // A detached terminal window may be in front; Settings opens in the main window.
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit_to("main", PAGE_EVENT, id);
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let info = app.package_info();
    let separator = || PredefinedMenuItem::separator(app);
    let app_menu = Submenu::with_items(
        app,
        info.name.clone(),
        true,
        &[
            &item(app, "about", Msg::NATIVE_MAC_MENU_ABOUT)?,
            &item(app, "checkUpdates", Msg::NATIVE_MAC_MENU_CHECK_UPDATES)?,
            &separator()?,
            &PredefinedMenuItem::services(app, Some(Msg::NATIVE_MAC_MENU_SERVICES.text()))?,
            &separator()?,
            &PredefinedMenuItem::hide(app, Some(Msg::NATIVE_MAC_MENU_HIDE.text()))?,
            &PredefinedMenuItem::hide_others(app, Some(Msg::NATIVE_MAC_MENU_HIDE_OTHERS.text()))?,
            &separator()?,
            &PredefinedMenuItem::quit(app, Some(Msg::NATIVE_MAC_MENU_QUIT.text()))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        Msg::NATIVE_MAC_MENU_EDIT.text(),
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(Msg::NATIVE_MAC_MENU_UNDO.text()))?,
            &PredefinedMenuItem::redo(app, Some(Msg::NATIVE_MAC_MENU_REDO.text()))?,
            &separator()?,
            &PredefinedMenuItem::cut(app, Some(Msg::NATIVE_MAC_MENU_CUT.text()))?,
            &PredefinedMenuItem::copy(app, Some(Msg::NATIVE_MAC_MENU_COPY.text()))?,
            &PredefinedMenuItem::paste(app, Some(Msg::NATIVE_MAC_MENU_PASTE.text()))?,
            &PredefinedMenuItem::select_all(app, Some(Msg::NATIVE_MAC_MENU_SELECT_ALL.text()))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        Msg::NATIVE_MAC_MENU_VIEW.text(),
        true,
        &[&PredefinedMenuItem::fullscreen(
            app,
            Some(Msg::NATIVE_MAC_MENU_FULLSCREEN.text()),
        )?],
    )?;
    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        Msg::NATIVE_MAC_MENU_WINDOW.text(),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(Msg::NATIVE_MAC_MENU_MINIMIZE.text()))?,
            &PredefinedMenuItem::maximize(app, Some(Msg::NATIVE_MAC_MENU_MAXIMIZE.text()))?,
        ],
    )?;
    let help = Submenu::with_id_and_items(
        app,
        HELP_SUBMENU_ID,
        Msg::NATIVE_MAC_MENU_HELP.text(),
        true,
        &[
            &item(app, "guide", Msg::NATIVE_MAC_MENU_GUIDE)?,
            &item(app, "website", Msg::NATIVE_MAC_MENU_WEBSITE)?,
            &item(app, "github", Msg::NATIVE_MAC_MENU_GITHUB)?,
            &separator()?,
            &item(app, "issues", Msg::NATIVE_MAC_MENU_ISSUES)?,
            &item(app, "sponsor", Msg::NATIVE_MAC_MENU_SPONSOR)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &view, &window, &help])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_apps_own_items_reach_the_page() {
        assert_eq!(page_item("about"), Some(true));
        assert_eq!(page_item("checkUpdates"), Some(true));
        for id in LINK_ITEMS {
            assert_eq!(page_item(id), Some(false), "{id}");
        }
        assert_eq!(page_item("quit"), None);
        assert_eq!(page_item(""), None);
    }
}

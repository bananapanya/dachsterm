//! The macOS menu bar: Tauri's default without Close Window. Its Command+W closed the only window
//! and quit with every connection open, so the key now reaches the page, which closes a tab
//! (`appShortcuts.ts`). The web view relies on the Edit items for copy and paste, and Quit keeps
//! Command+Q. Windows has no menu bar, so this has no counterpart there.
use crate::ui_text::MessageKey as Msg;
use tauri::{
    AppHandle, Runtime,
    menu::{AboutMetadata, HELP_SUBMENU_ID, Menu, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID},
};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let info = app.package_info();
    let config = app.config();
    let about = AboutMetadata {
        name: Some(info.name.clone()),
        version: Some(info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };
    let separator = || PredefinedMenuItem::separator(app);
    let app_menu = Submenu::with_items(
        app,
        info.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(app, Some(Msg::NATIVE_MAC_MENU_ABOUT.text()), Some(about))?,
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
        &[],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &view, &window, &help])
}

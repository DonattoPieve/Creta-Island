mod audio;
mod cal;
mod chat;
mod clip;
mod convert;
mod dictation;
mod hook;
mod media;
mod night;
mod pipe;
mod sys;
mod window;

use tauri::{Emitter, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn shortcut(code: Code) -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), code)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_, _, _| {}))
        .plugin(tauri_plugin_drag::init()) // arrastar da bandeja para outros apps
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, sc, ev| {
                    let pressed = ev.state() == ShortcutState::Pressed;
                    if *sc == shortcut(Code::Numpad7) {
                        // Ditado: a interface decide se a função está ligada e chama `dictate`.
                        let _ = app.emit("dictation-key", pressed);
                    } else if pressed && *sc == shortcut(Code::KeyH) {
                        window::toggle_hidden(app);
                    } else if pressed && *sc == shortcut(Code::KeyC) {
                        let _ = app.emit("open", "chat");
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.set_focus();
                        }
                    } else if pressed && *sc == shortcut(Code::KeyP) {
                        let _ = app.emit("pomodoro-toggle", ());
                    }
                })
                .build(),
        )
        .manage(window::WinState::default())
        .manage(pipe::Pending::default())
        .invoke_handler(tauri::generate_handler![
            window::set_hit_rect,
            window::hide_island,
            sys::sys_stats,
            clip::clip_set,
            pipe::claude_decide,
            hook::hook_status,
            hook::hook_install,
            media::media_control,
            audio::audio_devices,
            audio::audio_set,
            night::night_get,
            night::night_set,
            media::media_seek,
            dictation::dictate,
            convert::convert,
            convert::tools_status,
            chat::chat,
            cal::ics_fetch,
            cal::open_url,
        ])
        .setup(|app| {
            // Cola a janela no topo central do monitor principal.
            let win = app.get_webview_window("main").unwrap();
            if let Some(m) = win.primary_monitor()? {
                let w = win.outer_size()?.width as i32;
                let x = m.position().x + (m.size().width as i32 - w) / 2;
                win.set_position(PhysicalPosition::new(x, m.position().y))?;
            }


            for code in [Code::Numpad7, Code::KeyH, Code::KeyC, Code::KeyP] {
                // Se outro programa já usa o atalho, a Creta segue sem ele.
                let _ = app.global_shortcut().register(shortcut(code));
            }

            let h = app.handle().clone();
            window::start(h.clone());
            pipe::start(h.clone());
            clip::start(h.clone());
            media::start(h);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar a Creta");
}

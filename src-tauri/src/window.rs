// Janela: clique atravessando, esconder em tela cheia/jogo e mostrar/esconder pelo atalho.
use std::sync::Mutex;
use std::thread::sleep;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows_sys::Win32::Foundation::{POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowLongW, GetWindowRect, GWL_STYLE, WS_CAPTION,
};

#[derive(Default)]
pub struct Inner {
    rect: (f64, f64, f64, f64), // área desenhada da ilha, em px CSS
    inside: bool,
    user_hidden: bool,
    fullscreen: bool,
}

#[derive(Default)]
pub struct WinState(pub Mutex<Inner>);

#[tauri::command]
pub fn set_hit_rect(x: f64, y: f64, w: f64, h: f64, state: tauri::State<WinState>) {
    state.0.lock().unwrap().rect = (x, y, w, h);
}

/// A ilha está escondida (atalho ou tela cheia)? Aí os pedidos do Claude vão direto para o terminal.
pub fn is_hidden(app: &AppHandle) -> bool {
    let st = app.state::<WinState>();
    let s = st.0.lock().unwrap();
    s.user_hidden || s.fullscreen
}

/// Botão X do painel: esconde a ilha (volta com Ctrl+Alt+H).
#[tauri::command]
pub fn hide_island(app: AppHandle) {
    toggle_hidden(&app);
}

pub fn toggle_hidden(app: &AppHandle) {
    let st = app.state::<WinState>();
    let mut s = st.0.lock().unwrap();
    s.user_hidden = !s.user_hidden;
    let vis = !s.user_hidden && !s.fullscreen;
    drop(s);
    if let Some(win) = app.get_webview_window("main") {
        set_visible(&win, vis);
    }
}

pub fn start(app: AppHandle) {
    // Mouse: só aceita cliques quando o cursor está em cima da ilha.
    let h = app.clone();
    std::thread::spawn(move || {
        let Some(win) = h.get_webview_window("main") else { return };
        let _ = win.set_ignore_cursor_events(true);
        loop {
            sleep(Duration::from_millis(40));
            // Tudo que fala com a janela vem antes de travar o estado: essas chamadas esperam a
            // thread principal, que pode estar esperando o mesmo estado em set_hit_rect.
            let (Ok(pos), Ok(scale)) = (win.outer_position(), win.scale_factor()) else { continue };
            let visible = win.is_visible().unwrap_or(true);
            let mut p = POINT { x: 0, y: 0 };
            if unsafe { GetCursorPos(&mut p) } == 0 {
                continue;
            }
            let state = h.state::<WinState>();
            let mut s = state.0.lock().unwrap();
            let (x, y, w, hh) = s.rect;
            let m = 4.0;
            let (cx, cy) = (p.x as f64, p.y as f64);
            let inside = visible
                && cx >= pos.x as f64 + (x - m) * scale
                && cx <= pos.x as f64 + (x + w + m) * scale
                && cy >= pos.y as f64 + (y - m) * scale
                && cy <= pos.y as f64 + (y + hh + m) * scale;
            if inside != s.inside {
                s.inside = inside;
                drop(s);
                let _ = win.set_ignore_cursor_events(!inside);
                #[cfg(windows)]
                if let Ok(hw) = win.hwnd() {
                    tool_window(hw.0 as _);
                }
                let _ = h.emit("pointer", inside);
            }
        }
    });

    // Tela cheia ou jogo: esconde a ilha.
    std::thread::spawn(move || {
        let Some(win) = app.get_webview_window("main") else { return };

        loop {
            sleep(Duration::from_secs(1));
            let fs = fullscreen_now();
            let state = app.state::<WinState>();
            let mut s = state.0.lock().unwrap();
            let changed = fs != s.fullscreen;
            s.fullscreen = fs;
            let vis = !s.user_hidden && !fs;
            drop(s);
            if changed {
                set_visible(&win, vis);
            } else if vis {
                keep_on_top(&win);
            }

        }
    });
}

fn set_visible(win: &WebviewWindow, vis: bool) {
    // No Windows, mostrar e esconder direto pela API: misturar com win.show()/hide() do Tauri
    // dessincroniza o estado interno dele e a ilha para de obedecer ao Ctrl+Alt+H.
    #[cfg(windows)]
    if let Ok(h) = win.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
        unsafe { ShowWindow(h.0 as _, if vis { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
        return;
    }
    let _ = if vis { win.show() } else { win.hide() };
}

/// O "Mostrar área de trabalho" (Win+D) esconde até janelas sempre no topo: traz a ilha de volta.
fn keep_on_top(win: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(h) = win.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, IsIconic, IsWindowVisible, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
        };
        let h = h.0 as _;
        tool_window(h);
        unsafe {
            if IsIconic(h) != 0 || IsWindowVisible(h) == 0 {
                ShowWindow(h, SW_SHOWNOACTIVATE);
            }
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
    }
    #[cfg(not(windows))]
    let _ = win;
}

/// Janela de ferramenta + sempre no topo: o Win+D não minimiza nem cobre.
/// O Tauri reescreve os estilos quando muda o clique atravessando, então isso é reaplicado sempre.
#[cfg(windows)]
fn tool_window(h: windows_sys::Win32::Foundation::HWND) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW};
    unsafe {
        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
        let want = (ex | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize);
        if want != ex {
            SetWindowLongPtrW(h, GWL_EXSTYLE, want);
        }
    }
}

fn fullscreen_now() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return false;
        }
        // Área de trabalho, barra de tarefas, Iniciar e Alt+Tab nunca contam como tela cheia.
        // (Com a área de trabalho na frente, o Windows responde "ocupado" abaixo: por isso vem antes.)
        let mut class = [0u16; 64];
        let n = GetClassNameW(fg, class.as_mut_ptr(), class.len() as i32);
        let class = String::from_utf16_lossy(&class[..n.max(0) as usize]);
        if matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "XamlExplorerHostIslandWindow" | "Windows.UI.Core.CoreWindow"
        ) {
            return false;
        }
        // 1) O próprio Windows diz que há um app em tela cheia (jogos D3D, apresentações).
        let mut st = 0;
        if SHQueryUserNotificationState(&mut st) == 0
            && (st == QUNS_BUSY || st == QUNS_RUNNING_D3D_FULL_SCREEN || st == QUNS_PRESENTATION_MODE)
        {
            return true;
        }
        // 2) A janela da frente, sem barra de título, cobre o monitor inteiro (tela cheia sem bordas, vídeos).
        if GetWindowLongW(fg, GWL_STYLE) as u32 & WS_CAPTION == WS_CAPTION {
            return false;
        }
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if GetWindowRect(fg, &mut r) == 0 {
            return false;
        }
        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(mon, &mut mi) == 0 {
            return false;
        }
        let m = mi.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}

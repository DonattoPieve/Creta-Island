// Histórico da área de transferência: avisa a interface quando um texto novo é copiado.
use std::ptr::null_mut;
use std::sync::OnceLock;
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use windows_sys::w;
use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
    OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};

const CF_UNICODETEXT: u32 = 13;

/// Gerenciadores de senha marcam a cópia como "não guardar"; sem respeitar isso, a senha ficaria no histórico.
/// Chamar com a área de transferência já aberta, para valer para a mesma cópia que será lida.
unsafe fn is_private() -> bool {
    static FORMATS: OnceLock<[u32; 3]> = OnceLock::new();
    let [exclude, ignore, can_include] = *FORMATS.get_or_init(|| unsafe {
        [
            RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")),
            RegisterClipboardFormatW(w!("Clipboard Viewer Ignore")),
            RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")),
        ]
    });
    unsafe {
        if IsClipboardFormatAvailable(exclude) != 0 || IsClipboardFormatAvailable(ignore) != 0 {
            return true;
        }
        if IsClipboardFormatAvailable(can_include) == 0 {
            return false;
        }
        // Na dúvida (valor ilegível ou curto), não guarda.
        let h = GetClipboardData(can_include);
        if h.is_null() || GlobalSize(h) < 4 {
            return true;
        }
        let p = GlobalLock(h) as *const u32;
        if p.is_null() {
            return true;
        }
        let v = *p;
        GlobalUnlock(h);
        v == 0
    }
}

/// Outro programa está com a área aberta: vale tentar de novo.
#[derive(Debug, PartialEq)]
struct Busy;

/// `Ok(None)`: nada a guardar (não é texto ou é privado).
fn read() -> Result<Option<String>, Busy> {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return Ok(None);
        }
        if OpenClipboard(null_mut()) == 0 {
            return Err(Busy);
        }
        if is_private() {
            CloseClipboard();
            return Ok(None);
        }
        let mut out = None;
        let h = GetClipboardData(CF_UNICODETEXT);
        if !h.is_null() {
            let p = GlobalLock(h) as *const u16;
            if !p.is_null() {
                let mut n = 0;
                while *p.add(n) != 0 {
                    n += 1;
                }
                out = Some(String::from_utf16_lossy(std::slice::from_raw_parts(p, n)));
                GlobalUnlock(h);
            }
        }
        CloseClipboard();
        Ok(out)
    }
}

/// Copia um texto do histórico de volta para a área de transferência.
#[tauri::command]
pub fn clip_set(text: String) -> bool {
    let w: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe {
        let h = GlobalAlloc(GMEM_MOVEABLE, w.len() * 2);
        if h.is_null() {
            return false;
        }
        let p = GlobalLock(h) as *mut u16;
        if p.is_null() {
            return false;
        }
        std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
        GlobalUnlock(h);
        if OpenClipboard(null_mut()) == 0 {
            return false;
        }
        EmptyClipboard();
        let ok = !SetClipboardData(CF_UNICODETEXT, h).is_null();
        CloseClipboard();
        ok
    }
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut seq = unsafe { GetClipboardSequenceNumber() };
        loop {
            std::thread::sleep(Duration::from_millis(500));
            let n = unsafe { GetClipboardSequenceNumber() };
            if n != seq {
                let Ok(text) = read() else { continue }; // ocupada: seq fica como está e o próximo tique tenta de novo
                seq = n;
                if let Some(t) = text.filter(|t| !t.trim().is_empty()) {
                    let _ = app.emit("clip", t);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::c_void;
    use windows_sys::Win32::System::DataExchange::CountClipboardFormats;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreateWindowStationW(name: *const u16, flags: u32, access: u32, sa: *const c_void) -> *mut c_void;
        fn SetProcessWindowStation(h: *mut c_void) -> i32;
        fn GetProcessWindowStation() -> *mut c_void;
        fn CreateDesktopW(name: *const u16, dev: *const u16, mode: *const c_void, flags: u32, access: u32, sa: *const c_void) -> *mut c_void;
        fn SetThreadDesktop(h: *mut c_void) -> i32;
    }

    /// Cada window station tem a sua área de transferência: o teste nunca toca na do usuário.
    /// Não volta para a original de propósito, para nenhuma escrita escapar se o teste falhar no meio.
    fn isolate() {
        unsafe {
            let real = GetProcessWindowStation();
            let h = CreateWindowStationW(std::ptr::null(), 0, 0x37F, std::ptr::null()); // WINSTA_ALL_ACCESS
            assert!(!h.is_null() && h != real, "sem window station própria");
            assert!(SetProcessWindowStation(h) != 0 && GetProcessWindowStation() == h, "não isolou");
        }
    }

    /// Janela invisível na window station isolada (chamar depois de `isolate`): só uma janela dona barra as outras aberturas.
    fn window() -> *mut c_void {
        use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, HWND_MESSAGE};
        unsafe {
            let d = CreateDesktopW(w!("creta-teste"), std::ptr::null(), std::ptr::null(), 0, 0x1FF, std::ptr::null());
            assert!(!d.is_null() && SetThreadDesktop(d) != 0, "sem desktop próprio");
            let h = CreateWindowExW(0, w!("STATIC"), w!(""), 0, 0, 0, 0, 0, HWND_MESSAGE, null_mut(), null_mut(), std::ptr::null());
            assert!(!h.is_null(), "sem janela");
            h
        }
    }

    /// Copia "x" e, na mesma cópia, a marca.
    fn copy(mark: Option<(*const u16, &[u8])>) {
        assert!(clip_set("x".into()));
        let Some((name, data)) = mark else { return };
        unsafe {
            let h = GlobalAlloc(GMEM_MOVEABLE, data.len());
            std::ptr::copy_nonoverlapping(data.as_ptr(), GlobalLock(h) as *mut u8, data.len());
            GlobalUnlock(h);
            assert_ne!(OpenClipboard(null_mut()), 0);
            let ok = !SetClipboardData(RegisterClipboardFormatW(name), h).is_null();
            CloseClipboard();
            assert!(ok && CountClipboardFormats() >= 2);
        }
    }

    #[test]
    fn copia_marcada_como_privada_nao_e_lida() {
        isolate();
        let can = w!("CanIncludeInClipboardHistory");
        let casos: [(&str, *const u16, &[u8], bool); 6] = [
            ("Exclude", w!("ExcludeClipboardContentFromMonitorProcessing"), &[0], false),
            ("Ignore", w!("Clipboard Viewer Ignore"), &[0], false),
            ("CanInclude = 1", can, &[1, 0, 0, 0], true),
            ("CanInclude = 0", can, &[0, 0, 0, 0], false),
            ("CanInclude curto", can, &[1, 0], false),
            ("CanInclude = 256", can, &[0, 1, 0, 0], true), // lê os 4 bytes, não só o primeiro
        ];
        for (nome, marca, dados, lido) in casos {
            copy(Some((marca, dados)));
            assert_eq!(read().unwrap().is_some(), lido, "{nome}");
            // Sem janela dona, o Windows deixa abrir de novo; só o fechar acusa que ficou aberta.
            assert_eq!(unsafe { CloseClipboard() }, 0, "área ficou aberta depois de {nome}");
            copy(None);
            assert_eq!(read(), Ok(Some("x".into())), "texto comum depois de {nome}");
        }
        // Aberta por uma janela: ocupada, e não "nada a guardar"; ao liberar, a mesma cópia é lida.
        let dona = window();
        assert_ne!(unsafe { OpenClipboard(dona) }, 0);
        assert_eq!(read(), Err(Busy));
        assert_ne!(unsafe { CloseClipboard() }, 0);
        assert_eq!(read(), Ok(Some("x".into())), "depois de liberar");
    }
}

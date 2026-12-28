// Ditado: aperta Win+H, a digitação por voz do próprio Windows.
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_LWIN, VK_MENU,
};

fn key(vk: u16, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 },
        },
    }
}

/// Liga ou desliga a digitação por voz (Win+H alterna).
#[tauri::command]
pub fn dictate() {
    const H: u16 = 0x48;
    // Solta Ctrl e Alt do atalho, senão o Windows recebe Ctrl+Alt+Win+H.
    let inputs = [
        key(VK_CONTROL, true),
        key(VK_MENU, true),
        key(VK_LWIN, false),
        key(H, false),
        key(H, true),
        key(VK_LWIN, true),
    ];
    unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32) };
}

// Aprovação do Claude: o creta-hook.exe se conecta neste named pipe, manda o pedido
// e espera uma linha {"allow": true|false}. Sem resposta, o pedido volta para o terminal.
use std::collections::HashMap;
use std::ptr::null_mut;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{
    FlushFileBuffers, ReadFile, WriteFile, FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PeekNamedPipe, PIPE_READMODE_BYTE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};

const TIMEOUT_S: u64 = 120;

#[derive(Default)]
pub struct Pending(Mutex<(u64, HashMap<u64, Sender<bool>>)>);

/// allow: Some(true) aprova, Some(false) nega, None devolve para o terminal.
#[tauri::command]
pub fn claude_decide(id: u64, allow: Option<bool>, pending: tauri::State<Pending>) {
    let tx = pending.0.lock().unwrap().1.remove(&id);
    if let (Some(tx), Some(a)) = (tx, allow) {
        let _ = tx.send(a);
    }
}

pub fn pipe_name() -> String {
    format!(r"\\.\pipe\creta-{}", std::env::var("USERNAME").unwrap_or_default())
}

struct H(HANDLE);
unsafe impl Send for H {}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let name: Vec<u16> = pipe_name().encode_utf16().chain([0]).collect();
        // Só na primeira instância: falha se outro programa já criou um pipe com o nosso nome.
        let mut first = FILE_FLAG_FIRST_PIPE_INSTANCE;
        loop {
            let h = unsafe {
                CreateNamedPipeW(
                    name.as_ptr(),
                    PIPE_ACCESS_DUPLEX | first,
                    PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                    PIPE_UNLIMITED_INSTANCES,
                    65536,
                    65536,
                    0,
                    null_mut(),
                )
            };
            if h == INVALID_HANDLE_VALUE {
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            first = 0;
            // Retorna 0 também quando o cliente já estava conectado; nos dois casos seguimos.
            unsafe { ConnectNamedPipe(h, null_mut()) };
            let (app, h) = (app.clone(), H(h));
            std::thread::spawn(move || {
                let h = h;
                serve(&app, h.0);
                unsafe {
                    DisconnectNamedPipe(h.0);
                    CloseHandle(h.0);
                }
            });
        }
    });
}

fn serve(app: &AppHandle, h: HANDLE) {
    let Some(req) = read_line(h).and_then(|l| serde_json::from_str::<Value>(&l).ok()) else { return };
    if crate::window::is_hidden(app) {
        eprintln!("[creta] ilha escondida: pedido do Claude vai para o terminal");
        return; // ninguém está vendo a ilha: o Claude pergunta no terminal
    }

    let (tx, rx) = channel();
    let id = {
        let pending = app.state::<Pending>();
        let mut p = pending.0.lock().unwrap();
        p.0 += 1;
        let id = p.0;
        p.1.insert(id, tx);
        id
    };
    eprintln!("[creta] pedido do Claude #{id}: {}", req["tool_name"]);
    let _ = app.emit(
        "claude-request",
        json!({ "id": id, "tool": req["tool_name"], "input": req["tool_input"], "cwd": req["cwd"] }),
    );

    // Espera o clique, mas desiste se o hook desconectar (respondeu no terminal, Ctrl+C...).
    let mut answer = None;
    for _ in 0..TIMEOUT_S {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(a) => {
                answer = Some(a);
                break;
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                let alive = unsafe { PeekNamedPipe(h, null_mut(), 0, null_mut(), null_mut(), null_mut()) } != 0;
                if !alive {
                    break;
                }
            }
        }
    }
    app.state::<Pending>().0.lock().unwrap().1.remove(&id);
    let _ = app.emit("claude-done", id);

    if let Some(a) = answer {
        let line = format!("{}\n", json!({ "allow": a }));
        let mut n = 0;
        unsafe {
            WriteFile(h, line.as_ptr(), line.len() as u32, &mut n, null_mut());
            FlushFileBuffers(h);
        }
    }
}

fn read_line(h: HANDLE) -> Option<String> {
    let mut out = Vec::new();
    let mut buf = [0u8; 4096];
    while !out.contains(&b'\n') && out.len() < 1 << 20 {
        let mut n = 0;
        let ok = unsafe { ReadFile(h, buf.as_mut_ptr(), buf.len() as u32, &mut n, null_mut()) };
        if ok == 0 || n == 0 {
            break;
        }
        out.extend_from_slice(&buf[..n as usize]);
    }
    let line = String::from_utf8_lossy(&out);
    let line = line.lines().next()?.trim().to_string();
    (!line.is_empty()).then_some(line)
}

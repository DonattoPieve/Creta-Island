use std::process::Command;

fn hidden(c: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// Baixa o .ics da agenda. O curl já vem no Windows 10/11; feito aqui porque o Google não manda CORS.
#[tauri::command]
pub async fn ics_fetch(url: String) -> Result<String, String> {
    let url = url.trim().replacen("webcal://", "https://", 1);
    if !url.starts_with("https://") {
        return Err("O link precisa começar com https://".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let out = hidden(Command::new("curl").args(["-fsSL", "--max-time", "20", &url]))
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!("Não consegui baixar a agenda: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        String::from_utf8(out.stdout).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Abre um link https no navegador padrão (sem passar pelo cmd, então & no link não quebra).
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("link inválido".into());
    }
    hidden(Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

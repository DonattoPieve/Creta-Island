// Chat com IA: usa o `claude -p` do Claude Code instalado (o seu plano).
// Com ferramentas ligadas, roda na Área de Trabalho e cada ação passa pelo creta-hook (hook PreToolUse),
// que pede aprovação na ilha. Sem resposta, a ação é negada.
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub struct Reply {
    text: String,
    session: Option<String>,
}

#[tauri::command]
pub async fn chat(prompt: String, session: Option<String>, tools: bool) -> Result<Reply, String> {
    tauri::async_runtime::spawn_blocking(move || ask(&prompt, session.as_deref(), tools))
        .await
        .map_err(|e| e.to_string())?
}

fn ask(prompt: &str, session: Option<&str>, tools: bool) -> Result<Reply, String> {
    // `claude` é um .cmd no Windows, então passa pelo cmd. A pergunta vai pela entrada padrão.
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", "claude"]);
        c
    } else {
        Command::new("claude")
    };
    cmd.args(["-p", "--output-format", "json"]);
    if tools {
        cmd.arg("--settings").arg(chat_settings()?);
    } else {
        cmd.args(["--tools", ""]);
    }
    if let Some(id) = session {
        cmd.args(["--resume", id]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let home = PathBuf::from(std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_else(|_| ".".into()));
    let desktop = home.join("Desktop");
    let mut child = cmd
        .current_dir(if desktop.is_dir() { desktop } else { home })
        .env("CRETA_CHAT", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "Não achei o Claude Code (comando `claude`).".to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;

    let v: Value = serde_json::from_slice(&out.stdout).map_err(|_| {
        let err = String::from_utf8_lossy(&out.stderr);
        if err.trim().is_empty() { "O Claude Code não respondeu.".to_string() } else { err.trim().to_string() }
    })?;
    if v["is_error"].as_bool() == Some(true) {
        return Err(v["result"].as_str().unwrap_or("Erro no Claude Code.").to_string());
    }
    Ok(Reply {
        text: v["result"].as_str().unwrap_or_default().to_string(),
        session: v["session_id"].as_str().map(String::from),
    })
}

/// Settings extras só para o chat: um hook PreToolUse nas ferramentas que mexem no PC.
fn chat_settings() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let hook = exe.with_file_name(if cfg!(windows) { "creta-hook.exe" } else { "creta-hook" });
    if !hook.exists() {
        return Err(format!("Não achei {}. Rode `cargo build --bin creta-hook` em src-tauri.", hook.display()));
    }
    let settings = serde_json::json!({
        "hooks": { "PreToolUse": [{
            "matcher": "Bash|Write|Edit|MultiEdit|NotebookEdit|WebFetch|WebSearch",
            "hooks": [{ "type": "command", "command": format!("\"{}\"", hook.display()), "timeout": 130 }]
        }]}
    });
    let path = std::env::temp_dir().join("creta-chat-settings.json");
    std::fs::write(&path, settings.to_string()).map_err(|e| e.to_string())?;
    Ok(path)
}

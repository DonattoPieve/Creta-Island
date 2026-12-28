// Instala ou remove o creta-hook.exe no ~/.claude/settings.json, sem mexer nos outros hooks.
use std::path::PathBuf;

use serde_json::{json, Value};

fn settings_path() -> PathBuf {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).unwrap_or_default();
    PathBuf::from(home).join(".claude").join("settings.json")
}

fn hook_exe() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = if cfg!(windows) { "creta-hook.exe" } else { "creta-hook" };
    Ok(exe.with_file_name(name))
}

fn is_ours(entry: &Value) -> bool {
    entry["hooks"]
        .as_array()
        .is_some_and(|hs| hs.iter().any(|h| h["command"].as_str().is_some_and(|c| c.contains("creta-hook"))))
}

#[tauri::command]
pub fn hook_status() -> bool {
    std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["hooks"]["PermissionRequest"].as_array().map(|a| a.iter().any(is_ours)))
        .unwrap_or(false)
}

#[tauri::command]
pub fn hook_install(install: bool) -> Result<bool, String> {
    let path = settings_path();
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| "{}".into());
    let mut v: Value = serde_json::from_str(&text).map_err(|e| format!("settings.json inválido: {e}"))?;

    // Cópia de segurança, uma vez só.
    let bak = path.with_extension("json.creta-bak");
    if path.exists() && !bak.exists() {
        let _ = std::fs::copy(&path, &bak);
    }

    if !v["hooks"].is_object() {
        v["hooks"] = json!({});
    }
    let list = v["hooks"]["PermissionRequest"].as_array().cloned().unwrap_or_default();
    let mut list: Vec<Value> = list.into_iter().filter(|e| !is_ours(e)).collect();

    if install {
        let exe = hook_exe()?;
        if !exe.exists() {
            return Err(format!(
                "Não achei {}. Rode `cargo build --bin creta-hook` dentro de src-tauri.",
                exe.display()
            ));
        }
        list.push(json!({
            "matcher": "*",
            "hooks": [{ "type": "command", "command": format!("\"{}\"", exe.display()), "timeout": 130 }]
        }));
    }
    v["hooks"]["PermissionRequest"] = Value::Array(list);

    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let out = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
    std::fs::write(&path, out).map_err(|e| e.to_string())?;
    Ok(install)
}

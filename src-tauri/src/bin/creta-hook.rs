// Hook PermissionRequest do Claude Code: repassa o pedido para a Creta e espera o clique.
// Em qualquer falha não escreve nada, e o Claude Code mostra a pergunta no terminal como sempre.
use std::io::{BufRead, BufReader, Write};

use serde_json::{json, Value};

/// Anota cada passo em %TEMP%\creta-hook.log, para descobrir onde algo travou.
fn log(msg: &str) {
    let path = std::env::temp_dir().join("creta-hook.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
        let _ = writeln!(f, "{t} {msg}");
    }
}

fn main() {
    // Dois usos: PermissionRequest no Claude Code normal, e PreToolUse no chat da Creta (CRETA_CHAT).
    let chat = std::env::var_os("CRETA_CHAT").is_some();
    // Nunca segura o Claude Code mais que isso, aconteça o que acontecer.
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(125));
        log("tempo esgotado");
        std::process::exit(0);
    });

    log("início");
    // Lê o primeiro JSON da entrada sem esperar ela fechar.
    let Some(Ok(req)) = serde_json::Deserializer::from_reader(std::io::stdin()).into_iter::<Value>().next() else {
        log("entrada inválida");
        return;
    };
    let pre = req["hook_event_name"] == "PreToolUse";
    if chat != pre {
        return; // no chat só o PreToolUse conta; fora dele, só o PermissionRequest
    }
    log(&format!("pedido: {}", req["tool_name"]));

    let name = format!(r"\\.\pipe\creta-{}", std::env::var("USERNAME").unwrap_or_default());
    // O pipe pode estar ocupado por um instante entre duas conexões: tenta algumas vezes.
    let mut pipe = None;
    for _ in 0..10 {
        match std::fs::OpenOptions::new().read(true).write(true).open(&name) {
            Ok(p) => {
                pipe = Some(p);
                break;
            }
            Err(e) if e.raw_os_error() == Some(231) => std::thread::sleep(std::time::Duration::from_millis(100)), // ocupado
            Err(e) => {
                log(&format!("Creta não está aberta ({e})"));
                return;
            }
        }
    }
    let Some(mut pipe) = pipe else { return };
    if writeln!(pipe, "{req}").is_err() {
        log("falha ao enviar");
        return;
    }
    log("enviado, esperando o clique");

    let mut line = String::new();
    if BufReader::new(pipe).read_line(&mut line).is_err() {
        log("falha ao ler resposta");
        return;
    }
    let Ok(ans) = serde_json::from_str::<Value>(&line) else {
        log("sem resposta: volta para o terminal");
        return;
    };

    let allow = ans["allow"].as_bool() == Some(true);
    log(if allow { "aprovado" } else { "negado" });
    let out = if pre {
        json!({ "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": if allow { "allow" } else { "deny" },
            "permissionDecisionReason": if allow { "Aprovado na Creta" } else { "Negado pela Creta" }
        }})
    } else {
        let decision = if allow {
            json!({ "behavior": "allow" })
        } else {
            json!({ "behavior": "deny", "message": "Negado pela Creta" })
        };
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } })
    };
    println!("{out}");
}

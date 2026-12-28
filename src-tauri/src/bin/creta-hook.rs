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

/// Abre o pipe sem deixar o servidor se passar por nós (ele só pode ver quem somos).
#[cfg(windows)]
fn open_pipe(name: &str) -> std::io::Result<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::SECURITY_IDENTIFICATION;
    std::fs::OpenOptions::new().read(true).write(true).security_qos_flags(SECURITY_IDENTIFICATION).open(name)
}

#[cfg(not(windows))]
fn open_pipe(_: &str) -> std::io::Result<std::fs::File> {
    Err(std::io::ErrorKind::Unsupported.into())
}

/// O dono do pipe é o usuário atual? Outro usuário do PC pode ter criado um com o mesmo nome.
/// Creta aberta como administrador pode ter dono "Administradores": dá falso, e o pedido fica no terminal.
#[cfg(windows)]
fn owner_is_me(pipe: &std::fs::File) -> bool {
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree};
    use windows_sys::Win32::Security::Authorization::{GetSecurityInfo, SE_KERNEL_OBJECT};
    use windows_sys::Win32::Security::{
        EqualSid, GetTokenInformation, OWNER_SECURITY_INFORMATION, TOKEN_QUERY, TOKEN_USER, TokenUser,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let (mut token, mut owner, mut sd) = (null_mut(), null_mut(), null_mut());
    let mut user = [0u64; 16]; // TOKEN_USER + o maior SID (84 bytes), alinhado
    let mut n = 0;
    unsafe {
        let same = OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) != 0
            && GetTokenInformation(token, TokenUser, user.as_mut_ptr().cast(), size_of_val(&user) as u32, &mut n) != 0
            && GetSecurityInfo(
                pipe.as_raw_handle(),
                SE_KERNEL_OBJECT,
                OWNER_SECURITY_INFORMATION,
                &mut owner,
                null_mut(),
                null_mut(),
                null_mut(),
                &mut sd,
            ) == 0
            && !owner.is_null()
            && EqualSid(owner, (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid) != 0;
        LocalFree(sd); // aceita nulo
        if !token.is_null() {
            CloseHandle(token);
        }
        same
    }
}

#[cfg(not(windows))]
fn owner_is_me(_: &std::fs::File) -> bool {
    false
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
        match open_pipe(&name) {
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
    // Antes de enviar qualquer coisa: o pedido pode ter conteúdo privado, e a resposta aprova comandos.
    if !owner_is_me(&pipe) {
        log("o pipe não é deste usuário: volta para o terminal");
        return;
    }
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

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows_sys::Win32::System::Pipes::CreateNamedPipeW;

    // Num terminal elevado o dono pode ser "Administradores" e este teste falha (ver owner_is_me).
    #[test]
    fn pipe_do_proprio_usuario_passa() {
        let name = format!(r"\\.\pipe\creta-teste-{}", std::process::id());
        let wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
        let h = unsafe { CreateNamedPipeW(wide.as_ptr(), PIPE_ACCESS_DUPLEX, 0, 1, 0, 0, 0, null_mut()) };
        assert_ne!(h, INVALID_HANDLE_VALUE);
        assert!(owner_is_me(&open_pipe(&name).unwrap()));
        unsafe { CloseHandle(h) };
    }

    #[test]
    fn objeto_de_outro_dono_nao_passa() {
        // Arquivo do sistema (dono TrustedInstaller) no lugar de um pipe de outro usuário.
        let dll = std::env::var("SystemRoot").unwrap() + r"\System32\ntdll.dll";
        assert!(!owner_is_me(&std::fs::File::open(dll).unwrap()));
    }
}

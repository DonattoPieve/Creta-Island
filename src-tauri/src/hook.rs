// Instala ou remove o creta-hook.exe no ~/.claude/settings.json, sem mexer nos outros hooks.
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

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

fn is_creta(hook: &Value) -> bool {
    hook["command"].as_str().is_some_and(|c| c.contains("creta-hook"))
}

fn is_ours(entry: &Value) -> bool {
    entry["hooks"].as_array().is_some_and(|hs| hs.iter().any(is_creta))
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
    let exe = if install { Some(hook_exe()?) } else { None };
    if let Some(exe) = exe.as_ref().filter(|e| !e.exists()) {
        return Err(format!(
            "Não achei {}. Rode `cargo build --bin creta-hook` dentro de src-tauri.",
            exe.display()
        ));
    }
    update(&settings_path(), exe.as_deref())?;
    Ok(install)
}

/// Põe (`Some(exe)`) ou tira (`None`) o nosso hook. Na dúvida devolve erro sem gravar: o arquivo é do usuário.
fn update(path: &Path, exe: Option<&Path>) -> Result<(), String> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == ErrorKind::NotFound && exe.is_none() => return Ok(()), // nada para remover
        Err(e) if e.kind() == ErrorKind::NotFound => "{}".into(),
        Err(e) => return Err(format!("Não consegui ler o settings.json, nada foi alterado: {e}")),
    };
    let mut v: Value = serde_json::from_str(&text).map_err(|e| format!("settings.json inválido: {e}"))?;

    let root = v.as_object_mut().ok_or("settings.json inválido: a raiz não é um objeto")?;
    let hooks = root.entry("hooks").or_insert_with(|| json!({}));
    let hooks = hooks.as_object_mut().ok_or("settings.json inválido: \"hooks\" não é um objeto")?;
    let list = hooks.entry("PermissionRequest").or_insert_with(|| json!([]));
    let list = list.as_array_mut().ok_or("settings.json inválido: \"PermissionRequest\" não é uma lista")?;

    // O usuário pode ter juntado outro hook na mesma entrada: ela só sai se ficou vazia por nossa causa.
    list.retain_mut(|e| {
        let Some(hs) = e.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
        let before = hs.len();
        hs.retain(|h| !is_creta(h));
        hs.len() == before || !hs.is_empty()
    });
    if let Some(exe) = exe {
        list.push(json!({
            "matcher": "*",
            "hooks": [{ "type": "command", "command": format!("\"{}\"", exe.display()), "timeout": 130 }]
        }));
    }
    let out = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;

    // Cópia de segurança, uma vez só.
    let bak = path.with_extension("json.creta-bak");
    if path.exists() && !bak.exists() {
        std::fs::copy(path, &bak).map_err(|e| format!("Não consegui fazer a cópia de segurança, nada foi alterado: {e}"))?;
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }

    // Se for link simbólico, grava no arquivo apontado (o rename trocaria o link por um arquivo comum).
    let real = match path.canonicalize() {
        Ok(p) => p,
        Err(e) if e.kind() == ErrorKind::NotFound && !path.is_symlink() => path.into(),
        Err(e) => return Err(format!("Não consegui localizar o settings.json: {e}")),
    };
    // Temporário + rename: uma queda no meio não deixa o arquivo pela metade.
    let tmp = real.with_extension("json.creta-tmp");
    std::fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(out.as_bytes()).and_then(|_| f.sync_all()))
        .and_then(|_| std::fs::rename(&tmp, &real))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("Não consegui gravar o settings.json: {e}")
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str = r"C:\x\creta-hook.exe";

    /// Pasta temporária própria de cada teste, nunca o ~/.claude real.
    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Self {
            let d = std::env::temp_dir().join(format!("creta-teste-{}-{name}", std::process::id()));
            std::fs::create_dir_all(&d).unwrap();
            Dir(d)
        }
        fn file(&self) -> PathBuf {
            self.0.join("settings.json")
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn read(p: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(p).unwrap()).unwrap()
    }

    #[test]
    fn arquivo_ausente_e_criado() {
        let d = Dir::new("ausente");
        let p = d.0.join(".claude").join("settings.json"); // a pasta também não existe
        update(&p, None).unwrap();
        assert!(!p.parent().unwrap().exists()); // remover não cria nada
        update(&p, Some(Path::new(EXE))).unwrap();
        assert_eq!(read(&p)["hooks"]["PermissionRequest"][0]["hooks"][0]["command"], format!("\"{EXE}\""));
        assert_eq!(std::fs::read_dir(p.parent().unwrap()).unwrap().count(), 1); // sem cópia nem temporário
    }

    #[test]
    fn instala_e_remove_so_o_nosso() {
        let d = Dir::new("preserva");
        let p = d.file();
        let orig = json!({
            "model": "opus",
            "hooks": {
                "Stop": [{ "hooks": [{ "type": "command", "command": "som" }] }],
                "PermissionRequest": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "outro" }] }]
            }
        });
        let bytes = orig.to_string();
        std::fs::write(&p, &bytes).unwrap();

        update(&p, Some(Path::new(EXE))).unwrap();
        update(&p, Some(Path::new(EXE))).unwrap(); // de novo não duplica
        let v = read(&p);
        let list = v["hooks"]["PermissionRequest"].as_array().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0], orig["hooks"]["PermissionRequest"][0]);
        assert!(is_ours(&list[1]));

        update(&p, None).unwrap();
        // Compara o texto, não o Value: a ordem das chaves do usuário também tem que ficar.
        assert_eq!(std::fs::read_to_string(&p).unwrap(), serde_json::to_string_pretty(&orig).unwrap());
        assert!(bytes.starts_with("{\"model\"")); // fora da ordem alfabética, senão o teste não prova nada
        // A cópia é a do estado original, não a da última gravação.
        assert_eq!(std::fs::read_to_string(d.0.join("settings.json.creta-bak")).unwrap(), bytes);
        assert_eq!(std::fs::read_dir(&d.0).unwrap().count(), 2); // sem temporário esquecido
    }

    #[test]
    fn outro_hook_na_mesma_entrada_sobrevive() {
        let d = Dir::new("junto");
        let p = d.file();
        let cmd = |c: &str| json!({ "type": "command", "command": c });
        let entry = |hooks: Value| json!({ "matcher": "*", "hooks": hooks });
        let orig = json!({ "hooks": { "PermissionRequest": [
            entry(json!([cmd("a"), cmd(EXE), cmd("b")])),
            entry(json!([])), // já estava vazia: não é nossa para tirar
            entry(json!([cmd("c")])),
        ] } });
        let limpo = [entry(json!([cmd("a"), cmd("b")])), entry(json!([])), entry(json!([cmd("c")]))];

        std::fs::write(&p, orig.to_string()).unwrap();
        update(&p, Some(Path::new(EXE))).unwrap();
        let v = read(&p);
        let list = v["hooks"]["PermissionRequest"].as_array().unwrap();
        assert_eq!(list[..3], limpo);
        assert!(list.len() == 4 && is_ours(&list[3]));

        std::fs::write(&p, orig.to_string()).unwrap(); // remover direto do estado misturado
        update(&p, None).unwrap();
        assert_eq!(read(&p)["hooks"]["PermissionRequest"], json!(limpo));
    }

    #[test]
    fn conteudo_inesperado_fica_intacto() {
        let d = Dir::new("invalido");
        let p = d.file();
        let casos: [&[u8]; 6] = [
            b"{\"a\":\"\xff\"}", // UTF-8 inválido
            b"{ quebrado",
            b"[1]",
            b"null",
            b"{\"hooks\":[1]}",
            b"{\"hooks\":{\"PermissionRequest\":{\"a\":1}}}",
        ];
        for c in casos {
            std::fs::write(&p, c).unwrap();
            assert!(update(&p, Some(Path::new(EXE))).is_err());
            assert_eq!(std::fs::read(&p).unwrap(), c);
        }
    }

    #[test]
    fn sem_copia_de_seguranca_nao_grava() {
        let d = Dir::new("copia");
        // O nome cabe no limite de 255, mas o da cópia não: a cópia falha.
        let p = d.0.join(format!("{}.json", "a".repeat(245)));
        std::fs::write(&p, "{}").unwrap();
        assert!(update(&p, Some(Path::new(EXE))).unwrap_err().contains("cópia de segurança"));
        assert_eq!(std::fs::read(&p).unwrap(), b"{}");
    }

    #[cfg(windows)]
    #[test]
    fn arquivo_travado_fica_intacto() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = Dir::new("travado");
        let p = d.file();
        std::fs::write(&p, "{\"a\":1}").unwrap();
        let trava = std::fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap();
        assert!(update(&p, Some(Path::new(EXE))).is_err());
        drop(trava);
        assert_eq!(std::fs::read(&p).unwrap(), b"{\"a\":1}");
    }

    #[cfg(windows)]
    #[test]
    fn link_simbolico_continua_link() {
        let d = Dir::new("link");
        let (p, alvo) = (d.file(), d.0.join("alvo.json"));
        std::fs::write(&alvo, "{}").unwrap();
        // Criar link exige o modo desenvolvedor do Windows (ou admin).
        if let Err(e) = std::os::windows::fs::symlink_file(&alvo, &p) {
            eprintln!("teste do link pulado: {e}");
            return;
        }
        update(&p, Some(Path::new(EXE))).unwrap();
        assert!(p.is_symlink());
        assert!(is_ours(&read(&alvo)["hooks"]["PermissionRequest"][0]));
    }
}

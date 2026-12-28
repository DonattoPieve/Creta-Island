// Conversor de documentos: PDF, Word (.docx), TXT e MD, com Pandoc, LibreOffice e pdftotext.
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[allow(unused_mut)]
fn hidden(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

fn soffice() -> String {
    let default = r"C:\Program Files\LibreOffice\program\soffice.exe";
    if Path::new(default).exists() { default.into() } else { "soffice".into() }
}

/// Acha o .exe mesmo fora do PATH: o winget põe o Pandoc no AppData e o Poppler numa pasta
/// de pacotes que não entra no PATH, e um terminal aberto antes da instalação tem o PATH velho.
fn bin(prog: &str) -> String {
    if found(prog) {
        return prog.into();
    }
    let env = |k: &str| PathBuf::from(std::env::var(k).unwrap_or_default());
    let exe = format!("{prog}.exe");
    let local = env("LOCALAPPDATA");
    let mut dirs = vec![
        local.join("Pandoc"),
        env("ProgramFiles").join("Pandoc"),
        local.join(r"Microsoft\WinGet\Links"),
    ];
    // Poppler: ...\WinGet\Packages\oschwartz10612.Poppler_...\poppler-XX\Library\bin
    for pkg in std::fs::read_dir(local.join(r"Microsoft\WinGet\Packages")).into_iter().flatten().flatten() {
        if pkg.file_name().to_string_lossy().starts_with("oschwartz10612.Poppler") {
            for v in std::fs::read_dir(pkg.path()).into_iter().flatten().flatten() {
                dirs.push(v.path().join(r"Library\bin"));
            }
        }
    }
    dirs.into_iter()
        .map(|d| d.join(&exe))
        .find(|p| p.exists())
        .map_or(prog.into(), |p| p.to_string_lossy().into_owned())
}

/// Procura o programa sem executar (o LibreOffice abre uma janela até com --version).
fn found(prog: &str) -> bool {
    if Path::new(prog).exists() {
        return true;
    }
    let finder = if cfg!(windows) { "where" } else { "which" };
    hidden(Command::new(finder)).arg(prog).output().is_ok_and(|o| o.status.success())
}

#[derive(Serialize)]
pub struct Tools {
    pandoc: bool,
    soffice: bool,
    pdftotext: bool,
}

#[tauri::command]
pub async fn tools_status() -> Tools {
    tauri::async_runtime::spawn_blocking(|| Tools {
        pandoc: found(&bin("pandoc")),
        soffice: found(&soffice()),
        pdftotext: found(&bin("pdftotext")),
    })
    .await
    .unwrap_or(Tools { pandoc: false, soffice: false, pdftotext: false })
}

#[tauri::command]
pub async fn convert(path: String, to: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_convert(Path::new(&path), &to))
        .await
        .map_err(|e| e.to_string())?
}

fn run(mut cmd: Command, tool: &str) -> Result<(), String> {
    let out = cmd.output().map_err(|_| format!("{tool} não encontrado. Veja Ajustes › Conversor."))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("{tool} falhou: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

fn pandoc(src: &Path, args: &[&str], out: &Path) -> Result<(), String> {
    let mut c = hidden(Command::new(bin("pandoc")));
    c.arg(src).args(args).arg("-o").arg(out);
    run(c, "Pandoc")
}

/// LibreOffice só escolhe a pasta de saída: converte numa pasta temporária e move.
fn office(src: &Path, fmt: &str, out: &Path, pdf_import: bool) -> Result<(), String> {
    let tmp = temp_dir();
    let mut c = hidden(Command::new(soffice()));
    c.arg("--headless");
    if pdf_import {
        c.arg("--infilter=writer_pdf_import");
    }
    c.args(["--convert-to", fmt, "--outdir"]).arg(&tmp).arg(src);
    run(c, "LibreOffice")?;
    let made = tmp.join(src.file_stem().unwrap_or_default()).with_extension(fmt);
    std::fs::copy(&made, out).map_err(|e| format!("LibreOffice não gerou o arquivo: {e}"))?;
    let _ = std::fs::remove_dir_all(&tmp);
    Ok(())
}

fn temp_dir() -> PathBuf {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let d = std::env::temp_dir().join(format!("creta-{n}"));
    let _ = std::fs::create_dir_all(&d);
    d
}

/// relatorio.pdf, ou relatorio (1).pdf se já existir: nunca sobrescreve.
fn free_path(src: &Path, ext: &str) -> PathBuf {
    let dir = src.parent().unwrap_or(Path::new("."));
    let stem = src.file_stem().unwrap_or_default().to_string_lossy();
    let mut p = dir.join(format!("{stem}.{ext}"));
    let mut i = 1;
    while p.exists() {
        p = dir.join(format!("{stem} ({i}).{ext}"));
        i += 1;
    }
    p
}

fn run_convert(src: &Path, to: &str) -> Result<String, String> {
    let from = src.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let out = free_path(src, to);
    match (from.as_str(), to) {
        ("md", "docx") => pandoc(src, &["-f", "gfm"], &out)?,
        ("txt", "docx") => pandoc(src, &["-f", "markdown"], &out)?,
        ("md", "txt") => pandoc(src, &["-f", "gfm", "-t", "plain"], &out)?,
        ("docx", "md") => pandoc(src, &["-t", "gfm"], &out)?,
        ("docx", "txt") => pandoc(src, &["-t", "plain"], &out)?,
        ("txt", "md") => {
            std::fs::copy(src, &out).map_err(|e| e.to_string())?;
        }
        ("docx" | "txt", "pdf") => office(src, "pdf", &out, false)?,
        ("md", "pdf") => {
            let tmp = temp_dir().join(src.file_stem().unwrap_or_default()).with_extension("docx");
            pandoc(src, &["-f", "gfm"], &tmp)?;
            office(&tmp, "pdf", &out, false)?;
        }
        ("pdf", "docx") => office(src, "docx", &out, true)?,
        ("pdf", "txt" | "md") => {
            let mut c = hidden(Command::new(bin("pdftotext")));
            c.args(["-enc", "UTF-8", "-layout"]).arg(src).arg(&out);
            run(c, "pdftotext")?
        }
        _ => return Err(format!("Não converto .{from} para .{to}.")),
    }
    Ok(out.to_string_lossy().into_owned())
}

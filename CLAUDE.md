# Creta

"Dynamic Island" para Windows 11 em **Tauri 2** (Rust) + **TypeScript puro + Vite + CSS** (sem framework).
O dono do projeto é o Donatto. Responda em português.

## Estilo de código (obrigatório)
- "Lazy senior dev": a menor solução que funciona, YAGNI, menor diff possível.
- Biblioteca padrão e APIs da plataforma antes de qualquer dependência nova. Dependência nova só com motivo escrito no PR/resumo.
- Win32 via `windows-sys`; WinRT/COM via `windows` 0.61 só dentro de `#[cfg(windows)]`.
- Comentários curtos, em português, explicando o *porquê*.

## Mapa
- `src/main.ts` — toda a UI: estado `S`, `prefs`, `render()` (diff de string HTML), ações em `data-a="tipo:a:b"` no `pointerdown`.
- `src/styles.css`, `src/sounds.ts` (sons gerados por WebAudio), `src/pomodoro.ts`, `src/ical.ts`.
- `src-tauri/src/*.rs` — um módulo por função (window, pipe, hook, media, audio, night, convert, chat, clip, cal, sys, dictation).
- `src-tauri/src/bin/creta-hook.rs` — hook do Claude Code (PermissionRequest/PreToolUse) via named pipe.
- `design.md` — fonte da verdade visual e de comportamento.

## Comandos
- Checar TS: `npx tsc --noEmit`
- Checar Rust: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets`
- Build web: `npx vite build`
- Prints das abas (com o Tauri simulado): `npm run prints` → `tests/prints/`
- Rodar: `npm run tauri dev` (feche a Creta instalada antes: single-instance)
- Instalar no PC: `npm run instalar` (fecha a Creta, gera o instalador e instala) — só quando o Donatto pedir.

## Fluxo para qualquer mudança
Use o comando `/feature <pedido>`. Ele passa pelos 5 subagentes, nesta ordem:
`implementador` → `testador` → `revisor-windows` → `revisor-design` → `validador`.
Se algum reprovar, volte ao `implementador` com o relatório (no máximo 3 voltas) e depois pergunte ao Donatto.

## Cuidados
- Nada de copiar sons, personagens ou artes de outros produtos (Opera GX, LoL, Pokémon, Palworld…): sempre original.
- Não mexer em `~/.claude/settings.json` sem pedido (o hook da Creta está instalado lá).
- O modo dev não pode registrar "Iniciar com o Windows" (só o app instalado).

# Creta

Uma "Dynamic Island" para o Windows 11, feita em Tauri 2.

- Design do projeto: https://claude.ai/artifact/7B1zWPkqU6KrwRLk58VS3C
- Mockups: https://claude.ai/artifact/XgoGPyCDTKsSpD4UvkZzxP

## Rodar

Pré-requisitos: Rust (rustup), Build Tools do Visual Studio com C++, Node.js. O WebView2 já vem no Windows 11.

```
npm install
npm run tauri dev
```

O `npm run dev` compila também o `creta-hook.exe`, que fica ao lado do app em `src-tauri/target/debug`.

## Funções

| Função | Como usar |
| --- | --- |
| Aprovação do Claude | Ajustes › Claude › Instalar. A partir da próxima sessão do Claude Code, cada pedido de permissão aparece na ilha |
| Música com letra | Automática: lê o que toca no Windows (Spotify, YouTube…). Letra da LRCLIB |
| Pomodoro | Ícone do relógio na barra, ou `Ctrl+Alt+P` |
| Ditado | `Ctrl+Alt+Numpad 7` liga, fale, aperte de novo para parar (usa o Win+H do Windows) |
| Chat com IA | `Ctrl+Alt+C`. Usa o `claude -p` do Claude Code instalado |
| Conversor | Arraste um PDF, Word, TXT ou MD até a ilha |

Outros atalhos: `Ctrl+Alt+H` mostra ou esconde a ilha. Botão direito na pílula: ajustes, iniciar com o Windows e sair.

A ilha some sozinha quando um jogo ou vídeo está em tela cheia. Enquanto ela está escondida, os pedidos do Claude vão direto para o terminal.

## Ferramentas do conversor

```
winget install JohnMacFarlane.Pandoc
winget install TheDocumentFoundation.LibreOffice
winget install oschwartz10612.Poppler
```

## Arquivos

```
src/main.ts           interface: pílula, painéis, barra, ajustes
src/pomodoro.ts       lógica do pomodoro
src/styles.css
src-tauri/src/
  lib.rs              janela, plugins e atalhos
  window.rs           clique atravessando, tela cheia/jogo
  pipe.rs             servidor do named pipe (pedidos do Claude)
  hook.rs             instala o hook no ~/.claude/settings.json
  bin/creta-hook.rs   o hook que o Claude Code chama
  media.rs            sessão de mídia do Windows
  dictation.rs        Win+H
  convert.rs          Pandoc / LibreOffice / pdftotext
  chat.rs             claude -p
```

## Licença

[MIT](LICENSE)

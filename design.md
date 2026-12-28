# Creta — design

Fonte da verdade do visual e do comportamento. Mudou algo aqui de propósito? Atualize este arquivo no mesmo pedido.

## Identidade
- Ilha preta no topo central da tela principal, no estilo do Bugio: discreta, compacta, rápida.
- Mascote: **serpente do mar verde-água original** (`#2dd4bf`, barbatanas e crista roxas `#a855f7`, corpo saindo da água). Humores: normal (cabeça flutua, pisca, barbatanas lentas, água ondula), `alert` (pulinhos + "!", barbatanas rápidas), `sing` (balança de olhos fechados + notas), `wow` (boca aberta). Pode ser trocada pelos "olhinhos roxos" nos Ajustes.
- Nada copiado de outros produtos (sons, personagens, ícones): sempre original.

## Cores
| Uso | Cor |
| --- | --- |
| Fundo da ilha | `#000` |
| Superfícies (botões, campos, cartões) | `#1c1c1e`, hover `#2c2c2e`, borda `#222326` |
| Texto principal / secundário / apagado | `#fff` / `#c7c7cc` / `#8e8e93` |
| Destaque da marca (seleção, nota musical do mascote) | roxo `#BF5AF2` / `#8b5cf6` |
| Mascote | verde-água `#2dd4bf`, corpo ao fundo `#0f9d8c`, barriga `#d5fbf3`, barbatanas `#a855f7`, água `#38bdf8`, bochechas `#ff9ecb`, olhos `#1b1033` |
| Sucesso, CPU/RAM, ok | verde `#30d158` |
| Aviso, luz noturna, alerta | laranja `#ff9f0a` |
| Erro, hoje no calendário, linha "agora" | vermelho `#ff375f` / `#ff453a` |
| Lembrete marcado | amarelo `#f2c94c` |

Fonte: Segoe UI Variable. Ícones: SVG de traço (stroke 2, sem preenchimento, 24×24).

## Tamanhos e estados
| Estado | Tamanho |
| --- | --- |
| Aba minimizada (pílula) | 112×28, raio embaixo; com o mouse em cima cresce para 34 de altura |
| Pílula compacta (música, pomodoro, ditado) | altura 26 (30 com o mouse), largura conforme o conteúdo |
| Painel aberto | 640 de largura, raio 22, padding 14/18 |
Mascote: 26 px na aba, 24 nas pílulas, 32 no cabeçalho.
Janela do Tauri: 700×520, transparente, sempre no topo, fora da barra de tarefas.

## Comportamento
- Abre no **clique** (não no hover). Fecha 800 ms depois que o mouse sai, ou no X.
- Reabre na **última aba usada** (salva). Pedido do Claude, lembrete vencido e arquivo arrastado têm prioridade e abrem a tela deles.
- Fora do retângulo da ilha os cliques passam para o que está atrás (click-through).
- Some em tela cheia/jogos e com `Ctrl+Alt+H`; não some com Win+D.
- Rodinha do mouse troca de aba (menos dentro de listas roláveis).
- Não redesenhar enquanto um `<select>` está aberto ou um controle deslizante está sendo arrastado.
- Arrastar arquivo: metade esquerda **Converter**, metade direita **Guardar na bandeja** (fica roxa a metade ativa).

## Abas (barra de ícones embaixo)
Painel · Agentes · Foco · Música · Lembretes · Calendário · Copiados · Chat · Conversor · Bandeja (cada uma pode ser desligada em Ajustes › Funções).
- **Painel:** cartões Meu PC, Foco, Agentes + barra rápida (saída de som, microfone, luz noturna com intensidade).
- **Calendário:** visão Semana (seg–sex, 7h–23h, Google Agenda via link iCal, linha do agora) e visão Mês com anotações.
- **Música:** capa, título, barra de progresso clicável (pula), controles e letra sincronizada; a pílula pega a cor média da capa.
- **Bandeja:** blocos de arquivo arrastáveis para fora (cópia), até 24.

## Sons
Curtos (≤ 0,1 s), baixos, gerados por WebAudio, sem eco:
- Abrir: "tóc" seco que sobe. Fechar: "tóc" que desce. Sem estalo de ruído no fim.
- Trocar de aba: "tique" macio bem baixinho.
- Pode desligar todos pelo botão de som do cabeçalho.

## Textos
Português do Brasil, frases curtas, sem jargão técnico, tom amigável. Botões com só ícone têm `aria-label`.

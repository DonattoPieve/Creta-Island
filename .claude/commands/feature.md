---
description: Implementa um pedido na Creta passando pelos 5 subagentes (implementar, testar, revisar Windows, revisar design, validar)
argument-hint: <o que você quer>
---
Pedido do Donatto: $ARGUMENTS

Siga o fluxo do CLAUDE.md, delegando cada etapa ao subagente certo:
1. `implementador` com o pedido completo.
2. `testador` com o resumo do implementador.
3. `revisor-windows` com o resumo das duas etapas.
4. `revisor-design` com o resumo das três etapas.
5. `validador` com os quatro relatórios.

Se qualquer etapa reprovar, mande o relatório de volta ao `implementador` e repita a partir da etapa 2 (no máximo 3 voltas). Depois disso, pare e pergunte ao Donatto.
No fim, mostre só o relatório do validador.

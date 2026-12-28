# GitHub Kanban para OpenCode Desktop

[![CI](https://github.com/carlosstenzel/opencode-github-kanban/actions/workflows/ci.yml/badge.svg)](https://github.com/carlosstenzel/opencode-github-kanban/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Um quadro Kanban sobre um **GitHub Project (v2)** direto no painel lateral do **OpenCode Desktop** — arraste
cartões para mudar o Status, edite itens e labels, inicie uma sessão de agente a partir do cartão e deixe um time
de agentes conduzir o quadro via RPC. Sincroniza sozinho no intervalo configurado.

![GitHub Kanban para OpenCode Desktop](docs/images/cover.png)

> O pacote npm `@carlosstenzel/opencode-github-kanban` ainda não está no registry (configuração de trusted
> publisher pendente). Até lá, instale direto deste repositório ou pegue o tarball nas
> [Releases](https://github.com/carlosstenzel/opencode-github-kanban/releases).

## Destaques

- **Arrastar e soltar Status** entre colunas geradas do campo `Status` do projeto, com UI otimista e rollback.
- **Editor do cartão**: título, Status, Prioridade, Iteração, datas de início/término, labels (marcar existentes,
  criar novas), atribuir a mim, comentários (ler os 10 últimos e postar), tempo no Status e **Merge PR** com
  confirmação.
- **Time de agentes no quadro**: copie um prompt de orquestração por cartão ou do quadro inteiro visível; inicie
  um worktree git + sessão OpenCode a partir do cartão e envie o prompt; o cartão mostra o estado ao vivo da sessão.
- **PR/CI e dependências**: pill de PR/CI por cartão (review decision, check rollup), barra de progresso de
  `sub-itens` e selo `bloqueado por N`, filtros `Só prontos` e `Precisa de você`.
- **Visões e navegação**: visões Quadro, Lista e Timeline; largura das colunas adapta ao painel com paginação
  Anterior/Próxima e contador `de X até Y de N colunas`; ocultar colunas por quadro; minimizar cartões.
- **Automação (opcional)**: auto-move apenas por transição de sinal de PR, follow-up para a sessão vinculada em
  falha de CI / mudanças pedidas, alertas de desktop para review/CI/bloqueios/resultado de sessão.
- **Movimentação em lote + desfazer**, filtros salvos por quadro, seletor de múltiplos quadros (opção `projects`),
  cache do snapshot offline, textos em inglês e português (`en`, `pt`).

## Requisitos

- [OpenCode Desktop](https://opencode.ai) com contrato de plugin GUI **1.21** e a capability `server-rpc`.
- Um **GitHub Project (v2)** de organização ou usuário.
- Um token do GitHub com o escopo **`read:project`** e **`project`** para escrita (mover cartões, editar).
  O plugin lê `GITHUB_TOKEN` / `GH_TOKEN` ou, senão, executa `gh auth token`. Para adicionar os escopos ao `gh`:

  ```sh
  gh auth refresh -h github.com -s read:project -s project
  ```

## Instalação

Clone o repositório e aponte o OpenCode para a pasta em `~/.config/opencode/opencode.json` (ou no `opencode.json`
do projeto):

```sh
git clone https://github.com/carlosstenzel/opencode-github-kanban.git
```

```jsonc
{
  "plugins": [
    {
      "package": "/caminho/para/opencode-github-kanban",
      "options": {
        "org": "SuaOrg",
        "project": 1,
        "syncIntervalSeconds": 60,
        "reposDir": "/home/voce/code"
      }
    }
  ]
}
```

Não há quadro padrão: `org` e `project` são obrigatórios (ou `projects`). O número do projeto fica na URL
(`https://github.com/orgs/<org>/projects/<number>`). Sem eles o painel mostra a dica de configuração.

Na primeira execução o OpenCode Desktop pede para habilitar o plugin — ele lista a pasta de origem e a capability
`server-rpc`. Depois abra o quadro pelo menu de painéis da sessão (**Abrir GitHub Kanban**), pelo botão na barra
lateral ou pelo comando **GitHub Kanban: Open board**.

> Com o pacote publicado, o valor de `package` é simplesmente `@carlosstenzel/opencode-github-kanban` (ou o
> caminho do `.tgz` baixado).

## Opções

| Opção | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `org` | string | — (ou o primeiro item de `projects`) | Organização ou usuário dono do projeto. |
| `project` | number | — (ou o primeiro item de `projects`) | Número do projeto na URL. |
| `projects` | string[] ou `{org, project}[]` | `[]` | Quadros extras para o seletor do cabeçalho, ex.: `["CodeHamper/1", "Acme/3"]` ou `[{ "org": "Acme", "project": 3 }]`. O primeiro é o principal. |
| `syncIntervalSeconds` | number | `60` | Intervalo de sincronização em segundos, entre `10` e `3600`. |
| `reposDir` | string | `""` | Pasta com clones locais nomeados pelo repositório (`<reposDir>/<repo>`). Necessária para `startSession`. |
| `worktreesDir` | string | `<tmpdir>/opencode-github-kanban` | Onde novos worktrees são criados. |
| `baseBranch` | string | `origin/HEAD` | Ponto de partida do novo branch `kanban/<number>-<slug>`. |
| `autoMove` | boolean | `false` | Opcional: move cartões por sinais de PR/CI (palavras-chave no nome do Status), só quando o sinal mudou e só para itens com sessão vinculada ou atribuídos a você. |
| `followUp` | boolean | `false` | Opcional: enfileira prompt para a sessão vinculada quando o CI falha ou o review pede mudanças num commit novo. |

## Usando o quadro

- **Arraste um cartão** entre colunas para mudar o Status (`updateProjectV2ItemFieldValue`).
- **Clique em um cartão** para abrir o editor: título, Status, Prioridade, Iteração, datas de início/término,
  labels (lista recolhível, criar novas), atribuir a mim, comentários, merge de PR e **Iniciar sessão** /
  **Abrir sessão**.
- **Colunas**: a largura adapta ao painel (180–420 pt). Quando os status não cabem, **‹ Colunas anteriores** /
  **Próximas colunas ›** paginam com o contador `1–3 de 7 colunas`. Cada cabeçalho de coluna tem botão de
  **ocultar**; colunas ocultas são salvas por quadro em `prefs.json` e restauradas pelo seletor **Mostrar coluna
  oculta…** na barra de filtros (ocultar afeta só a visão Quadro).
- **Cartões**: cada cartão pode ser minimizado para uma linha só com o título; **Minimizar cartões** alterna todos.
  Os cartões mostram `repo#número`, prioridade, pill de PR/CI, progresso de sub-itens, `bloqueado por N`,
  `precisa de você`, `agente trabalhando` e tempo no Status atual.
- **Filtros**: busca livre, Prioridade/Label/Responsável, `Só prontos`, `Precisa de você (N)`, contador
  mostrados-de-total e Limpar filtros — salvos por quadro. O seletor de visão alterna **Quadro**, **Lista** e
  **Timeline**.
- **Ações em lote**: selecione cartões pela caixa de seleção e mova todos para um Status pela barra de lote; o
  botão de desfazer no cabeçalho reverte a última movimentação. Mover para um Status de concluído fica bloqueado
  enquanto houver sub-itens abertos.
- **Copiar prompt**: o botão no cartão (ou no editor, com as edições atuais) copia um prompt de orquestração de
  time de agentes para o item; o botão do cabeçalho copia o do quadro visível (regras, ids de Status, ferramentas
  RPC). Colado numa sessão, o modelo escolhe tarefas, delega aos workers e move cartões.

### Atalhos de teclado (com o painel visível)

| Atalho | Ação |
| --- | --- |
| `alt+f` | Focar a busca |
| `alt+↓` / `alt+↑` | Alternar o item ativo |
| `alt+→` / `alt+←` | Mover o item ativo para o próximo Status / anterior |
| `alt+c` | Copiar o prompt de orquestração do item ativo |
| `alt+m` | Minimizar / expandir o item ativo |

## Alertas e automação (opcional)

Ative `"autoMove": true` e/ou `"followUp": true` nas opções do plugin.

- **Auto-move** reage só a um sinal de PR/sub-item *que mudou* (novo commit no head, estado de checks, review,
  merged), só para itens com sessão vinculada ou atribuídos ao viewer, então nunca briga com movimentos manuais:
  CI falhando → Status tipo bloqueado, mudanças pedidas → Status tipo em andamento, PR aberto vindo do backlog →
  Status tipo PR, PR merged com sub-itens completos → Done.
- **Follow-up** enfileira um prompt para a sessão vinculada em falha de CI ou mudanças pedidas, cercando o texto
  não confiável do item e truncando o título.
- **Alertas** (evento RPC `alert` → notificação de desktop quando a janela não está na frente + toast) disparam
  quando o cartão entra num Status de revisão/aguardando, o CI falha, o review pede mudanças, aparecem bloqueios
  ou a sessão vinculada termina. As chaves de dedup ficam persistidas no `ctx.storage` e são limpas quando o sinal
  melhora — um novo commit ou rodada de CI alerta de novo, mas reiniciar não realerta.

## API RPC (agentes e scripts)

O servidor registra o contrato RPC `github-kanban`. Todos os métodos de quadro aceitam a chave opcional `board`
(`"Org/number"`).

| Método | Entrada | Função |
| --- | --- | --- |
| `board` | `{ refresh?, board? }` | Snapshot do quadro (colunas, itens, métricas, viewer, `canUndo`). |
| `setField` | `{ itemId, optionId, board? }` | Mover item para uma opção de Status. |
| `updateField` | `{ itemId, field, value, board? }` | Editar `priority`, `startDate`, `targetDate`, `iteration`; valor vazio limpa. |
| `updateTitle` | `{ itemId, title, board? }` | Renomear issue/PR. |
| `setLabels` / `createLabel` / `repoLabels` | `{ itemId, labelIds }` / `{ itemId, name, color, description? }` / `{ repo }` | Labels. |
| `assignToMe` | `{ itemId, board? }` | Atribuir ao viewer do token. |
| `startSession` | `{ itemId, prompt?, board? }` | Criar worktree + sessão e enviar o prompt. |
| `search` | `{ query?, board? }` | Buscar itens (título, repositório, número, Status, prioridade, labels, responsáveis). |
| `moveItems` | `{ itemIds, optionId, board? }` | Mover em lote. |
| `undoLast` | `{ board? }` | Desfazer a última movimentação ou movimentação em lote. |
| `addComment` / `comments` | `{ itemId, body }` / `{ itemId }` | Postar / buscar comentários. |
| `mergePr` | `{ itemId, method?: "MERGE" \| "SQUASH" \| "REBASE" }` | Fazer merge do PR aberto vinculado (trava o commit head). |

Eventos: `updated` (`syncedAt`) e `alert` (`kind`, `itemId`, `title`, `message`). Pelo shell:

```sh
opencode api post /api/rpc/github-kanban/board \
  -d '{"input":{"refresh":true}}' -H 'content-type: application/json'
```

## Como funciona

- **Parte servidor** (`src/index.ts`, `src/github.ts`, `src/rpc.ts`, `src/options.ts`, `src/cache.ts`,
  `src/worktree.ts`, `src/automation.ts`): lê o token, consulta a GraphQL API do GitHub
  (`organization(login).projectV2(number)` com fallback de usuário, `viewer` e issue fields), pagina itens de 100
  em 100, persiste snapshots/mapas de sessão/timestamps no `ctx.storage` e roda o timer do intervalo. Trata
  auto-move, alertas, follow-ups, comentários e merge de PR. Erros GraphQL parciais em itens individuais são
  tolerados; o cache é versionado e normalizado.
- **Parte GUI** (`gui/plugin.toml`, `gui/init.js`): `AddPanel` (id `main`), `AddMenuItem` em `session.panel`,
  `AddSlot` em `session.panel.end`, comandos da paleta com atalhos e o `AddDialog` do editor. Renderiza colunas com
  `ui.dragItem` / `ui.dropZone` e chama o servidor via `Server.RpcAsync("github-kanban", ...)`.
- **Nenhum dado sai da sua máquina** além de `https://api.github.com/graphql`.

## Desenvolvimento

```sh
npm install
npm run typecheck   # tsc para src e gui
npm test            # node --test "test/*.test.ts"
npm pack --dry-run
```

Carregue a pasta no OpenCode Desktop com `opencode-desktop --plugin-dir /caminho/opencode-github-kanban`
(`--plugin-hot` recarrega ao salvar, `--plugin-index` lista os plugins carregados).

## Limitações

- Editável via RPC: `Status`, `Prioridade`, `Data de início`, `Data de término`, `Iteração`, título da issue/PR,
  labels, responsável e comentários; campos baseados em issue fields (ex.: `Prioridade` em alguns quadros) usam
  `setIssueFieldValue` e só funcionam em issues, não em Pull Requests. Datas no formato `AAAA-MM-DD`. Limpar
  campos é suportado (opção em branco no select ou botão Limpar). Draft issues são somente leitura.
- `startSession` precisa de `reposDir` apontando para clones locais nomeados pelo repositório; pastas de worktree
  existentes só são reutilizadas quando pertencem ao mesmo repositório (`git rev-parse --git-common-dir`).
- "Precisa de você" e as regras de automação são heurísticas locais a partir de checks/review de PR, bloqueios
  abertos e palavras-chave no nome do Status; alertas chegam enquanto o Desktop estiver rodando.
- Progresso de sub-itens e `bloqueado por` vêm de `subIssuesSummary` / `issueDependenciesSummary` em Issues; Pull
  Requests e drafts não mostram. Comentários mostram os 10 últimos. Desfazer cobre só a última movimentação ou lote.

## Licença

[MIT](LICENSE)

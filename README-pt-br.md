# OpenCode GitHub Kanban

Quadro Kanban sobre um projeto do GitHub (v2) no painel lateral do OpenCode Desktop, com sincronização em
intervalo configurável.

![Painel GitHub Kanban](docs/images/kanban.png)

## Recursos

- Colunas montadas a partir do campo de seleção única `Status` do projeto (ou do primeiro campo de seleção única).
- Cartões mostram título da issue/Pull Request, `repositório #número`, prioridade, data de entrega e etiquetas.
- Arrastar um cartão para outra coluna altera o Status. A mudança é gravada no GitHub com
  `updateProjectV2ItemFieldValue`, com atualização otimista e reversão em caso de erro.
- Clicar no cartão abre o diálogo de edição: renomear o item, mover para outro Status, editar Prioridade (e
  Iteração quando o projeto tem uma), editar Data de início e Data de entrega (`AAAA-MM-DD`), a seção de Labels começa recolhida (uma linha com as labels selecionadas) e
  expande para a lista de checkboxes e o campo de nova label ao clicar; marcar ou desmarcar
  as labels do repositório, criar novas labels e `Atribuir a mim`. Status/prioridade/datas/iteração usam
  `updateProjectV2ItemFieldValue`, ou `setIssueFieldValue` nos campos baseados em issue fields (`Priority` no quadro
  CodeHamper); labels usam `addLabelsToLabelable` / `removeLabelsFromLabelable` / `createLabel`; a atribuição usa
  `addAssigneesToAssignable`. O botão "Abrir no GitHub" do editor abre a issue ou Pull Request no navegador; o
  botão do cabeçalho abre o projeto.
- Estado de PR e CI nos cartões: para um item que é Pull Request, ou para uma issue com PR vinculada
  (`closedByPullRequestsReferences`), o cartão mostra uma pílula `PR #número` colorida pelo estado do PR, decisão de
  revisão e `statusCheckRollup`. Clicar na pílula abre o PR.
- Iniciar sessão pelo cartão: o botão "Iniciar sessão" do editor cria um worktree git para o repositório do item
  (`<reposDir>/<repo>` → worktree `kanban/<número>-<slug>` a partir de `origin/HEAD`, ou `baseBranch`), cria uma
  sessão nova do OpenCode nesse worktree e envia o prompt de orquestração. O item lembra a sessão (`sessionId`) e o
  botão vira "Abrir sessão". Exige `reposDir` (e opcionalmente `worktreesDir`, `baseBranch`).
- Filtros acima do quadro: busca livre (título, repositório, número, labels e responsáveis) e seletores de
  Prioridade, Label e Responsável, contador `X de Y` e botão Limpar filtros.
- Colunas responsivas: a largura das colunas se ajusta à largura do painel (limitada entre 180 e 420 pt) e as
  colunas são paginadas: quando os status não cabem, botões Anterior/Próxima acima do quadro e um contador
  `de-até de total colunas` percorrem as colunas. As colunas acompanham automaticamente as opções de Status do
  projeto a cada sincronização.
- Ocultar colunas: cada cabeçalho de coluna tem um botão de ocultar; as colunas ocultas ficam salvas por quadro em
  `prefs.json` e podem ser mostradas de novo pelo seletor `Mostrar coluna oculta` na barra de filtros. Ocultar afeta
  apenas a visão de quadro (lista e linha do tempo continuam com todos os itens).
- Minimizar cartões: cada cartão tem um botão de minimizar que o reduz a uma linha com o título (mantendo a
  pílula de prioridade e um botão de expandir), e o checkbox `Minimizar cartões` na barra de filtros minimiza ou
  expande todos os cartões. Os itens minimizados ficam salvos por quadro em `prefs.json`.
- Copiar prompt de orquestração: por cartão (e no editor, com as edições em andamento) ou do cabeçalho para todo o
  quadro visível — um prompt de orquestração de time de agentes com os dados do item, as regras do quadro e os ids
  das opções de Status para o modelo escolher tarefas, delegar aos workers e mover cartões.
- Sub-itens e dependências: os cartões mostram uma pílula `feitos/total` e barra de progresso para sub-itens
  abertos, e uma pílula `bloqueado por N` do resumo de dependências de issues do GitHub. O filtro "Só prontos"
  esconde itens com bloqueios abertos ou sub-itens incompletos.
- Filtro "Precisa de você": um checkbox `Precisa de você (N)` restringe o quadro a itens que precisam de atenção —
  checks falhando, mudanças pedidas, bloqueios abertos ou status de revisão/aguardando/bloqueado — e os cartões
  correspondentes recebem a pílula `precisa de você`.
- Comentários, merge e tempo no Status: abrir o editor carrega os últimos 10 comentários do item sob demanda
  (`comments`, assim a sincronização periódica do quadro só pede o `totalCount`), o editor publica novos
  (`addComment`), mostra há quanto tempo ele está no Status atual e integra um PR aberto com um clique
  (`Integrar PR`, com diálogo de confirmação). Sessões vinculadas mostram o estado (pílula `agente trabalhando`
  enquanto ocupada e o último resultado como rótulo legível: concluído / falhou / interrompido).
- Movimentação em lote e desfazer: cada cartão tem um checkbox de seleção; com itens selecionados uma barra os
  move todos para um Status (`moveItems`) e o botão de desfazer no cabeçalho reverte a última movimentação
  (`undoLast`). Mover para um Status de conclusão é bloqueado enquanto houver sub-itens abertos.
- Regras de automação (`autoMove`, opcional — ligue com `autoMove: true`): move cartões por sinais do PR — CI
  falhando para um Status de bloqueado, mudanças pedidas para um Status de andamento, PR vinculado aberto a partir
  do backlog para um Status `PR`, e PR integrado (com sub-itens completos) para Concluído — mas só quando o sinal
  de PR/sub-itens realmente mudou desde a sincronização anterior e só para itens com sessão vinculada ou atribuídos
  ao viewer, então movimentos manuais nunca são contrariados. Inclui o portão de sub-itens em Concluído.
- Alertas e follow-up (`followUp`, opcional — ligue com `followUp: true`): o servidor emite um evento RPC `alert`
  quando um cartão entra em Status de revisão/aguardando, o CI falha, a revisão pede mudanças, surgem bloqueios ou
  uma sessão vinculada termina (mostrado como notificação da área de trabalho quando a janela não está na frente e
  como toast). As chaves de deduplicação ficam em `ctx.storage`, então um novo commit ou execução de CI alerta de
  novo enquanto um reinício não re-alerta. Em falha de CI ou mudanças pedidas enfileira um prompt de
  acompanhamento para a sessão vinculada, isolando o texto do item como não confiável. O merge agora pede
  confirmação e trava o commit de cabeça do PR (`expectedHeadOid`).
- Métricas e visões no cabeçalho: % concluído, seus itens em andamento e quantos itens estão parados (7+ dias no
  mesmo Status), além de um seletor de visão entre Quadro Kanban, Lista e Linha do tempo (ordenada por data),
  guardado em `prefs.json`.
- Atalhos de teclado (também comandos na paleta): `alt+f` foca a busca, `alt+↓`/`alt+↑` percorrem o item ativo,
  `alt+→`/`alt+←` movem para o próximo/anterior Status, `alt+c` copia o prompt de orquestração, `alt+m`
  minimiza/expande o cartão ativo.
- RPC para agentes: `search`, `moveItems`, `undoLast`, `addComment`, `mergePr` — também listados no prompt do
  quadro copiado.
- Filtros salvos e múltiplos quadros: busca, filtros de Prioridade/Label/Responsável/Só prontos/Precisa de você e o
  quadro selecionado ficam guardados por quadro em `prefs.json` no diretório de dados do plugin
  (`App.ReadDataFileAsync` / `App.WriteDataFileAsync`). Adicione um array `projects` nas opções para alternar entre
  quadros por um seletor no cabeçalho (cada quadro sincroniza, guarda cache e mantém seu próprio mapa de sessões).
- Cache stale-while-revalidate: o último retrato fica guardado em `ctx.storage` (`board:<org>/<project>` e o mapa
  item→sessão), então um painel recarregado mostra o quadro anterior na hora enquanto a sincronização em segundo
  plano atualiza.
- Sincronização periódica configurável: a parte servidor consulta o GitHub a cada `syncIntervalSeconds` (padrão
  60, limitado a 10–3600) e guarda o último retrato; o painel recebe o evento `updated` a cada sincronização e
  também consulta no mesmo intervalo como reserva.
- Botão de atualizar no cabeçalho e o comando `GitHub Kanban: Atualizar quadro`.
- Estados de configuração e erro claros: configuração ausente, token ausente, falta do escopo `read:project` (com o
  comando exato de `gh auth refresh`), projeto não encontrado, limite de requisições.
- Catálogos de idioma em inglês e português (`en`, `pt`).

## Requisitos

- OpenCode Desktop (contrato de plugin GUI 1.21) com a capacidade `server-rpc` autorizada na primeira execução.
- Um projeto do GitHub (v2) em uma organização ou conta de usuário.
- Um token do GitHub com os escopos `read:project` (leitura) e `project` (escrita, necessário para mover cartões).
  Por padrão o plugin lê o token de `GITHUB_TOKEN` / `GH_TOKEN`, ou então executa `gh auth token`.
  Se o token não tiver os escopos de projeto, rode:

  ```sh
  gh auth refresh -h github.com -s read:project -s project
  ```

## Instalação

Aponte o OpenCode para a pasta do plugin em `~/.config/opencode/opencode.json` (ou num `opencode.json` do projeto):

```jsonc
{
  "plugins": [
    {
      "package": "/caminho/absoluto/opencode-github-kanban",
      "options": {
        "org": "CodeHamper",
        "project": 1,
        "syncIntervalSeconds": 60
      }
    },
  ],
}
```

Não há projeto padrão: `org` e `project` são obrigatórios e devem vir em `options`; sem eles o painel mostra uma
dica de configuração. O número do projeto é o número na URL do projeto
(`https://github.com/orgs/<org>/projects/<number>`).

Na primeira execução o OpenCode Desktop pede para habilitar o plugin. Ele lista a pasta de origem e a capacidade
`server-rpc` solicitada. Habilite, depois abra o painel pelo menu de painéis da sessão, pelo botão no fim do painel
ou pelo comando `GitHub Kanban: Abrir quadro`.

## Opções

| Opção | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `org` | string | — (ou o primeiro item de `projects`) | Login da organização ou usuário dono do projeto. |
| `project` | number | — (ou o primeiro item de `projects`) | Número do projeto na URL. |
| `projects` | string[] ou `{org, project}[]` | `[]` | Quadros extras para o seletor no cabeçalho, ex.: `["CodeHamper/1", "Acme/3"]` ou `[{ "org": "Acme", "project": 3 }]`. O primeiro quadro continua sendo o principal. |
| `syncIntervalSeconds` | number | `60` | Intervalo de sincronização em segundos, limitado a `10`–`3600`. |
| `reposDir` | string | `""` | Pasta com os clones locais nomeados pelo repositório (`<reposDir>/<repo>`). Necessária para `startSession`. |
| `worktreesDir` | string | `<tmpdir>/opencode-github-kanban` | Onde os novos worktrees são criados. |
| `baseBranch` | string | `origin/HEAD` | Ponto de partida do novo branch `kanban/<número>-<slug>`. |
| `autoMove` | boolean | `false` | Opcional: move cartões por sinais de PR/CI (palavras-chave nos Status) só em sinais mudados e para itens de sessão/viewer. |
| `followUp` | boolean | `false` | Opcional: enfileira um prompt à sessão vinculada quando o CI falha ou a revisão pede mudanças em um novo commit. |

## Como funciona

- **Parte servidor** (`src/index.ts`, `src/github.ts`, `src/rpc.ts`, `src/options.ts`, `src/cache.ts`,
  `src/worktree.ts`): registra o contrato RPC `github-kanban` (`board`, `setField`, `updateField`, `updateTitle`,
  `setLabels`, `createLabel`, `repoLabels`, `assignToMe`, `startSession`, `search`, `moveItems`, `undoLast`,
  `addComment`, `comments`, `mergePr`) e os eventos `updated` e `alert`, lê o token,
  consulta a API GraphQL do GitHub (`organization(login).projectV2(number)` com reserva para
  `user(login).projectV2(number)`, mais `viewer` e os `issueFields` da organização/usuário), pagina itens de 100 em
  100, guarda o retrato em `ctx.storage` e mantém o temporizador do intervalo. `setIssueFieldValue` grava campos
  baseados em issue fields e `addAssigneesToAssignable` atribui o viewer; `startSession` cria o worktree com git e
  a sessão com `ctx.session.create` / `ctx.session.prompt`. `addComment`/`mergePr` usam `addComment` e
  `mergePullRequest`; os horários `statusSince` por item ficam em `ctx.storage` (iniciados pelo `updatedAt` do valor do campo Status); os `autoMove`/`followUp` opcionais controlam
  as transições por sinal de PR, os alertas (dedup persistido) e os prompts de acompanhamento; erros GraphQL parciais
  em itens individuais são tolerados e o cache é versionado/normalizado (`src/cache.ts`, `src/automation.ts`). Se o
  host rejeitar a conexão de preview `issueFields`, a consulta é repetida sem ela (os campos do projeto continuam
  funcionando). Comentários são buscados por `node(id)` só quando o editor abre.
- **Parte GUI** (`gui/plugin.toml`, `gui/init.js`): `AddPanel` (id `main`, largura 640), `AddMenuItem` em
  `session.panel`, `AddSlot` em `session.panel.end`, dois comandos e o diálogo `AddDialog` de edição de item.
  Chama o RPC do servidor com `Server.RpcAsync("github-kanban", ...)` e desenha as colunas com
  `ui.dragItem` / `ui.dropZone`.
- **Nenhum dado sai da sua máquina**, exceto para `https://api.github.com/graphql`.

## Desenvolvimento

```sh
npm install
npm run typecheck   # tsc para src e gui
npm test            # node --test "test/*.test.ts"
npm pack --dry-run
```

Carregue a pasta no OpenCode Desktop com `opencode-desktop --plugin-dir /caminho/opencode-github-kanban`
(use `--plugin-hot` para recarregar ao salvar e `--plugin-index` para listar plugins e contribuições).

## Limitações

- Gravaveis via RPC: `Status` (`setField`), `Priority`, `Start date`, `Target date`, `Iteration` (`updateField`), o
  título da issue/Pull Request (`updateTitle`), labels (`setLabels`, `createLabel`) e o viewer como responsável
  (`assignToMe`). Campos baseados em issue fields (ex.: `Priority` no quadro CodeHamper) são gravados com
  `setIssueFieldValue` e só podem ser editados em issues, não em itens Pull Request.
- Datas usam `AAAA-MM-DD`. Limpar `Priority`, `Start date`, `Target date` e `Iteration` é suportado
  (`updateField` com valor vazio: escolha a opção em branco no seletor ou pressione Limpar ao lado de uma data; o
  servidor chama `clearProjectV2ItemFieldValue`, ou `deleteIssueFieldValue` nos campos baseados em issue fields). Rascunhos (DraftIssue) não podem ser editados (o
  GitHub não tem mutações de título/label para eles), não têm URL e ficam somente leitura no editor.
- `startSession` exige `reposDir` apontando para clones locais nomeados pelo repositório e que o clone local seja
  um repositório git; o worktree padrão fica em `<tmpdir>/opencode-github-kanban/<repo>-<número>-<slug>`.
  Um diretório existente só é reutilizado quando `git rev-parse --git-common-dir` confirma que ele é um worktree
  desse mesmo repositório; qualquer outra coisa é recusada.
- O token precisa de `read:project` (e `project` para escrever); sem isso o painel mostra o comando de atualização.
- O filtro "Precisa de você" e as regras de automação são heurísticas locais calculadas a partir do retrato
  (checks/revisão do PR, bloqueios abertos, palavras no nome do status): os movimentos automáticos só aplicam
  quando alguma opção de Status casa com os padrões de palavra-chave, e o estado das sessões vem da consulta a
  `ctx.session.get`. Alertas chegam pelo evento RPC enquanto o Desktop estiver aberto.
- Comentários mostram os últimos 10 e a publicação só vale para issues/Pull Requests; integrar exige um PR aberto
  vinculado (use `method: "MERGE" | "SQUASH" | "REBASE"` via RPC). O desfazer cobre apenas a última movimentação
  simples ou em lote.
- Progresso de sub-itens e `blockedBy` vêm de `subIssuesSummary` / `issueDependenciesSummary` do GitHub em itens
  Issue; Pull Requests e rascunhos não mostram. Todo método RPC aceita uma chave `board` opcional
  (`"Org/número"`) para mirar um dos quadros configurados.

## Licença

MIT

# Evidências de navegador

## Etapas 06 e 07 — aceite final

`../acceptance.browser.cjs` completa a matriz do guia e o aceite do comparador
anual. A execução usa apenas um servidor HTTP local sob `/terrario/` e a
abertura direta de `dist/index.html` por `file://`, em contextos temporários
isolados, sem acessar o perfil pessoal do navegador.

```powershell
$env:PLAYWRIGHT_MODULE = 'C:/caminho/para/node_modules/playwright'
$env:BROWSER_EXECUTABLE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node tests/acceptance.browser.cjs
```

Aceite final em Windows, Node.js v24.18.0 e **Edge 159.0.4402.78**, em
**1366 × 1000** e **390 × 1000**, com toque emulado na largura estreita.
`etapa07-browser.json` registra dez grupos de cenários, sem erros de
console/página ou requisições externas. As capturas foram inspecionadas:

- `etapa07-arquivo-1366px.png`: balanço do primeiro ano completo no desktop.
- `etapa07-arquivo-390px.png`: diálogo estreito com rolagem restrita à tabela.
- `etapa07-extincao.png`: consulta histórica após extinção no dia 2, no dia 361.
- `etapa07-20-anos.png`: investigação após 7200 dias e coleta de 20 anos.

| Cenário da matriz | Evidência reproduzível |
| --- | --- |
| Primeiro acesso | Integrado: contexto sem save, Eden-01, execução inicial e pausa antes do primeiro frame. Tempo e testes de aplicação: pausa impede evolução. |
| Semente e substituição | Integrado nas duas larguras: Escape conserva o mundo; São João normaliza espaços e coincide integralmente com o motor. Tempo: Cancelar e criação. |
| Tempo | Tempo: dias 1→361 e 150→510, velocidades, pintura entre lotes, bloqueio concorrente e pausa final. Integrado: 1→2→362 com arquivo idêntico ao motor. |
| Mapa | Seleção: camadas, legenda, marcador/rótulo/listas, zoom, arraste por mouse/toque, setas e centralização. |
| Investigação | Seleção e integrado: povoados, habitantes, Todos, origem, migração real no dia 2499 e povoado vazio localizável. |
| Arquivo | Integrado: todas as sete colunas contra Archive.get, anos 1 e 2, encadeamento de saldos, ano mais recente ao reabrir, seleção, foco e comparação integral do mundo antes/depois. |
| Persistência | Integrado: JSON nativo idêntico ao mundo, fechar/reabrir a página na mesma origem e arquivo local com save. Tempo: recarga e download durante lotes. |
| Save legado e falhas | Integrado: fixture original do protótipo, cobertura tardia, lacunas, causas desconhecidas, linhas antigas não verificadas, ausência de observações, JSON inválido, getter bloqueado e cota esgotada; avanço/arquivo/exportação permanecem disponíveis. |
| Estabilidade | Terminal: 48 testes, 32 observações do benchmark idênticas à referência. Integrado: coleta de 20 anos, zero povoados, extinção, arquivo e crônica consultáveis. |
| Teclado e telas | Três roteiros em ambas as larguras: Tab/Enter/Escape, retorno do foco, alternativas HTML ao mapa, foco visível, rolagem da tabela, ausência de transbordamento da página. |

Os roteiros `time.browser.cjs` e `selection.browser.cjs` também foram repetidos
no aceite final com Edge **159.0.4402.78**, atualizando seus JSONs e capturas;
as seções abaixo preservam a descrição da execução original das etapas 04/05.
O pacote `dist/` não precisou de alteração neste aceite. Foi corrigido apenas
o leitor de linhas HTML do teste de aplicação para ignorar a mensagem vazia.

As tentativas de iniciar o Edge no sandbox foram encerradas antes de carregar
a página. Os três roteiros passaram na execução autorizada fora do sandbox.
Nenhum teste usou o perfil pessoal. Toque é emulado; outros navegadores,
dispositivos físicos e leitores de tela não fazem parte do ambiente validado.
Não houve publicação remota. O save `file://` foi confirmado no Edge e pode
depender das permissões de armazenamento em outros navegadores.

## Etapa 05 — seleção e investigação

O roteiro `../selection.browser.cjs` usa o mesmo Edge headless e perfis
temporários isolados. Serve o pacote sob `/terrario/` e exercita 1366 × 1000
e 390 × 1000, com toque habilitado no contexto estreito. A fixture pausa no
`DOMContentLoaded`, antes do primeiro frame, para não depender da carga da CPU.
As posições dos nomes são observadas nas chamadas reais ao Canvas, sem expor
uma API de teste na aplicação.

```powershell
$env:PLAYWRIGHT_MODULE = 'C:/caminho/para/node_modules/playwright'
$env:BROWSER_EXECUTABLE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node tests/selection.browser.cjs
```

O roteiro confere seleção por marcador, rótulo e ambas as listas, `Todos`,
Enter, Escape, setas, zoom, arraste com mouse/toque, camadas e estado acessível,
foco e detalhes expandidos entre atualizações, ausência de colisão dos nomes
com controles ou outros nomes e ausência de transbordamento da página.
Compara o estado inteiro ao motor após os dois avanços diários explícitos.
Também exercita a extinção no dia 2 e a consulta da última linha no dia 361,
a migração real de `Eden-01` no dia 2499, retorno da ficha de habitante,
navegação pela origem de uma colônia e cobertura parcial do save do protótipo.

`etapa05-browser.json` registra o resultado. As capturas são
`etapa05-desktop.png`, `etapa05-390px.png` e `etapa05-desabitado.png`.
O roteiro encerra o navegador e o servidor ao terminar; usa somente arquivos
locais e não altera o perfil pessoal do navegador.

## Etapa 04 — tempo e persistência

`etapa04-browser.json` registra a execução em Edge headless 159.0.4402.72,
com contextos temporários isolados, HTTP local sob `/terrario/` e viewports
de 1366 × 1000 e 390 × 1000. As duas imagens mostram o estado após o lote.
O teste não usa o perfil pessoal do navegador.

O roteiro está em `../time.browser.cjs`. Ele usa uma instalação existente
de Playwright somente para testes, sem acrescentar dependências à aplicação.
Se o pacote não estiver resolvível por `require("playwright")`, informe seu
diretório em `PLAYWRIGHT_MODULE`. Para usar um navegador já instalado,
informe o caminho do executável em `BROWSER_EXECUTABLE`.

```powershell
$env:PLAYWRIGHT_MODULE = 'C:/caminho/para/node_modules/playwright'
$env:BROWSER_EXECUTABLE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node tests/time.browser.cjs
```

O script inicia e encerra seu próprio servidor em uma porta livre, fecha
os contextos de teste e o navegador e atualiza o JSON e as capturas após
um aceite completo. Compara o estado inteiro com 360 passos do motor real,
incluindo os balanços, e verifica pintura entre lotes, comandos bloqueados,
recarga na mesma origem, download nativo, Espaço, Escape, criação e extinção.
As imagens também foram inspecionadas visualmente.

Os testes padrão continuam sem dependências externas:

```powershell
node --test tests/*.test.cjs
```

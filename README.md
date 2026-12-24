# Terrário de Civilizações

Observatório de vida artificial em português do Brasil, executado integralmente no navegador com HTML, CSS, JavaScript e Canvas 2D. Não usa dependências de execução externas, servidor de aplicação, APIs ou IA generativa. O modelo é experimental e não representa uma previsão demográfica.

## Executar

Abra [dist/index.html](dist/index.html) em um navegador moderno ou, na raiz do projeto, execute:

```powershell
python -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Acesse [http://127.0.0.1:8000/](http://127.0.0.1:8000/). Os cinco arquivos de `dist/` formam o pacote estático completo; os caminhos são relativos e permitem servir o pacote em um subdiretório. Nenhuma compilação ou instalação é necessária para usar a aplicação.

## Observar e investigar

- No primeiro acesso, `Eden-01` começa em execução. Pause pelo botão ou com Espaço quando o foco estiver no mapa ou na página. Use 1×, 3×, 10× ou 30× para mudar a cadência.
- `+ 1 dia` calcula um dia e pausa. `+ 1 ano` calcula exatamente 360 dias a partir da data atual, mostra o progresso e termina pausado. O calendário tem quatro estações de 90 dias.
- **Novo mundo** permite escolher uma semente de até 36 caracteres ou sugerir uma aleatória. Confirmar substitui o mundo atual; cancelar conserva o mundo e o estado anterior do relógio. A mesma semente reproduz o estado inicial na mesma versão do motor.
- Alterne **Paisagem**, **Territórios** e **Alimentos**. Use os botões de zoom, a roda do mouse e o arraste com mouse ou toque. Com foco no mapa ampliado, as setas movem a câmera; Escape limpa a seleção. Centralizar restaura a visão completa.
- Selecione um marcador, um nome no mapa ou um povoado nas listas HTML. **Investigação** reúne fundação, origem, situação atual, histórico anual e crônica local. O inspetor permite consultar habitantes. **Todos** volta à visão geral. Povoados desabitados continuam consultáveis e podem ser localizados no mapa.
- **Comparar povoados** abre o balanço no último ano disponível. O balanço abre no ano em análise no gráfico; escolha outro período para comparar população inicial/final, nascimentos, mortes por causa, saídas e dias críticos. O nome do povoado fecha o diálogo e abre sua investigação. Escape ou × fecha e devolve o foco ao botão. O relógio pausa durante a consulta e recupera o estado anterior ao fechar. Em telas estreitas, a tabela rola horizontalmente; com foco nela, use as setas.

O arquivo observa o dia inicial e cada dia calculado. Zero significa ocorrência observada com valor zero; — significa dado indisponível. Anos em andamento, períodos parciais, lacunas e causas desconhecidas são identificados. Saves antigos começam a coleta no dia da retomada, sem reconstruir dias não observados. Dias críticos indicam menos de duas unidades de alimento por morador ao fim do dia e caracterizam risco de escassez. A crônica conserva os 180 eventos mais recentes (45 exibidos); o motor conserva até 600 amostras detalhadas. O gráfico posiciona os pontos pelo dia real, usa os limites do balanço anual (linha tracejada) antes das amostras detalhadas e oferece atalhos de 1, 5 e 20 anos, seleção de ano inicial e final, deslocamento da janela, consulta de uma data e retorno ao presente. Escolher anos, mover a janela ou consultar uma data fixa os limites. Um total do mundo só aparece em datas em que todos os povoados têm população conhecida; o balanço informa quando o ano em análise não tem registros. O povoado selecionado e o período são compartilhados entre gráfico, ficha e balanço.

## Salvar e exportar

O navegador guarda o mundo na chave `terrario.world.v1`, com salvamento a cada cinco dias, na pausa, ao concluir avanços manuais, ao criar e ao sair da página. Ao reabrir na mesma origem, o mundo retoma no último dia salvo e inicia em execução; não há evolução com a página fechada. Use sempre o mesmo protocolo, host e porta para retomar o save HTTP. O save de abertura direta por arquivo pertence ao contexto de arquivos locais do navegador.

**Exportar dados** baixa um JSON com a semente e o dia no nome, incluindo o estado visível, o gerador aleatório e os registros anuais. Exporte antes de substituir um mundo que queira conservar. A interface não importa JSON, não sincroniza dispositivos e não mantém contas.

A abertura direta e o save por `file://` foram validados no Edge; outros navegadores podem restringir o armazenamento local de arquivos. Se o armazenamento estiver bloqueado ou cheio, a simulação e a exportação continuam disponíveis e um aviso informa a falha. Um save ilegível inicia `Eden-01` com aviso de restauração. O formato v1 do protótipo continua aceito quando contém um estado utilizável.

## Modelo

- Grade de 76 × 49 células, terreno procedural determinístico por semente e recursos renováveis.
- Cada dia, indivíduos consomem alimentos, envelhecem e escolhem atividades conforme necessidades coletivas e atributos pessoais.
- Nascimentos, mortalidade, construção, migração, criação de povoados, trocas e tensões derivam do estado da simulação.
- Estações e eventos meteorológicos alteram a regeneração. 
- O estado é salvo no armazenamento local do navegador; a simulação não avança com a página fechada.

## Estrutura

- `dist/sim.js`: motor de simulação, independente da interface.
- `dist/archive.js`: coleta diária e consultas ao arquivo anual por povoado.
- `dist/app.js`: visualização procedural, controles, inspeção e persistência.
- `dist/index.html`, `dist/style.css`: interface.
- `tests/`: testes do motor, arquivo, persistência, aplicação e roteiros opcionais de navegador.
- [GUIA-DE-EXECUCAO.md](GUIA-DE-EXECUCAO.md): contratos, etapas e registro de aceite.

## Validação

Na raiz do projeto, com Node.js instalado:

```powershell
node --check dist/sim.js
node --check dist/archive.js
node --check dist/app.js
node --test tests/*.test.cjs
node tests/benchmark.cjs
```

As verificações de terminal não exigem bibliotecas externas. `node tests/benchmark.cjs --json` produz a referência comparável a `tests/benchmark-reference.json`, com oito sementes nos dias 1800, 2520, 3600 e 7200. Os scripts de motor e arquivo também podem ser importados com CommonJS para verificar continuidade por JSON.

O aceite de navegador usa Playwright apenas como ferramenta de desenvolvimento e uma instalação local de Edge/Chromium. Configure `PLAYWRIGHT_MODULE` se o pacote não for resolvível por `require("playwright")` e `BROWSER_EXECUTABLE` para o executável instalado:

```powershell
$env:PLAYWRIGHT_MODULE = 'C:/caminho/para/node_modules/playwright'
$env:BROWSER_EXECUTABLE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node tests/time.browser.cjs
node tests/selection.browser.cjs
node tests/acceptance.browser.cjs
```

Os roteiros usam perfis temporários isolados, iniciam e encerram o servidor local e gravam os resultados em [tests/evidence/](tests/evidence/README.md). Validam desktop de 1366 px e viewport de 390 px com toque; o roteiro integrado também confere abertura direta por arquivo local, falhas e evolução de 20 anos. O pacote entregue permanece apenas em `dist/`.

### Histórico e ensaios exploratórios

Use os controles de início e fim para ajustar a janela por dia. Digite um dia absoluto e pressione Enter para consultar a observação mais próxima. Abra **Observações do intervalo** para ler as datas, a população e a resolução em tabela. Os totais exigem anos inteiros ou cobertura contínua desde o início do ano atual. Na ficha, o arquivo mostra estoques de alimento e recuperações observadas após 30 dias consecutivos com moradores e sem dia crítico. A coleta de estoque começa na primeira observação disponível com esta versão.

Os ensaios T07 e T08 são opcionais. Para produzir um relatório em uma pasta de saída nova, execute `node tests/experiments.cjs T07 1 t07-k1.json`. Use `base`, `controle`, `T07` ou `T08` e um fluxo de 1 a 10. O controle e a base devem coincidir byte a byte. A recuperação experimental considera apenas secas com pelo menos um dia crítico durante a seca. As crises posteriores têm registro próprio.

Para comparar os braços, execute `node tests/experiments-report.cjs <pasta>`. A pasta contém `base/`, `T07/` e `T08/`, cada uma com `k1.json` a `k10.json`, e os resumos históricos em `validacao-t07-t08/historico/` (11–60) e `validacao-t07-t08/` (111–160). A saída inclui `comparacao.tsv`, `comparisons.json`, `neutral.json` e `pairs.json`. As metas e margens são referências para decisão humana.

---
title: Vision Studio
subtitle: Manual do Usuário
edition: Edição 1.0 · Dezembro de 2026
lang: pt-BR
figure: Figura
contents: Sumário
file: Vision_Studio_Manual_do_Usuario_PT-BR.pdf
description: Criação de configurações de projeto e de tester para a plataforma de teste de câmeras e execução delas na bancada de teste.
---

# Sobre este manual

O Vision Studio é o editor de configurações da plataforma de teste de câmeras. Com ele você
cria dois tipos de arquivo:

* uma **configuração de projeto** (project configuration), que descreve um projeto de câmera:
  seus modos, modelos de câmera, hardware, informações de frame, injeção de falhas e
  monitoramento I2C;
* uma **configuração de tester** (tester configuration), que descreve a bancada de teste de um
  projeto: os modos, modelos de câmera, canais e canais virtuais que a bancada usa, no formato
  da Camera Test Platform (CTP).

Quando uma configuração de tester está completa, o Vision Studio a envia ao backend de visão e
passa para o **modo Run**, no qual você controla e acompanha a bancada em execução.

Este manual é destinado aos engenheiros de teste que criam e executam essas configurações. Os
nomes de botões, menus e campos aparecem em **negrito**, exatamente como o software os mostra.
O software está em inglês, por isso esses nomes são iguais em todas as edições deste manual.

# Instalação e inicialização

## Modo desktop e modo web

O Vision Studio é um único programa que funciona de duas formas:

* **Modo desktop:** o editor abre em uma janela própria.
* **Modo web:** o programa disponibiliza o editor para um navegador
  (por padrão em `http://127.0.0.1:8080/`) e abre o navegador. Um ícone na bandeja do sistema
  oferece **Open Vision Studio in browser** e **Quit**.

O modo, as pastas e as configurações de rede vêm do arquivo INI ao lado do programa
(`VisionStudio.ini` no Windows, `vision-studio.ini` no Linux). As opções de linha de comando
têm prioridade: `--mode web|desktop`, `--port N`, `--host H`, `--no-browser` e
`--config <path>`.

## O arquivo INI

| Seção e chave | Significado |
| --- | --- |
| `[app] mode` | `desktop` ou `web` |
| `[app] ui_config` | Arquivo com as listas suspensas de **Settings** (pode estar em um compartilhamento de rede) |
| `[app] project_dir` | Pasta onde as configurações de projeto são salvas |
| `[app] tester_dir` | Pasta onde as configurações de tester são salvas |
| `[app] bitfile_dir` | Arquivos de bits do FPGA (`*.lvbitx`) oferecidos como **Bit File** |
| `[app] datalogger_dir` | Arquivos do datalogger (`*.json`) oferecidos como **Datalogger Configuration** |
| `[app] i2c_dir` | Arquivos de comandos I2C (`*.txt`) oferecidos como **I2C Commands File** |
| `[app] manual_dir` | Os manuais em PDF de **Help › User manual** (padrão `manual`) |
| `[desktop] width`, `height`, `maximized` | Tamanho da janela no modo desktop |
| `[web] host`, `port`, `open_browser` | Endereço do modo web. `host = 0.0.0.0` permite a conexão de outros PCs |
| `[nats] url` | Servidor NATS do backend de visão, por exemplo `nats://127.0.0.1:4222` |
| `[nats] timeout_ms` | Quanto tempo **Start** espera pela resposta do backend |
| `[nats] monitor_url` | Página de monitoramento do servidor NATS, consultada ao abrir o programa. Sem resposta, o programa fica na tela de carregamento e abre sozinho assim que o servidor estiver em execução. O servidor precisa do monitoramento ativo (`nats-server -m 8222`). Padrão `http://<servidor>:8222/varz`; vazio = sem verificação, para um PC que só edita configurações |
| `[Topic Name] topic` | Primeira palavra de todo tópico NATS (padrão `vision`): com `topic = xyz` os comandos vão para `xyz.channel.connect`, `xyz.loadTesterConfig`, … |
| `[image] shared_memory` | Memória compartilhada da imagem ao vivo (padrão `Local\SharedImageMemory`) |

Por padrão, todas as pastas ficam dentro da pasta do programa, então a pasta portátil pode ficar
em qualquer lugar: para `C:\AutomationTools\VisionStudio-portable\VisionStudio.exe` as
configurações ficam em `C:\AutomationTools\VisionStudio-portable\configurations\project_configuration`,
`…\tester_configuration` e `…\i2c_configuration`, os arquivos de bits em
`C:\AutomationTools\VisionStudio-portable\configurations\fpga_bitfile` e os arquivos de datalogger em
`…\datalogger_configuration`.

Os caminhos são relativos à pasta do arquivo INI. Se um valor for inválido, o Vision Studio
mostra as linhas ignoradas em uma caixa de diálogo e usa o valor padrão para elas.

> **Observação:** Somente o PC que executa o Vision Studio pode salvar arquivos. Colegas que
> abrem o editor pela rede no modo web podem ver as configurações, e o **Save** deles faz o
> download do arquivo.

# A tela inicial

O Vision Studio inicia sem nenhum arquivo aberto. A tela inicial oferece:

* **New Project** e **Open Project…** para configurações de projeto;
* **New Tester** e **Open Tester…** para configurações de tester;
* os arquivos mais recentes das pastas de projetos e de testers (clique em um para abri-lo).

![A tela inicial](images/01_start_screen.png)

**File › Close** volta para a tela inicial. **Save**, **Validate** e **Undo** ficam desativados
até que uma configuração seja aberta.

# A janela principal

![A janela principal com uma configuração de projeto](images/02_main_window.png)

A janela tem seis áreas:

1. **Barra de ferramentas** no topo: o menu **File**, **Save**, **Undo** / **Redo**
   e **Start**. À direita ficam o nome do arquivo da configuração aberta, a troca
   de tema, o botão **Details** e o botão **Help** (**User manual**: este manual em cinco
   idiomas, aberto no navegador; **Info**: a versão do aplicativo, as compilações do front-end e do
   backend e as plataformas compatíveis; **Support**: o formulário de suporte da sua equipe).
2. **Árvore de configuração** à esquerda. Cada parte da configuração é um nó. O
   **Build guide** abaixo da árvore mostra o que ainda falta.
3. **Editor** no centro. Mostra os campos do nó selecionado. A trilha de navegação acima dele
   mostra onde o nó está.
4. **Painel de detalhes** à direita (**F1**). Explica o nó selecionado e o campo em que você
   está: significado, tipo, valores permitidos, exemplo e a chave no arquivo JSON salvo.
5. **Painel inferior** com as abas **Problems**, **JSON Preview** e, para testers, **Backend**.
6. **Barra de status** na parte de baixo: a pasta de gravação, o número de erros e avisos e o
   estado da execução.

## Converter planilha em projeto

**Arquivo › Convert Sheet to Project…** transforma a **Camera Config Sheet** dos arquitetos em um novo projeto.

- **Excel file (.xlsx)**: solte o arquivo ou escolha-o (Google Sheets: Arquivo › Fazer download › Microsoft Excel).
- **Google Sheets link**: cole o link e pressione **Convert**. A planilha é lida com a conta de serviço do
  Config Manager (compartilhe-a com o e-mail dela como Leitor); uma planilha compartilhada como "Qualquer
  pessoa com o link pode ver" funciona sem isso. Requer o programa (desktop ou modo web no PC dele).

O relatório lista os modelos de câmera e linhas lidos, **erros** (por aba e célula, p. ex. um modelo de
câmera ausente na aba Camera, um valor hex inválido, uma linha de Embedded Lines sem saída em Frame
Outputs) e **avisos**. Sem erros, **Open as new project** o abre no editor, sem salvar, como
`<projeto>_v<versão>.json`; ele é validado como qualquer projeto.

Diferenças em relação à especificação (schema 1.0.0), para abrir sem alterações aqui: as regras de
Reaction Analysis vão para Fault Injection › Reaction Analysis da câmera, o Frame Analysis Worker é salvo
como `FM Worker` e uma placa PassthroughMode em `passthroughMode`.

## Config Manager (repositório compartilhado de configurações)

**Arquivo › Config Manager…** mantém configurações versionadas em um repositório compartilhado no
Google Drive, para que todos os sites usem a mesma configuração controlada. O repositório é uma pasta
em um drive compartilhado:
`<Project Code> / <Project Name> / <Host Name> / <Version> / <Description>` contém os arquivos de
projeto, tester, I2C e (opcional) bit file da FPGA, um `Readme.txt` e um `manifest.json`.

| Papel | Senha no rodapé | Pode |
| --- | --- | --- |
| User | nenhuma | navegar, ler o Readme, importar |
| Super user | senha de Super user | + enviar |
| Admin | senha de Admin | + excluir, alterar senhas |

- **Import**: abra a árvore até uma versão, leia o Readme e pressione **Import**. Os arquivos são
  copiados para as pastas definidas no INI (`[app] project_dir`, `tester_dir`, `i2c_dir`, `bitfile_dir`) – a tabela de arquivos mostra antes o tipo e a pasta de destino de cada um; arquivos existentes são
  listados e só substituídos após confirmação.
- **Upload**: preencha Project Code, Project Name, Host Name, Description e Version (`1.0.0`; **Next**
  sugere a próxima livre), escolha ao menos um arquivo de projeto, tester e I2C (**Add file** para mais;
  o bit file é opcional), escreva o Readme e pressione **Upload**. Uma versão existente não pode ser
  sobrescrita. Se algo falhar no meio, nada é mantido.
- **Delete** (Admin) move o item para a lixeira do Drive (recuperável por 30 dias).
- **Passwords**: na primeira vez qualquer pessoa define as senhas de Admin e Super user; depois só um
  Admin pode alterá-las. Ficam como hashes com salt na pasta `Users` do repositório, iguais para todos os sites.
- Cada envio adiciona uma linha à planilha Google **Configuration Index** (para o Looker Studio);
  excluir a remove.

Configuração (uma vez por PC de bancada): uma conta de serviço do Google Cloud com a Drive API ativada,
adicionada ao drive compartilhado como Content manager; sua chave JSON ao lado do programa; no INI:

```ini
[config_manager]
credentials    = service-account.json
root_folder_id = <ID do link da pasta …/folders/<ID>>
```

A senha protege os botões; quem acessa o repositório é decidido por quem tem o arquivo de chave.
O Config Manager funciona no PC que executa o programa (também no modo web).

## Identidade visual: nome e ícone

`branding.ini` ao lado do programa (ou `--branding <caminho>`) define o nome do aplicativo, a
segunda linha do cabeçalho e o logotipo. Reinicie o programa após alterá-lo.

```ini
[branding]
name     = ACME Camera Lab
subtitle = Bench Setup
icon     = branding/logo.png
```

| Chave | Significado |
| --- | --- |
| `name` | Título da janela, cabeçalho, tela inicial, aba do navegador, ícone da bandeja e mensagens (padrão *Vision Studio*) |
| `subtitle` | Segunda linha do cabeçalho; vazio para nenhuma (padrão *Camera Configuration Editor*) |
| `icon` | Arquivo do logotipo: `.png`, `.ico`, `.svg`, `.jpg`, `.gif` ou `.webp`, até 2 MB, relativo a `branding.ini`. O ícone da janela, da barra de tarefas e da bandeja precisa de `.png` ou `.ico`; os outros formatos aparecem só no aplicativo. Vazio: o ícone embutido |

O ícone do próprio `VisionStudio.exe` (no Explorer) faz parte do programa e não muda.

## Trabalhando com a árvore

Os nós são adicionados, duplicados e excluídos somente pelo menu do nó. Abra-o com um
**clique com o botão direito** em um nó ou, quando a árvore tiver o foco do teclado, com
**Shift+F10**, a tecla de menu ou **Insert**. O menu oferece apenas o que é permitido naquele
ponto.

![O menu do nó de um modelo de câmera](images/03_context_menu.png)

* Use as setas para percorrer a árvore; **→** e **←** expandem e recolhem os nós.
* Um nó vazio mostra uma dica de uma linha com o que o menu dele pode adicionar.
* Itens que já existem aparecem como *already present* e não podem ser adicionados duas vezes.

## Desfazer, temas e pré-visualização JSON

* **Undo** (**Ctrl+Z**) e **Redo** (**Ctrl+Y**) valem para todas as alterações. Digitar em um
  mesmo campo conta como uma única etapa.
* Os botões de sol e lua alternam entre o tema claro e o escuro.
* **JSON Preview** no painel inferior mostra o JSON do nó selecionado ou do arquivo inteiro,
  exatamente como **Save** vai gravá-lo.

# Criando uma configuração de projeto

Escolha **New Project** na tela inicial ou **File › New › Project**. Um projeto novo contém
apenas as informações do projeto.

1. **Informações do projeto.** Preencha **Project Name**, **Version** (no formato `V.x.y.z`,
   por exemplo `V.1.0.0`), **Author**, **Email Address** e **Date**.
2. **Modos do projeto.** Clique com o botão direito no projeto e escolha **Add Project Modes**.
   Depois clique com o botão direito em **Project Modes** e adicione **CaptureMode** e/ou
   **PassthroughMode**. Cada modo tem uma lista de **Features**, por exemplo *DataLogger*,
   *FaultInjection* ou *EMCfeature*.
3. **Modelos de câmera.** Clique com o botão direito no projeto e escolha
   **Add Camera Models**, depois **Add Camera Model**. Preencha os parâmetros: modelo, sensor de
   imagem, formato de pacote, CI serializador e tensão de operação.
4. **Hardware e informações de frame.** Todo modelo de câmera novo já contém os nós
   **Hardware** e **Frame Information**.
5. **Opcional:** adicione **Fault Injection** e **I2C Monitoring** ao modelo de câmera.
6. Pressione **F5** para validar e **Ctrl+S** para salvar.

![Um modo e suas features](images/04_mode_features.png)

## Parâmetros EMC

Os cinco parâmetros EMC de um modelo de câmera (**Imager I2C Address**, **EEPROM Length**,
**EEPROM Address(es)**, **Hash Register Address** e **Hash Length (bytes)**) só são usados
quando um modo do projeto ativa **EMCfeature**. Sem ela, a seção fica acinzentada e os valores
permanecem no arquivo, mas não são verificados.

## Hardware

Clique com o botão direito em **Hardware** para adicionar uma placa para cada modo:

* **Capture Hardware** (CaptureMode) tem um fabricante, um modelo de placa e um CI
  **desserializador** (deserializer).
* **Passthrough Hardware** (PassthroughMode) precisa de um CI **desserializador** e de um
  **serializador** (serializer). A tabela **GPIO Routing** liga as linhas GPIO entre eles;
  **Auto 1:1** a preenche para você.

![Hardware de passthrough com roteamento GPIO](images/05_passthrough_hardware.png)

O fabricante restringe a lista de modelos, e o modelo restringe a lista de CIs.

## Informações de frame

**Frame Information** contém os canais virtuais da câmera. Clique com o botão direito nele e
escolha **Add Virtual Channel**. Para cada canal virtual, informe o número do canal, um nome e
os limites de taxa de quadros, e preencha as tabelas:

* **Frame Outputs:** uma linha por saída, com **Data ID**, **Format**, **Width** e **Height**.
* **Embedded Lines:** linhas de metadados opcionais, por exemplo um cabeçalho.
* **Line 0 Fields:** os campos dentro da linha 0, com deslocamento e comprimento.

![Um canal virtual com saídas de frame e linhas embutidas](images/06_virtual_channel.png)

## Injeção de falhas

**Fault Injection** tem um subnó para cada modo do projeto.

**Reaction Analysis** (CaptureMode) contém regras. Clique com o botão direito para adicionar uma
regra. Cada regra tem um nome, uma descrição, um **Trigger** (gatilho) e uma **Expectation**
(resultado esperado):

* **Trigger:** o worker de origem (**I2C Worker**, **FM Worker** ou **GPIO Worker**), o nome do
  parâmetro, um operador (**Equal to**, **Less than**, **Greater than**), um valor de comparação
  e os dados do gatilho, uma transação I2C por linha.
* **Expectation:** o worker de origem, o nome do parâmetro, o operador, o valor de comparação e
  um tempo limite em milissegundos.

![Uma regra de análise de reação](images/07_reaction_rule.png)

Os valores I2C são escritos como endereço do escravo, endereço do registrador e dados, por
exemplo `0x90,0x2E,0x0E` para um registrador de 8 bits ou `0x6C,0x4D,0x25,0x0A` para um
registrador de 16 bits. Outros formatos geram um aviso.

**Passthrough Faults** (PassthroughMode) contém as falhas **Embedded Line Injection** e
**I2C Injection**. Selecione uma linha para editar as demais configurações no painel lateral ao
lado da tabela.

![Falhas de passthrough](images/08_passthrough_faults.png)

Um modelo de câmera sem falhas é salvo com um `"faultInjection": {}` vazio.

## Monitoramento I2C

**I2C Monitoring** descreve quais registradores a bancada lê e verifica durante um teste. Suas
tabelas são **Register Monitor**, **Error Counters** e **Temperature Monitor**. Cada monitor de
registrador tem endereço do escravo, registrador(es), máscara, valor esperado, **Link**
(**Link A**, **Link B** ou **None**) e modo de bits.

![Monitoramento I2C](images/09_i2c_monitoring.png)

## Duplicação

**Duplicate** (**Ctrl+D**) copia um modelo de câmera ou um canal virtual com todos os seus
filhos.

# Validação e o painel Problems

Toda alteração é verificada na hora, mas o Vision Studio só mostra uma mensagem quando ela é
útil:

* Um campo mostra o seu erro depois que você o editou ou saiu dele.
* **Validate** (**F5**), **Save** e a abertura de um arquivo mostram todos os problemas
  restantes.
* A barra de status sempre mostra o número real de erros e avisos.

![Um erro no campo e no painel Problems](images/10_validation_problems.png)

Os problemas aparecem ao lado do campo, em vermelho na árvore e no painel **Problems**. Clique
em um problema para ir direto ao campo ou à célula da tabela. O painel **Details** explica o
formato esperado e sugere uma correção.

**Erros** (vermelho) precisam ser corrigidos. **Avisos** (âmbar) indicam valores permitidos,
mas incomuns, por exemplo um valor que não está na lista de Settings.

# Salvar e abrir

**Save** (**Ctrl+S**) nunca pergunta o nome do arquivo. Ele grava
`<Project Name>_v<version>.json` na pasta de projetos. Um projeto `sample` com versão
`V.1.0.0` é salvo como `sample_v1.0.0.json`.

* Salvar novamente substitui o arquivo aberto sem perguntar.
* Se você mudar o nome ou a versão, o próximo Save grava um arquivo **novo** e mantém o
  antigo. Até lá, o nome do arquivo na barra de ferramentas mostra `antigo → novo`.
* Se a pasta já tiver outro arquivo com o mesmo nome, o Vision Studio pergunta antes de
  substituí-lo.
* **File › Open** lista as configurações da pasta, das mais recentes para as mais antigas, com
  um filtro. **Browse…** abre um arquivo de qualquer outro lugar.
* Você também pode arrastar um arquivo `.json` para a janela para abri-lo.
* O trabalho não salvo é mantido como rascunho de recuperação. Na próxima inicialização, o
  Vision Studio oferece restaurá-lo.

# Configurações

**File › Settings…** (**Ctrl+,**) gerencia as listas por trás das listas suspensas do editor:

| Seção | Usada por |
| --- | --- |
| Mode features | Project Modes › Features |
| Imagers | Camera Model › Imager |
| Camera serializers | Camera Model › Serializer IC |
| Hardware | Capture e Passthrough Hardware: fabricante, modelo, CIs serializador e desserializador |
| Image formats | Camera Model › Packet Format e Frame Outputs › Format |
| Data types | Frame Outputs › Data ID |
| Device modes | Modelo de câmera do tester › Device Mode |
| FPGA board defaults | Modelo de câmera do tester › FPGA Board Defaults |
| Debayer configurations | Canal virtual do tester › Debayer Configuration |

As alterações passam a valer quando você pressiona **Apply**. Toda lista suspensa termina com
**Edit list in Settings…**, que abre a seção correspondente. Se você renomear um valor usado
pela configuração aberta, o Vision Studio oferece atualizar todos os usos de uma só vez.

## Padrões da placa FPGA

Uma entrada por placa: **Board Name**, frequência do clock de referência SI e SO (Hz), número de
frames no DMA, janela de sincronização de frames, tolerância de sincronização (µs), profundidade
da FIFO LLP e os **Routing Signals** (origem → destino, por exemplo `PXI_Trig1 → Start_Trig`).

![Configurações: padrões da placa FPGA](images/11_settings_fpga.png)

## Configurações de debayer

Cada configuração tem um nome, a largura e a altura da imagem, um **Input Format** e um
**Output Format** (formato de imagem, parâmetro do formato, tamanho dos dados, profundidade de
bits por canal, big endian), um parâmetro de conversão, o dispositivo preferido e o alternativo
(GPU ou CPU) e o tipo de imagem.

![Configurações: configurações de debayer](images/12_settings_debayer.png)

As listas ficam em `ui_config.json`. **Export** e **Import** copiam as listas entre
instalações, e **Reset to defaults** restaura as listas originais. No modo web, somente o PC
que executa o Vision Studio pode alterá-las; os outros PCs as veem apenas para leitura.

# Criando uma configuração de tester

1. Escolha **New Tester** na tela inicial ou **File › New › Tester**. Primeiro, o Vision Studio
   pede a **configuração de projeto** à qual o tester se refere. Escolha-a na lista e
   pressione **Create tester**.

   ![Escolhendo o projeto de um novo tester](images/13_new_tester_pick_project.png)

2. Preencha o nó do tester: **Application Name**, **Version**, **Author**, **Email Address** e
   **Date**.
3. Clique com o botão direito no tester e escolha **Add Mode**. A lista oferece os modos do
   projeto. Cada modo pode ser adicionado uma vez. **Multiple Display** só aparece quando o projeto
   habilita o recurso EMC, e só no CaptureMode; é salvo como `multiple_display` (false se não for
   ativado). Se estiver ativado, o backend mostra as imagens em janelas próprias: no modo Run,
   escolher um canal virtual não envia Show Image nem Refresh Image, e Image Display não mostra
   imagem ao vivo.
4. Clique com o botão direito no modo e escolha **Add Camera Model**. Selecione o modelo de
   câmera do projeto e preencha os dados da bancada: **Device Manufacturer**,
   **Device Model**, **Device Resource** (por exemplo `PXI1Slot2`), **Bit File**,
   **Datalogger Configuration** e **FPGA Board Defaults**. O **Device Mode** é definido pelo
   nome do arquivo de bits.

   ![Um modelo de câmera do tester](images/14_tester_camera.png)

5. Clique com o botão direito no modelo de câmera e escolha **Add Channel**. No PassthroughMode
   o item é **Add Channel Pair**: um canal de entrada (SI) e o canal de saída (SO) para o qual
   ele é repassado. Cada canal vem com um **I2C Worker**.

   ![Um par de canais no PassthroughMode](images/15_tester_channel_pair.png)

6. Clique com o botão direito no canal e escolha **Add Virtual Channel**. Cada canal virtual vem
   com um **Frame Analysis Worker**.
7. Pressione **F5** para validar e **Ctrl+S** para salvar. O arquivo recebe o nome
   `<Application Name>_v<version>.json` e é gravado na pasta de testers.

## Duplicando canais

**Duplicate** (**Ctrl+D**) em um canal cria uma cópia com os mesmos valores, o mesmo I2C worker
e os mesmos canais virtuais. A cópia recebe o próximo canal livre (SI0 → SI1 → SI2 …) e um
nome numerado (CH0 → CH0 (1) → CH0 (2) …). No PassthroughMode, a saída também recebe o próximo
canal SO livre. Quando todos os canais estão em uso, o Vision Studio recusa com uma mensagem.

![Duplicando um canal](images/16_channel_menu_duplicate.png)

## O I2C worker

O **I2C Worker Mode** é **Monitoring** ou **Monitoring & Checking**. Com
**Monitoring & Checking**, o editor mostra a **I2C Checking Config**: os **Register Monitor**,
**Error Counters** e **Temperature Monitor** que o worker verifica. Eles começam como uma cópia do
I2C Monitoring do modelo de câmera do projeto e podem ser editados aqui para este tester: a
primeira edição cria a cópia própria do tester, salva no arquivo do tester. O projeto nunca é
alterado. **Reset to project** volta ao I2C Monitoring do projeto.

![O I2C worker com Monitoring & Checking](images/17_i2c_worker_checking.png)

## Canais virtuais

Um canal virtual do tester seleciona um canal virtual do modelo de câmera do projeto e uma
**Debayer Configuration** das configurações.

![Um canal virtual do tester](images/18_tester_vc.png)

## O que o Save acrescenta

Um arquivo de tester é autossuficiente. Ao salvar, o Vision Studio também grava os valores que
já existem em outros lugares: o hardware, o sensor de imagem e as informações de frame do
projeto; os padrões da placa FPGA e as configurações de debayer das configurações; e os
caminhos completos do arquivo de bits, do datalogger e dos arquivos I2C. As chaves de um
arquivo aberto que o Vision Studio não edita são gravadas de volta sem alteração.

# Iniciando uma execução de teste

**Start** fica na barra de ferramentas e só está ativo enquanto uma configuração de tester estiver aberta.
**Validate** (**F5**) e **Camera Flashing…** ficam no menu **File**.

Quando você pressiona **Start**, o Vision Studio:

1. espera até que o projeto e as pastas da bancada do tester sejam carregados;
2. recusa o início se o projeto não puder ser lido ou se a configuração tiver erros (nesse
   caso nada é enviado);
3. envia a configuração completa do tester ao backend como uma requisição NATS no assunto
   (subject) `vision.loadTesterConfig`. O conteúdo é exatamente o JSON que o Save grava.

A resposta aparece na aba **Backend** do painel inferior, com horário, assunto e tempo de ida e
volta, e também como uma notificação curta.

![A resposta do backend depois de Start](images/19_started_backend_tab.png)

* Uma resposta JSON com `"status": "error"`, `"failed"` ou `"nok"`, ou com `"ok": false` ou
  `"success": false`, significa que o backend recusou. A `message` dela é exibida e o editor
  continua no modo de edição.
* Qualquer outra resposta significa que a execução começou. **Start** vira **Stop** e a barra
  de status mostra **Running**.
* Se nenhum backend responder (nenhum destinatário, tempo esgotado ou servidor inacessível), o
  Vision Studio informa isso e **Start** continua disponível.

**Stop** envia `vision.stop` com conteúdo vazio `{}` ao backend (resposta
`{"status":200,"data":{"status":"stopped"}}`) e encerra a execução. Se o backend não confirmar,
a execução termina mesmo assim no Vision Studio e a aba Backend informa isso. Abrir outra
configuração também encerra a execução (sem mensagem ao backend).

**Ao fechar o Vision Studio** (a janela, ou **Quit** na bandeja no modo web) é enviado
`vision.close` `{}`, que fecha o backend também. O Vision Studio espera a resposta por no máximo
3 segundos.

**Estado do backend.** A barra de status mostra o estado do backend. O Vision Studio pergunta em
`vision.healthCheck` (conteúdo `{}`) ao iniciar, 20 segundos depois de enviar **Start** e a cada 5 minutos; clique no item para perguntar
agora. A resposta `{"application_active":…,"timestamp":…,"healthy":…}` aparece assim:

| Barra de status | Significado |
| --- | --- |
| Backend healthy (verde) | `application_active` e `healthy` são true: o backend está rodando e seus workers estão ativos (placa FPGA inicializada) |
| Backend running · workers not active (âmbar) | o backend está rodando, `healthy` é false |
| Backend: not running (vermelho) | `application_active` é false |
| Backend: no reply (vermelho) | nenhuma resposta do servidor NATS ou do backend |

A dica mostra os dois valores e o horário do backend. A aba Backend lista as consultas manuais e
cada mudança de estado, não cada consulta de 5 minutos.

# Modo Run

Enquanto uma execução estiver ativa, a configuração fica bloqueada:

* O tester, o modo e todos os outros nós aparecem acinzentados. Nada pode ser adicionado,
  duplicado, excluído, desfeito ou editado. O menu do nó mostra *Locked while running*.

![O nó do tester bloqueado no modo Run](images/20_run_locked_root.png)

Modelos de câmera e canais ganham páginas extras. Os comandos delas vão para o backend de visão
como requisições NATS. A aba **Backend** lista cada comando com a requisição e a resposta do
backend. Se o backend recusar ou não responder, uma notificação explica o motivo e o estado não
muda.

> **Observação:** O **Camera Model Name** e o **Channel Name** são enviados como `cameraModel` e
> `channel` e fazem parte dos assuntos NATS. O Camera Model Name não pode conter espaços,
> pontos, `*` nem `>`.

## Modelo de câmera: Status

* **Connect All** conecta todos os canais do modelo de câmera (`vision.channel.connect`). A
  resposta também traz o tempo do primeiro frame de cada canal.
* **Start Logging** / **Stop Logging** (`vision.logging.startStop`) e, durante a gravação,
  **Pause Logging** / **Resume Logging** (`vision.logging.pauseResume`).
* **Start Continuous Monitoring** / **Stop Continuous Monitoring** ligam ou desligam a
  verificação I2C de cada canal (`vision.channel.i2cCheck`, uma requisição por canal).
* Indicadores mostram o estado de conexão, gravação e monitoramento.
* **Streaming status** mostra um bloco por canal, sob a sua placa. Cada canal virtual é uma linha
  com a taxa de quadros (grande, com a tendência do último minuto), frames, tamanho, taxa de bits e
  frames perdidos. Um resumo acima conta os canais por estado; a cor e o rótulo do bloco indicam
  o estado:
  * **Streaming** (verde): chegaram informações de frame nos últimos dois segundos.
  * **Dropping frames** (âmbar, ▲): o contador de frames perdidos subiu nos últimos 10 segundos.
    **Frame errors** no bloco abre a página Frame Analysis Worker do modelo de câmera.
  * **No data** (cinza): sem informações de frame há mais de dois segundos; os últimos valores
    ficam, acinzentados. **Connect** no bloco conecta o canal de novo.
  * **Not connected**: nenhuma informação de frame desde o Start.

  Os canais na árvore mostram o mesmo estado com um pequeno ponto. **Show image** abre o primeiro
  canal virtual do canal, **Channel status** a sua página Status. **Table** volta à visão em árvore
  anterior (placa › canal › VC › valores); a escolha fica salva. O Vision Studio escuta
  `vision.frameInfo.<Camera Model Name>.*` e atualiza os valores até dez vezes por segundo;
  **Live** ao lado do título indica que ele está escutando.

![A página Status de um modelo de câmera com informações de frame ao vivo](images/21_run_camera_status.png)

## Modelo de câmera: Pulse

A página **Pulse** (só modelos de câmera em CaptureMode) configura a geração de pulsos de um canal do modelo de câmera:

* **Channel**, **Pulse Mode**, **T High** e **T Low** em unidades de 0,1 µs (10000 = 1 ms; o
  valor em µs aparece ao lado do campo), **SerDes ID**, **GPIO** e as doze caixas
  **Output Enable** de 0 a 11.
* **Update** envia a configuração (`vision.set.pulse.configuration`). O indicador mostra se o
  backend a aceitou como válida.
* **Start** e **Stop** iniciam e param o pulso (`vision.start.pulse`, `vision.stop.pulse`).

![A página Pulse de um modelo de câmera](images/23_run_camera_pulse.png)

## Modelo de câmera: Reaction FuSa

Quando o modelo de câmera do projeto tem regras de análise de reação (**Fault Injection › Reaction
Analysis**, CaptureMode), o modelo de câmera do tester ganha um nó **Reaction FuSa** e as regras são
salvas no arquivo do tester como `reactionAnalysis`. No tester as regras são somente leitura:
edite-as no projeto. Sem o arquivo do projeto, são usadas as regras salvas no tester.

No modo Run, a página **Reaction FuSa** do nó permite escolher uma regra (**Reaction Rules
(FuSa)**) e um **Channel**, mostra a regra (nome, descrição, trigger e expectativa) e a verifica com
**Check FuSa**: `vision.channel.fusaCheck`
`{"reaction_analyzer_config":<regra>,"channelName":"CH0","cameraModel":"Renault"}`. A resposta
`{"fusa_time":22,"status":"passed","data":"DEBA","code":200}` preenche **Time taken for Reaction
(FuSa Time ms)**, **Status** (com os dados como bytes, por exemplo `0xDE, 0xBA`) e a luz **Pass_Fail** (verde aprovado, vermelho reprovado). Cada
verificação aparece na aba Backend.

## Modelo de câmera: Fault Injection (PassthroughMode)

Quando o modelo de câmera do projeto tem falhas de PassthroughMode (**Fault Injection › Passthrough
Faults**), um modelo de câmera do tester em PassthroughMode ganha um nó **Fault Injection** com
**Embedded Line Injection** e **I2C Injection**. As falhas são somente leitura no tester (edite-as
no projeto) e não são salvas no arquivo do tester. Os números aparecem como na bancada: endereços,
data identifier, posição e posição do CRC em hexadecimal; canal virtual `0xFF` significa todos.

No modo Run:

- **Embedded Line Injection**: escolha uma falha e pressione **Enable Fault**:
  `vision.faultInjection.setEmbeddedLineFault`
  `{"cameraModel":"SVS","fault":{<falha>},"enableFault":true}`. A resposta `{}` a marca como ativa.
- **I2C Injection**: marque uma ou mais falhas (**Select all** marca todas); as falhas marcadas são
  mostradas abaixo e **Enable** as envia como uma lista: `vision.faultInjection.setI2CFault`
  `{"cameraModel":"SVS","fault":[<falha>, …],"enableFault":true}`.
- **Disable** envia novamente as falhas ativas com `"enableFault":false`.

Cada requisição e resposta aparece na aba Backend; uma requisição recusada mantém o estado e mostra
a mensagem do backend.

## Modelo de câmera: Frame Analysis Worker

A aba **Frame Analysis Worker** mostra os erros de frame encontrados pelo worker de análise de
frames do backend. **Fetch** consulta cada canal do modelo de câmera
(`vision.errorInfo.frameErrorMonitoring` `{"cameraModel":"sample","channel":"front","option":"500"}`,
uma solicitação por canal). **Enable Auto Fetch?** repete a consulta a cada **Interval (Sec)**
segundos (padrão 20) enquanto a aba está aberta; **Clear** esvazia a página. As consultas manuais
aparecem na aba Backend.

Os erros aparecem como **blocos**, um por canal:

* O selo no topo: **No errors** (verde), **N errors** (vermelho, ▲), **Failed** (a consulta desse
  canal falhou; a mensagem do backend é mostrada) ou **Not fetched**. Acima dos blocos, um resumo
  conta os canais com e sem erros.
* **Erros por tipo** (o texto antes dos dois-pontos, por exemplo *CRC Error*), os mais frequentes
  primeiro, com quantas vezes ocorreram e quando ocorreram pela última vez (horário deste PC).
* **Latest**: as cinco entradas mais recentes (hora e *Error: Message*); **Show all N** lista todas.

**Table** (no alto, à direita) muda para a lista de todos os canais juntos, os mais recentes
primeiro: **Timestamp** (horário deste PC), **Error** (erro e mensagem, por exemplo *CRC Error: 26
ocurrencies in the last second*) e **Channel**. **Tiles** volta; a escolha é lembrada.

O nó **Frame Analysis Worker** de um canal virtual tem a mesma página (ao lado da sua
Configuration), só para o próprio canal: um bloco.

## Canal: Status

* **Streaming status** (no topo): o bloco deste canal, como na página Status do modelo de
  câmera. **Connect** conecta este canal.
* **First valid frame:** o **First Frame time (ms)** do canal, preenchido por **Connect** e
  **Connect All**.
* **Camera power:** **State** (Enable ou Disable), **Execute** e a **Response** do backend.
* **Send file:** escolha um arquivo de texto I2C da pasta I2C (o caminho completo é exibido) e
  pressione **Execute**. **Completed?** acende quando o arquivo foi enviado; **Response**
  mostra os bytes de resposta do backend em hexadecimal e decimal, por exemplo `0x2C (44)`.
* **Power measurements:** **Get Voltage** e **Get Current**.

![A página Status de um canal](images/22_run_channel_status.png)

## Canal: I2C Transaction

Uma leitura ou escrita I2C no canal: **Slave Address** (hex), **Mode** (endereço de registrador
de 8 Bit ou 16 Bit), **Operation** (Read ou Write), **Number of Bytes to Read**, **Input Data**
(bytes em hex) e **Execute**. A resposta do backend aparece em **Response**.

![A página I2C Transaction de um canal](images/24_run_channel_i2c.png)

> **Observação:** Os comandos do canal usam estes assuntos NATS: `vision.channel.getFirstFrame`,
> `vision.channel.powerEnable` / `vision.channel.powerDisable` (conforme o **State**),
> `vision.channel.sendI2CFile` (com o caminho completo do arquivo), `vision.channel.getVoltage`,
> `vision.channel.getCurrent` e `vision.channel.sendI2C`. A resposta I2C aparece em hexadecimal e
> decimal, por exemplo `0x37 (55)`.

## I2C worker: log de medições

No modo Run, o **I2C Worker** de um canal tem as páginas **Configuration**, **I2C Transactions**,
**Register Monitoring**, **Error Count** e **Temperature**. Elas mostram o que o backend registra
para este canal no seu banco de medições:

* **Fetch Options** (**Latest 500**, **Latest 5000**, **Latest 10000** ou **All**), **Enable Auto Fetch?** com
  **Interval (Sec)** e **Fetch**. Cada página envia uma consulta em
  `vision.measurements.query_measurements` pelas linhas deste canal (o **Channel Name**) e as
  mostra das mais recentes para as mais antigas. A busca automática roda enquanto a página está
  aberta.
* **I2C Transactions:** data e hora, comando (endereço do escravo e registradores), operação e
  saída do escravo.
* **Register Monitoring:** data e hora, comando, saída do escravo, texto do erro e status. As
  linhas com falha aparecem em vermelho, e a linha acima da tabela as conta.
* **Error Count:** as mesmas colunas e o valor do contador.
* **Temperature:** um gráfico de cada sensor ao longo do tempo, com os limites mínimo e máximo
  como linhas tracejadas (passe o mouse para ver os valores), e uma tabela com a temperatura real,
  mínima e máxima, erro e status. Os limites vêm da linha registrada ou, se não houver, da linha
  do **Temperature Monitor** cuja **Description** corresponde ao sensor.

![A página Temperature de um I2C worker](images/25_run_worker_temperature.png)

## Canal virtual: Image Display

No modo Run, um **canal virtual** tem as páginas **Configuration**, **Image Display**,
**Embedded Line Info** e **Frame Analysis**.

* **Save Image** salva o quadro atual como bitmap, **Save Raw** como dados brutos (big endian,
  `.bin`). O backend salva os dois na pasta de **Save to**, uma pasta no PC do backend (padrão
  `C:\log`; o Vision Studio lembra a última).
* Ao selecionar um canal virtual no modo Run, o Vision Studio muda a exibição de imagem do backend
  para ele. **Show Image** faz isso de novo manualmente. Quando o **Streaming Mode** do canal é
  **Single**, um **Refresh Image** é enviado em seguida, para mostrar o quadro do novo canal.
* Com **Live** marcado, o visualizador mostra a imagem ao vivo do backend, redesenhada a cada
  33 ms a partir da memória compartilhada neste PC. A largura e a altura vêm do canal virtual na
  configuração do testador. Desmarque **Live** para ver a última imagem salva.
* **Refresh Image** mostra o quadro mais recente sem salvá-lo. Só fica disponível quando o
  **Streaming Mode** do canal é **Single**; em **Continuous** fica desativado.
* **Save Multiple** salva **# of Images** quadros um após o outro, no **Format** BMP, RAW ou
  BMP + RAW. Ele para no primeiro erro.
* Os arquivos salvos aparecem abaixo dos botões. A última imagem aparece no visualizador quando o
  Vision Studio consegue ler o arquivo (no mesmo PC ou por uma pasta compartilhada).
* Ferramentas à esquerda: **Zoom** (clique ou roda do mouse; Shift-clique reduz), **Ponteiro**
  (posição do pixel e valor RGB na linha abaixo da imagem), **Mover**, **Mira**, **Ajustar** e
  **1:1**.

![A página Image Display de um canal virtual](images/26_run_vc_image.png)

**Destacar a imagem.** No modo Run, clique com o botão direito em um canal virtual e escolha
**Pop out image** para ver a imagem ao vivo em uma janela própria (com as mesmas ferramentas de
zoom, ponteiro, arrastar e mira). No modo de streaming Single a janela tem **Refresh Image**; no
Continuous, não. A solicitação passa pela janela principal e aparece na aba Backend. Escolher outro
canal ou canal virtual na janela principal fecha a janela; escolher o modelo de câmera ou o próprio
canal a mantém aberta. Stop também a fecha.

## Canal virtual: Embedded Line Info

* **Get EL Info** lê a embedded line do quadro atual. **Response** mostra quantos itens chegaram.
  A tabela tem duas páginas: **EL Information** (nome, dados em hex, valor calculado) e
  **Bitwise Monitoring** (nome, hex, binário, erros). Linhas com erros aparecem em vermelho. Os
  valores brutos ficam em **EL Raw**, abaixo da tabela.
* **Save to CSV** salva a página exibida como arquivo CSV.
* **Save Lines** faz o backend salvar **# of Lines** embedded lines a partir de **Position** e
  mostra a resposta na tabela.

![A tabela Bitwise Monitoring de um canal virtual](images/27_run_vc_el.png)

## Canal virtual: Frame Analysis

**Frame Analysis** mostra **FPS**, **Frame Counter**, **Width** e **Height** deste canal virtual a
partir do log de medições do backend: os últimos 500 valores de cada um, buscados a cada
30 segundos enquanto a página está aberta (**Every 30 s**) e com **Refresh**. Cada sinal tem seu
próprio gráfico num eixo de tempo comum. Passe o mouse sobre um gráfico para ler os quatro valores
naquele instante. Desmarque a caixa de um sinal para ocultar o gráfico.

![A página Frame Analysis de um canal virtual](images/28_run_vc_frames.png)

> **Observação:** Os comandos do canal virtual usam estes tópicos NATS: `vision.channel.frameGrab`
> (Save Image, Save Raw, Save Multiple), `vision.show.imageDisplay`, `vision.image.refresh`, `vision.image.getELInfo` e
> `vision.image.saveEL`. Frame Analysis consulta `vision.measurements.query_measurements` pelo
> record `Frame_Measurement`.

# Open bench

Depois de **Start**, a barra de ferramentas alterna entre três visões da bancada em execução:

* **Cockpit**: uma parede de câmeras com os canais escolhidos e um painel lateral para o canal selecionado.
* **Classic**: a árvore e as páginas de execução descritas em *Run mode*.
* **Sequence**: o executor de sequências de teste (veja *Sequências de teste*).

**Start** sempre abre **Classic**.

## Escolher os canais

Na primeira vez que você escolhe **Cockpit** depois de **Start**, abre *Which cameras do you want to watch?*. Escolha até 4 canais, de
qualquer modelo de câmera. A prévia mostra a disposição: 1 canal ocupa a tela, 2 ficam lado a
lado e 3 ou 4 usam uma grade 2 × 2. **Show channels** envia `vision.channel.selection`
`{"cameraModel":"…","channels":[…]}` para cada modelo de câmera; as solicitações aparecem na janela
antes de serem enviadas. **Cancel** deixa a visão como estava e não avisa nada ao backend.
**Remember for this tester** pré-seleciona os mesmos canais da próxima vez. **Show channels** no
Cockpit abre a janela de novo a qualquer momento.

![Escolhendo os canais para o Cockpit](images/29_open_bench_picker.png)

> **Observação:** Por enquanto o backend grava uma imagem ao vivo. O primeiro canal aparece ao
> vivo; os outros blocos mostram as informações de frame e o botão **Show live here**, que passa a
> imagem ao vivo para aquele canal (`vision.show.imageDisplay`).

## Cockpit: a parede de câmeras

Cada bloco mostra a imagem do canal e, abaixo, as informações de frame (estado, tamanho, taxa de
bits, frames perdidos), com o fps no topo. Clique em um bloco para selecioná-lo: o painel lateral
passa a controlar esse canal:

* **Connect**, **Open viewer** e **All controls** (muda para Classic, na página Status do canal);
* **Camera power** liga/desliga, com tensão e corrente, medidas de novo a cada 10 segundos quando marcado;
* **First valid frame** com **Measure**;
* **I2C**: Read ou Write com endereço do escravo, modo de registrador, número de bytes e dados
  (`vision.channel.sendI2C`), com a resposta abaixo.

![A parede de câmeras com o painel lateral](images/30_open_bench_cockpit.png)

## O visualizador de imagem

Dê um duplo clique em um bloco (ou **Open viewer**) para ver o canal em tamanho cheio. As
ferramentas à esquerda dão zoom, movem, ajustam e mostram o pixel sob o cursor; **Thirds grid**,
**Clipping** e **Focus peaking** colocam guias sobre a imagem. À direita: o histograma,
*Live quality* (exposição, contraste, pixels estourados e esmagados, nitidez, verificação de imagem
congelada) e **Save image** / **Save RAW** (`vision.channel.frameGrab`, na pasta definida na página
Image Display do canal). **Camera wall** volta para a parede.

![O visualizador de imagem](images/31_open_bench_viewer.png)

# Sequências de teste

Uma sequência de teste é uma lista de passos que o Vision Studio executa sozinho no tester em
execução: energia, conexão, medição, stream, I2C, embedded line, injeção de falhas, verificações
FuSa, gravação da câmera, captura de imagens e verificações do operador. Cada resultado é conferido
com limites, e a execução termina com um veredito e um arquivo de resultado. As sequências são
arquivos `<sequenceId>_v<version>.sequence.json` na pasta de sequências (`[app] sequence_dir`); o
Config Manager as compartilha como projetos e testers.

## Escrever uma sequência

**New Sequence** na tela inicial (ou **File › New › Sequence**) pergunta para qual tester é a
sequência e começa com um smoke test do primeiro canal: ligar, esperar, tensão e corrente,
conectar, stream de 5 s, ler o ID do sensor, uma verificação de imagem, capturar uma imagem e, como
limpeza, desligar. **Open Sequence…** e os arquivos listados na tela inicial abrem uma existente.

![O editor de sequências](images/32_sequence_editor.png)

* **Steps** à esquerda rodam em ordem; os passos de **Cleanup – always runs** rodam no fim, também
  após uma falha ou **Abort**. Arraste um passo para movê-lo, ou use as setas (**Alt+↑/↓**). Os
  botões acima do passo duplicam, excluem ou desativam (**On**).
* **Add** coloca um novo passo depois do selecionado. Escolha o tipo:

![Adicionando um passo](images/33_sequence_add_step.png)

| Tipo de passo | O que faz |
| --- | --- |
| Hardware control | liga/desliga, conecta, mede tensão e corrente, primeiro frame válido |
| Frame analysis | escuta as informações de frame por um tempo: fps, tamanho, taxa de bits, frames perdidos |
| I2C transaction | uma leitura ou escrita I2C; confere os bytes lidos |
| Continuous monitoring | inicia ou para o monitoramento I2C de um ou de todos os canais, ou confere o que ele registrou: durante o passo, ou tudo desde o início |
| Logging | inicia, para, pausa ou retoma o registro de um modelo de câmera |
| Embedded line | lê um item da embedded line, ou salva linhas |
| Fault injection | liga ou desliga uma falha de Passthrough |
| FuSa check | executa uma regra de análise de reação do projeto |
| Camera flashing | SerDes, boot loader, apagamento e firmware, nesta ordem |
| Snap image / Show image | salva BMP / RAW, ou mostra um canal virtual ao vivo |
| Operator check | uma pergunta que o operador responde com Pass ou Fail |
| Wait | espera alguns milissegundos |

O registro e o monitoramento que uma sequência iniciou são parados quando ela termina, também após
uma falha ou **Abort**. Para deixá-los ligados, ajuste **When the sequence ends** do passo de início
para **Leave it on**.

* **What it does** traz os parâmetros do passo. Modelos de câmera, canais, falhas e regras são
  escolhidos a partir do tester (**Check against tester** no topo).
* **Expected results**: para cada resultado uma condição (**between**, **at least**, **at most**,
  **equals**) e seus valores. Um resultado sem condição é medido, mostrado e salvo assim mesmo.
* **If it fails, and details**: **On failure** (continuar ou parar a sequência), **Retries**,
  **Timeout (ms)**, **Requirement ID** e **Step ID**.
* **Settings**: ID, título e versão da sequência (que também formam o nome do arquivo), o tester e
  o que um passo com falha faz por padrão. **Variables**: nomes como `cam` e `ch`, usados como
  `${cam}` nos passos.

O selo no topo mostra **Ready to run** ou o número de problemas; os problemas aparecem abaixo dos
passos e levam ao seu passo. **Ctrl+Z** / **Ctrl+Y** desfazem e refazem, **Ctrl+S** salva na pasta de
sequências.

## Executar uma sequência

Abra o tester, clique em **Start** e escolha **Sequence**. **Open…** lista a pasta de sequências
(**Browse…** para outro arquivo). O arquivo é conferido primeiro com o tester em execução: um
arquivo com problemas os lista e não pode rodar. **Edit** abre a sequência no editor, conferida com
o tester em execução; ao salvar, a nova versão é carregada. **New sequence for this tester** começa
pelo smoke test.

**Run** inicia. Cada passo mostra seu tempo e fica verde (passou), vermelho (falhou) ou cinza
(pulado). Enquanto uma sequência roda, a troca de visão e **Stop** esperam por ela: **Pause** segura
antes do próximo passo, **Abort** interrompe o atual (os passos de limpeza ainda rodam). Uma
verificação do operador mostra a pergunta com a imagem ao vivo do canal; responda com **Pass** ou
**Fail**, ou com as teclas **P** e **F**. Sem resposta no tempo, o passo é pulado.

![Uma verificação do operador durante a execução](images/34_sequence_prompt.png)

## Resultados

No fim, a barra mostra o veredito (**Passed**, **Failed**, **Error** quando um passo não pôde
rodar, ou **Aborted**) e as contagens. Clique em um passo para ver a mensagem e cada medição com seu
limite e **OK** / **NOK**. **Save result** grava `<sequenceId>_<yyyymmdd_hhmmss>_result.json` com
cada passo, suas medições, limites e tempos. **Run again** repete.

![Uma execução terminada: o passo com falha se explica](images/35_sequence_result.png)

> **Observação:** Uma falha que a sequência ligou e não desligou é desligada depois dos passos de
> limpeza, como um passo extra *Switch off fault …*. Um firmware sendo gravado nunca é interrompido:
> Abort espera o fim. O formato completo do arquivo está em `docs/sequences.md`.

# Camera Flashing

**File › Camera Flashing…** abre a janela de gravação (flashing). Ela só fica disponível durante uma
execução (depois de **Start**) e sem sequência rodando; uma sequência também pode gravar (tipo de passo *Camera flashing*). A
janela é modal: o editor atrás dela só pode ser usado depois de fechá-la (**×** ou **Esc**).

1. **SERDES Initialization.** *Select Camera Model (Board Name)* lista os modelos de câmera do
   tester aberto; *Select Input Channel* lista depois os canais desse modelo. **Initialize
   SERDES** envia `vision.channel.connect` `{"cameraModels":"<modelo>","channelNames":["<canal>"]}`.
2. **Boot Loader Configurations.** Escolha o script do boot loader (**…**, só `.txt`) e clique
   em **Flash Boot Loader**: `vision.channel.sendI2CFile`
   `{"cameraModel","channelName","filepath":"<caminho completo>"}`, resposta `{"completed":true,"Response":[44]}`.
3. **Erase Flash memory.** O mesmo com o script de apagamento (`.txt`) e **Erase Flash**.
4. **Flash Firmware.** Escolha o firmware (`.bin`) e clique em **Flash Firmware**:
   `vision.channel.flashFW` `{"cameraModel","channelName","filepath"}`. Quando o backend
   responde *flashing started*, a barra **Progress** segue `number_of_bytes_written` /
   `total_byte` de `vision.cameraflash.progress`; `vision.cameraflash.complete`
   (`"completed?":true`) a encerra. Um `error_status` com `"status":true` marca a gravação como
   falha.

A luz redonda ao lado de cada botão mostra o resultado: preto = não executado, âmbar = em
andamento, verde = concluído, vermelho = falhou ou sem resposta. A área de mensagens embaixo lista
cada etapa e resposta; a aba Backend tem as solicitações e respostas completas.

> **Observação:** Os caminhos são enviados ao backend, que abre os arquivos; por isso precisam
> ser caminhos no PC do backend. No modo web um navegador não consegue informar o caminho de um
> arquivo: digite o caminho completo. Os caminhos ficam salvos para a próxima vez. Fechar a
> janela durante a gravação do firmware pede confirmação; o backend continua gravando.

# Atalhos de teclado

No macOS, use **Cmd** em vez de **Ctrl**.

| Teclas | Ação |
| --- | --- |
| Ctrl+N (no navegador: Alt+Ctrl+N) | Novo projeto |
| Ctrl+O | Abrir um projeto ou tester |
| Ctrl+S | Salvar |
| Ctrl+Z / Ctrl+Y | Desfazer / Refazer |
| F5 ou Ctrl+Enter | Validar |
| Clique direito, Shift+F10 ou Insert | Menu do nó: adicionar, duplicar, excluir |
| Ctrl+D | Duplicar modelo de câmera, canal virtual ou canal |
| Del (árvore com foco) | Excluir nó |
| ↑ ↓ ← → | Percorrer a árvore |
| F1 | Mostrar ou ocultar o painel de detalhes |
| Ctrl+, | Configurações |

# Solução de problemas

| Sintoma | O que fazer |
| --- | --- |
| **Save** baixa o arquivo em vez de gravá-lo | Você está usando o modo web de outro PC. Salve no PC que executa o Vision Studio. |
| A barra de status mostra *No folder access* | A página não tem um programa Vision Studio por trás. Inicie o programa e abra o endereço dele. |
| **Start** está desativado | Abra uma configuração de tester. Start não está disponível para projetos. |
| Aviso *… the values saved in this file are used* (projeto, padrões da placa FPGA, configuração de debayer) | Um arquivo de testador contém os valores do projeto, os padrões da placa FPGA e as configurações de debayer. Se o arquivo do projeto ou a entrada de Settings indicada faltar neste PC, o Vision Studio avisa e usa os valores salvos; **Start** continua funcionando. Adicione o projeto ou a entrada de Settings para editar esses valores novamente. |
| *Nothing is listening* ou tempo esgotado depois de **Start** | O backend de visão não está em execução ou `[nats] url` aponta para o servidor errado. Verifique o arquivo INI. |
| Um arquivo de bits gera um aviso | O arquivo de bits foi gerado para outra placa de captura ou densidade de IO. Escolha o arquivo correspondente. |
| Um valor de lista suspensa aparece como aviso | O valor não está na lista de Settings. Adicione-o em **Settings** ou escolha outro valor. |
| A porta web está ocupada na inicialização | Altere `[web] port` no arquivo INI ou feche o programa que usa a porta. |
| **Streaming status** continua vazio | Pressione **Connect All** primeiro. Se **Live** não aparecer, verifique `[nats] url` e se o Camera Model Name não tem espaços nem pontos. |

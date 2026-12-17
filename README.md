# XMeeting Notes

Gravador de reuniões para **Windows, macOS e Linux**, com login por qualquer conta Google.
Você entra na reunião, clica em **Nova reunião**, toma notas enquanto ela acontece e, depois, tem o
**áudio inteiro** salvo no computador, a **transcrição** (com o horário de cada fala) e o **resumo**
(decisões, próximos passos e tópicos).

O áudio completo da reunião fica sempre salvo no XMeeting. A transcrição e o resumo podem ser
feitos no próprio computador, de graça, ou pela IA que a pessoa já assina, com a chave dela:

| | No computador (grátis, nada sai da máquina) | Com a chave da pessoa |
|---|---|---|
| **Transcrição** | **Rápida** (Parakeet) ou **Máxima qualidade** (Whisper turbo) | Gemini ou OpenAI |
| **Resumo** | Ollama, se estiver instalado | Gemini, OpenAI ou Claude |

Cada conta Google consome só as próprias chaves, nunca as de outra pessoa nem as da empresa. Contas
do plano da empresa (domínio em `companyDomains`, ex.: bimachine.com.br) também podem usar o Gemini
da empresa, pelo servidor do XMeeting (`server/`).

Uma assinatura de chat (plano pago do Gemini, ChatGPT Plus, Claude Pro...) não dá acesso à API: as
chaves de API são cobradas à parte, por uso, na conta de quem criou a chave.

## Como usar

1. Clique em **Continuar com Google** e escolha sua conta. Na primeira vez, isso cria a sua conta do
   XMeeting vinculada à conta Google. O login abre no navegador e volta sozinho.
2. A tela inicial é a **Agenda**: as reuniões de hoje e dos próximos 7 dias da sua Google Agenda, com
   **Entrar** (abre a chamada) e **Gravar** (título e participantes já preenchidos). Quando uma reunião
   começa, o app avisa; clicar no aviso começa a gravar. O XMeeting só lê a agenda.
3. Entre na chamada (Teams, Meet, Zoom...) e clique em **Nova reunião**. O app grava duas trilhas:
   - **Você**: o seu microfone;
   - **Outros**: o som da chamada (a voz dos participantes), em qualquer saída de som: alto-falantes,
     fone com fio, fone Bluetooth ou USB.

   A barra de gravação mostra o volume das duas. Se o "Outros" não mexer, o app avisa e diz o que fazer.
4. Escreva suas anotações enquanto isso (salvam sozinhas). Pode minimizar a janela.
5. Clique em **Parar**. O áudio completo fica disponível na hora (player + **Exportar áudio** em .m4a ou .mp3).
   Se você esquecer, o app pergunta **"Continuar gravando?"** no horário de fim da reunião na agenda e
   depois de 15 min sem ninguém falando (ele diferencia voz de ruído de fundo). Sem resposta em 5 min,
   a gravação para e é salva.
6. Na aba **Transcrição**, clique em **Transcrever** ou **Transcrever e resumir**. Cada fala aparece com o
   horário (clique para ouvir aquele trecho) e com quem falou: **Você** e **Participante 1, 2, 3...**,
   cada um com uma cor. Dá para **Copiar** ou **Exportar .txt**.
7. Na aba **Resumo**, clique em **Resumir** (ou **Resumir de novo**, sem transcrever outra vez).

Ao fechar a janela, o app continua no ícone da barra de tarefas (ou da barra de menus, no macOS), de
onde dá para gravar, parar e sair. No app instalado, ele abre junto com o computador (dá para
desligar no menu do ícone ou em Configurações).

### Configurações

- **Áudio das reuniões → Testar áudio**: com o fone que você usa nas chamadas e um vídeo tocando, mede
  10 s do microfone e do som do computador e diz se os dois estão chegando (e o que fazer se não). No
  Linux mostra também cada saída de som e quem está tocando nela. **Copiar relatório** gera um texto
  para mandar a quem está ajudando. Nada é gravado.
- **Transcrição**: escolha quem transcreve.
  - **Rápida** (padrão): Parakeet v3, no computador. Uma reunião de 43 min levou cerca de 2 min num
    Mac M2. Pode errar mais nomes próprios e palavras estrangeiras.
  - **Máxima qualidade**: Whisper turbo, no computador. Mais lenta (2 a 3 vezes a duração da
    reunião num Mac M2), mas erra menos. É a indicada quando a qualidade importa.
  - **Gemini** ou **OpenAI**: na nuvem, com a sua chave.
  - Os modelos do computador (cerca de 500 MB cada) são baixados só na primeira vez que forem usados.
  - **Separar os participantes pela voz** (ligado por padrão): com qualquer opção acima, as falas dos
    outros viram Participante 1, 2, 3..., e a mesma pessoa mantém o número na reunião inteira. É feito
    no computador (modelo de 35 MB, baixado na primeira vez). Numa reunião presencial (só microfone),
    separa as vozes do microfone se houver mais de uma.
- **Resumo**: **Automático** usa a primeira opção disponível, nesta ordem: Gemini (empresa ou chave
  própria), Claude, OpenAI e Ollama. Também dá para escolher uma delas.
- **Chaves de IA**: cole a chave do **Gemini** ([AI Studio](https://aistudio.google.com/apikey)),
  da **OpenAI** ([platform.openai.com](https://platform.openai.com/api-keys)) ou do **Claude**
  ([platform.claude.com](https://platform.claude.com)). O app testa a chave antes de salvar. O
  Claude só faz o resumo (a API dele não transcreve áudio).
- **Ollama**: instale pelo [ollama.com](https://ollama.com/download) e baixe um modelo (ex.:
  `ollama pull qwen3`). O app encontra os modelos instalados sozinho.
- **Idioma** das reuniões e **avisos** de reuniões da agenda.
- **Começar a gravar sozinho** (desligado por padrão): quando uma reunião da Google Agenda com link de
  chamada ou com 2 ou mais participantes começa, o app grava sem clique, sem tirar o foco da tela, e
  mostra uma notificação. Parar continua manual. Precisa do app aberto (ícone da barra) e, no Mac, das
  permissões de microfone e áudio do sistema já dadas numa gravação anterior.

## Como funciona

```
Microfone ──────┐
                ├─► gravação local (.webm, salva a cada segundo) ─► áudio completo (audio.m4a)
Som do sistema ─┘                                                │
                                                                 ▼  (ao clicar em Transcrever)
                          ┌─ no computador: detecta a fala (Silero) ─► trechos de até 28 s ─► Parakeet ou Whisper
          cada trilha ────┼─ Gemini: corta o silêncio ─► partes de até 25 min em MP3 ─► Gemini (chave própria ou servidor da empresa)
                          └─ OpenAI: corta o silêncio ─► trechos de até 28 s em MP3 ─► gpt-transcribe
                                                                 ▼
                       falas de "Você" e dos Participantes 1, 2, 3... (vozes separadas no computador),
                       na ordem certa, com o horário real da reunião
                                                                 ▼  (ao clicar em Resumir)
                   transcrição + anotações + participantes ─► Gemini, Claude, OpenAI ou Ollama ─► resumo
```

- **Electron**: app de desktop. Som dos outros: no Windows, captura de todos os programas menos o
  próprio app (vale para qualquer fone ou saída); no macOS 14.2+, CoreAudio Tap de todas as saídas; no
  Linux, o app grava com o `parec` o que toca em todas as saídas do PulseAudio/PipeWire e acompanha
  quando uma aparece ou some (o fone Bluetooth troca de saída quando o microfone dele liga).
- **Quem falou**: separação de vozes com o sherpa-onnx (pyannote + CAM++), no computador, antes de
  transcrever; os grupos de voz parecidos são juntados para a mesma pessoa não virar duas.
- **Voz ou ruído**: o Silero VAD (embutido no app) escuta a gravação ao vivo para saber se alguém está
  falando, e é isso que decide quando a reunião ficou em silêncio.
- **Login**: OAuth do Google para apps de computador (navegador do sistema + PKCE). O token de login
  e as chaves de IA de cada conta ficam cifrados pelo sistema (Keychain no macOS, DPAPI no Windows);
  as chaves são apagadas ao sair da conta.
- **ffmpeg**: junta as trilhas no áudio final e prepara o áudio para a transcrição.
- **Transcrição no computador**: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), num processo
  separado com prioridade baixa (não trava o app nem a chamada). Modelos: Parakeet TDT 0.6B v3 (int8)
  na Rápida e Whisper large-v3 turbo (int8) na Máxima qualidade.
- **Na nuvem, só a fala é enviada**: o silêncio é cortado antes (não se paga por ele) e cada fala
  volta ao horário real da reunião.
- **Servidor** (`server/`, só o plano da empresa): confere o login, recusa contas fora de
  `COMPANY_DOMAINS`, manda o áudio ao Gemini com a chave da empresa, apaga o arquivo no Google
  depois e registra o consumo de cada usuário.
- **Modelos na nuvem**: Gemini `gemini-3.5-transcribe` e `gemini-3.8-flash`; OpenAI `gpt-transcribe`
  e `gpt-6.2-sol`; Claude `claude-opus-5-5`.

Custo estimado por hora de reunião, na conta dona da chave: Gemini cerca de US$ 0,33 a 0,52
(transcrição + resumo); transcrição pela OpenAI cerca de US$ 0,27. Na cota gratuita do Gemini não há
cobrança, mas há limites de uso e o Google pode usar o conteúdo para melhorar os produtos dele.
No computador não há custo.

## Configuração (uma vez)

### 1. Google Cloud (uma vez, por quem publica o app)

Login + Google Agenda não precisam de faturamento, servidor nem chave do Gemini:

1. Em [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate), crie um projeto.
2. Ative a [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
3. Em [Google Auth Platform](https://console.cloud.google.com/auth/overview), clique em **Começar**: nome do
   app, e-mail de suporte e público **Externo** (qualquer conta Google).
4. Em **Acesso a dados**, adicione a permissão `.../auth/calendar.events.readonly`.
5. Em **Público**, escolha **Tornar interno** se só contas da empresa vão usar (é o que está em uso:
   sem aviso de app não verificado, sem limite de usuários e sem login expirando). Para aceitar qualquer
   conta Google, deixe Externo: em **Teste**, adicione os e-mails de quem vai usar (até 100; o login expira
   a cada 7 dias); para publicar, preencha a página de **Branding** (página inicial e política de privacidade
   num domínio da empresa).
6. Em [Clientes](https://console.cloud.google.com/auth/clients), crie um cliente do tipo **App para
   computador** e copie o ID e o segredo para o `app-config.json`.

A leitura da agenda é uma permissão "sensível". Para abrir o app a qualquer pessoa (status **Em
produção**), o Google exige verificação: site público, política de privacidade no mesmo domínio,
domínio verificado e um vídeo de demonstração (até ~10 dias úteis). Sem ela, aparece um aviso de app
não verificado e o projeto fica limitado a 100 usuários no total.

Para transcrever e resumir pelo plano da empresa (opcional): ligue uma **conta de faturamento**, ative
a **Generative Language API**, crie uma **chave da API do Gemini** e configure o servidor (abaixo).

### 2. Servidor (só para o plano da empresa)

```
cp server/.env.example server/.env    # preencha GEMINI_API_KEY, GOOGLE_CLIENT_IDS e COMPANY_DOMAINS
npm run server                        # http://localhost:8080
```

Para conferir a resposta do Gemini antes de usar o app:

```
npm run try-gemini -- transcribe teste.mp3 --diarize
```

### 3. App

```
cp app-config.example.json app-config.json   # preencha googleClientId e googleClientSecret; backendUrl e
                                             # companyDomains só para o plano da empresa
npm install
npm start
```

`app-config.json` e `server/.env` ficam fora do git. Nos instaladores gerados pelo GitHub Actions,
o `app-config.json` é montado a partir das variáveis e segredos do repositório (veja
`.github/workflows/build.yml`): a variável `XMEETING_GOOGLE_CLIENT_ID` e o segredo
`XMEETING_GOOGLE_CLIENT_SECRET` (mais `XMEETING_BACKEND_URL` e `XMEETING_COMPANY_DOMAINS` quando o
servidor da empresa estiver no ar).

### 4. Publicar uma versão

```
# suba a "version" no package.json (ex.: 0.4.1) e faça o commit
git tag v0.4.1
git push origin main v0.4.1
```

O GitHub Actions gera os instaladores dos 3 sistemas e, quando todos ficam prontos, publica a versão
em **Releases** deste repositório. A tag precisa ser igual à versão do `package.json`, senão a
publicação para. O app instalado procura as versões novas ali, por isso o repositório precisa ser
**público** (Settings → General → Danger Zone → Change visibility). Se o repositório mudar de nome
ou de dono, mude `build.publish` no `package.json` e `RELEASES_REPO` em `electron/updater.js`.

A versão anterior à 0.4.0 (gravação + Whisper no computador, sem login) fica no branch `versao-0.2`.
Para gerar os instaladores dela: **Actions → Build XMeeting Notes → Run workflow**, escolhendo esse branch.

## Instalar

Baixe o instalador do seu sistema em
[github.com/MarcusHaugg/XMeeting_Notes/releases/latest](https://github.com/MarcusHaugg/XMeeting_Notes/releases/latest)
(ou na pasta do XMeeting no Google Drive da empresa). Só os arquivos da tabela abaixo; os "Source
code" que o GitHub adiciona não instalam nada. Para testar sem publicar: aba **Actions** → última
execução → **Artifacts**, ou `npm run dist` no próprio sistema.

| Sistema | Arquivo | Observações |
|---|---|---|
| Windows 10/11 | `XMeeting-Notes-<versão>-win-x64.exe` | Instala para o seu usuário (sem admin) e cria atalho na Área de Trabalho. O Windows pode avisar "editor desconhecido": clique em **Mais informações → Executar assim mesmo**. O som da chamada não precisa de permissão; o microfone precisa estar liberado em **Configurações → Privacidade e segurança → Microfone → Permitir que aplicativos da área de trabalho acessem o microfone**. |
| macOS 14.2+ | `XMeeting-Notes-<versão>-mac-arm64.dmg` (Apple Silicon: M1 em diante) ou `-mac-x64.dmg` (processador Intel; confira em  → **Sobre Este Mac**). Não existe versão para macOS 13 ou anterior | Arraste para **Aplicativos**. O app não é assinado pela Apple, então na primeira vez o macOS diz que não pôde verificá-lo: clique em **OK** (não em "Mover para o Lixo"), abra **Ajustes do Sistema → Privacidade e Segurança**, desça até "XMeeting Notes foi bloqueado" e clique em **Abrir Mesmo Assim**. Ou, no Terminal: `xattr -dr com.apple.quarantine "/Applications/XMeeting Notes.app"`. Depois libere em **Ajustes do Sistema → Privacidade e Segurança**: **Microfone** e **Gravação do Áudio do Sistema e da Tela** (a seção de cima; sem ela o app não ouve a chamada) e reabra o app. Se faltar, o app avisa com um botão que abre os Ajustes. |
| Linux (x64) | `.AppImage` ou `.deb` | Para ouvir a chamada, o app usa o pacote `pulseaudio-utils` (funciona com PulseAudio e PipeWire). `.deb`: `sudo apt install ./arquivo.deb` (ou duplo clique), que já instala o pacote junto. AppImage: `chmod +x` e execute (pode precisar do pacote `libfuse2`); se faltar o `pulseaudio-utils`, o app oferece **Instalar agora** e pede a sua senha. |

### Atualizações

O app instalado procura uma versão nova ao abrir e a cada 4 horas.

- **Windows, macOS e Linux (AppImage)**: baixa sozinho em segundo plano e instala quando você fecha
  o app ("Sair do XMeeting"), ou na hora, em **Reiniciar e atualizar** (aviso na barra lateral, menu
  do ícone ou Configurações). Durante uma gravação, ele espera.
  - No macOS isso vale a partir da 0.4.5: quem tem uma versão anterior baixa o `.dmg` uma última vez.
    O app é assinado com um certificado próprio do XMeeting (não da Apple), o mesmo em todas as
    versões, e o atualizador do macOS só aceita uma versão nova com a mesma assinatura. Por isso a
    permissão de gravar o som também continua valendo depois de cada atualização.
- **Linux (.deb)**: avisa que há versão nova e abre a página para baixar; você instala por cima.

Reuniões, anotações, chaves e configurações continuam no computador em qualquer atualização. Quem
tem uma versão anterior à 0.4.0 precisa instalar a 0.4.0 uma vez na mão: as versões antigas não
procuravam atualização.

## Onde ficam os arquivos

- Windows: `%LOCALAPPDATA%\XMeetingNotes` (fora do OneDrive de propósito)
- macOS: `~/Library/Application Support/XMeetingNotes`
- Linux: `~/.config/XMeetingNotes`

```
meetings/<id>/meta.json        título, data, anotações, status e o diagnóstico do áudio da gravação
meetings/<id>/mic.webm         sua trilha
meetings/<id>/system.webm      trilha dos outros
meetings/<id>/audio.m4a        áudio completo da reunião
meetings/<id>/transcript.json  transcrição
meetings/<id>/summary.json     resumo
session.bin                    login (cifrado pelo sistema)
gemini-keys.bin                chaves de IA de cada conta (cifrado pelo sistema)
models/stt/                    modelos de transcrição e de separação de vozes (baixados no primeiro uso)
```

Ao abrir, a versão nova apaga o modelo do Whisper das versões anteriores (`models/onnx-community` e
`models/Xenova`, até 1 GB).

## Dicas e limitações

- **Use fones de ouvido.** Sem eles, o microfone também capta a voz dos outros saindo da caixa de som
  (o app descarta ecos óbvios, mas o resultado fica melhor com fone).
- **O som do sistema não pode estar no mudo**: no mudo, o sistema entrega silêncio para a gravação.
  O app avisa se o áudio do sistema ficar zerado por 20 s. Antes de uma reunião importante, use
  **Configurações → Testar áudio**.
- A separação dos participantes é pela voz: duas pessoas com a voz muito parecida, numa ligação ruim,
  podem aparecer como uma só. Quem fala no mesmo computador que você aparece como "Você".
- A parada automática pergunta antes de parar. Se outras pessoas conversarem perto do seu microfone
  depois que a chamada acabou, isso conta como fala, e o app só pergunta quando elas pararem.
- A transcrição no computador usa bastante memória e processador. Em máquinas com 8 GB de RAM, feche
  outros programas pesados se ela ficar lenta.
- Avise os participantes de que a reunião está sendo gravada.

## Desenvolvimento

```
npm start                                        # abre o app
npm run server                                   # servidor local (lê server/.env)
npm run try-gemini -- transcribe <audio.mp3>     # chama o Gemini direto e mostra a resposta crua
npm run dist                                     # gera o instalador do sistema atual (pasta dist/)
npm run selftest                                 # grava 30 s de verdade e transcreve (precisa de login)
npx electron . --screenshot=<pasta>              # captura a tela inicial (ver electron/dev.js: --settings,
                                                 #   --audio-test, --overtime-test, --demo=<id>...)
```

Estrutura: `electron/` (processo principal, login, gravação, ffmpeg, transcrição, resumo),
`renderer/` (interface) e `server/` (backend que fala com o Gemini).

## Próximos passos

- Dar nome aos participantes (trocar "Participante 1" por "Ana" e valer para a reunião toda).
- Importar a transcrição e as anotações do Gemini do próprio Google Meet, quando existirem (sem custo de API).
- Publicar o servidor no Google Cloud Run e guardar o consumo por usuário num banco.
- Assinatura de código da Apple e da Microsoft (remove os avisos de "editor desconhecido" e permite a
  atualização sozinha no macOS). Hoje o Mac usa um certificado próprio, que só mantém a permissão de
  gravar o som entre as atualizações.

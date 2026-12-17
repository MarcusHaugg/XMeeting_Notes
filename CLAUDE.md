# XMeeting Notes

App de desktop (Electron) que grava reuniões em duas trilhas (microfone = "Você", som do sistema =
"Outros"), salva o áudio completo, transcreve e resume. O README.md explica o produto para pessoas;
este arquivo é o guia de trabalho no código.

## Como trabalhar com o Marcus

- Responda em português do Brasil, direto e informal. Ele não é especialista em Google Cloud/GitHub:
  passos manuais vão numerados, com o link exato e o texto dos botões.
- **Commit pode; push e publicação só com o OK dele.** O terminal do Claude não tem credencial do
  GitHub: quem roda `git push` é ele, no terminal dele (token com permissão `repo` + `workflow`).
- Não tire uma função que ele já aprovou só porque surgiu uma restrição nova. Proponha como manter.
- Nunca faça commit de `app-config.json`, `server/.env` nem de chaves. `dist/` e `site-pages/` ficam
  fora do git deste repositório.
- Commits em português, com o corpo explicando o porquê e terminando com a linha `Co-Authored-By`.

## Duas versões, um código só

**Desde 02/12/2026 a versão aberta está pausada** (pedido do Marcus: foco só na BI). Não fazer
merge em `aberto` nem publicar lá até ele pedir. A Release 0.4.3 da aberta nunca saiu (o Mac ficou
sem máquina no GitHub).

| | Versão da BI | Versão aberta |
|---|---|---|
| Branch local | `main` | `aberto` (= `main` + 2 diferenças) |
| Repositório (público) | `origin` = MarcusHaugg/XMeeting_Notes | `aberto` = MarcusHaugg/XMeeting_Notes_Aberto |
| Login Google | Projeto `xmeeting-notes` (org da BI), público **Interno** | Projeto `xmeeting-notes-516100` (conta pessoal), **Externo, publicado sem verificação** |
| Onde baixa | Releases do repositório + pasta "build-XMeeting" no Drive da BI | https://marcushaugg.github.io (botões leem a última Release) |

Diferenças da branch `aberto`: `RELEASES_REPO` em `electron/updater.js` e `build.publish.repo` no
`package.json` apontam para `XMeeting_Notes_Aberto`; o título do README. Ao levar mudanças da BI para
a aberta: `git switch aberto && git merge main`, conferindo que essas duas linhas continuam iguais.

O site fica em `site-pages/` (repositório próprio `marcushaugg.github.io`, GitHub Pages): página
inicial, `privacidade.html` (exigida pelo Google para publicar) e a tag de verificação do Search Console.

## Publicar uma versão

1. Subir `version` no `package.json` (`npm version X.Y.Z --no-git-tag-version`), commit, `npm test`.
2. BI: `git tag -a vX.Y.Z -m "XMeeting Notes X.Y.Z"` → Marcus roda `git push origin main vX.Y.Z`.
3. Aberta: `git switch aberto && git merge main` → Marcus roda
   `git push aberto aberto:main` e `git push aberto aberto:refs/tags/vX.Y.Z` (a tag local `vX.Y.Z` é da BI).
4. O GitHub Actions (`.github/workflows/build.yml`) roda os testes, gera Windows/macOS/Linux e, numa tag,
   publica uma Release só depois dos 3. Ele falha se a tag ≠ `version` ou se `RELEASES_REPO` ≠ `build.publish`.
5. Acompanhar sem credencial (os repositórios são públicos):
   `curl -s https://api.github.com/repos/MarcusHaugg/<repo>/actions/runs?per_page=3`.
6. BI: copiar `.exe`, `.dmg` e `linux-x86_64.AppImage` da Release para uma pasta nova
   "XMeeting Notes X.Y.Z - instaladores" (subpastas Windows/Mac/Linux) em "build-XMeeting" no Drive.
   O conector do Drive só sobe arquivos de até 10 MB: o Marcus arrasta os instaladores.

Variáveis do Actions em cada repositório: `XMEETING_GOOGLE_CLIENT_ID` (variável) e
`XMEETING_GOOGLE_CLIENT_SECRET` (segredo); `XMEETING_BACKEND_URL` e `XMEETING_COMPANY_DOMAINS` só
quando o servidor da empresa existir (hoje vazios: se preencher sem servidor, contas da BI quebram).

## Mapa do código

- `electron/main.js`: janela, IPC, gravação (escreve os pedaços a cada segundo), agenda, avisos, ícone.
- Som das outras pessoas ("Outros"): Windows/macOS pelo loopback do Chromium com `restrictOwnAudio`
  (vira `loopbackWithoutChrome`: todos os programas menos o nosso, em qualquer saída/fone) e, no Mac,
  `MacCatapCaptureAllDevices`. Linux: `electron/linux-capture.js` grava com o `parec` o monitor de
  TODAS as saídas e, no fim, fica com a captura que mais ouviu fala (a dele ou a do Chromium).
  Precisa do pacote pulseaudio-utils: o .deb declara como dependência; no AppImage o app oferece
  "Instalar agora" (pkexec). Teste de áudio em Configurações (relatório para copiar); teste real no
  GitHub: workflow "Teste de áudio no Linux" (PipeWire e PulseAudio, roda em toda tag).
- `electron/audio-health.js`: mede o sinal das trilhas e avisa quando o "Outros" ficou mudo.
- `electron/overtime.js`: "continuar gravando?" no fim do horário da agenda (ou do compromisso em
  andamento, se gravou por "Nova reunião") e após 15 min de silêncio depois de ter havido conversa;
  sem resposta em 5 min, para e salva; quem continua é perguntado de novo a cada 15 min. Teste
  rápido: `--overtime-test` ou `--overtime-test=quiet` (com `--screenshot` e `--fake-user`).
- "Silêncio" = ninguém FALANDO, não "sem volume" (o ruído de fundo do microfone passa do limite de
  volume e a gravação nunca parava): `voice-activity.js` + `voice-worker.js` rodam o Silero VAD
  ao vivo (modelo embutido em `electron/models/`, fora do .asar) com o áudio em 16 kHz que a
  interface manda (`renderer/pcm-tap.js`) e, no Linux, o do `parec`. Sem o detector, volta ao volume.
- `electron/auth.js`: login Google (navegador + PKCE + loopback); a permissão da agenda é pedida à parte.
- `electron/calendar.js`: Google Agenda; `startMeetingWatcher` confere a cada 30 s (lista de até 1 min)
  e avisa de 1 min antes a 5 min depois do início, para reuniões com link ou 2+ participantes.
- `electron/popup.js`: avisos. **No macOS usa janela própria**: o macOS descarta em silêncio as
  notificações de apps sem assinatura da Apple. Nos outros sistemas, notificação nativa.
- `electron/updater.js`: atualização automática (Windows, AppImage e macOS assinado com o certificado
  próprio instalam; macOS ad-hoc e .deb só avisam). Teste local no Mac: `--update-test` com
  `XMEETING_UPDATE_FEED` apontando para um servidor com o `.zip` e o `latest-mac.yml` (validado em 02/12).
- `electron/ai.js` + `electron/providers/`: chaves por conta (cifradas, `gemini-keys.bin`), quem
  transcreve e quem resume. "Automático" = Gemini → Claude → OpenAI → Ollama. Claude não aceita áudio.
- `electron/local-stt/`: transcrição no computador (sherpa-onnx; Rápida = Parakeet v3, Máxima
  qualidade = Whisper turbo), modelos baixados no 1º uso em `userData/models/stt`.
- Participante 1, 2, 3...: `electron/speakers.js` + `local-stt/diarize.js` separam as vozes no
  computador (sherpa-onnx: pyannote + CAM++, 35 MB baixados no 1º uso) antes de transcrever, com
  qualquer opção. Online: trilha "Outros"; presencial (só microfone, 2+ vozes): o microfone.
- `electron/transcriber.js`, `summarizer.js`, `speech.js` (VAD, junção das trilhas), `media.js` (ffmpeg),
  `store.js` (pasta `meetings/<id>/`), `settings.js`, `tray.js`, `dev.js` (automação de testes).
- `renderer/`: interface (`app.js`, `recorder.js` captura as trilhas). `server/`: backend do plano da
  empresa (Gemini com a chave da BI), ainda não publicado.

## Testar

- `npm test`: testes do Node em `test/` (o módulo `electron` é trocado por `test/electron-stub.mjs`).
- App com dados separados e sem login real (não mexe no app instalado):
  `LOCALAPPDATA=<pasta> XMEETING_GOOGLE_CLIENT_ID=teste npx electron . --screenshot=<pasta> --fake-user=fulano@gmail.com`
  mais `--settings` (capturas das Configurações), `--open=<id>`, `--auto-record-test` (reunião falsa
  começando em 20 s com a janela escondida), `--notify-test` (aviso + clique simulado),
  `--check-update` (só no app empacotado). Ponha `{"loginItemConfigured":true}` no `settings.json`
  da pasta de teste para um app empacotado não se registrar para abrir ao ligar o Mac.
- Mudança que depende de assinatura/empacotamento (avisos, atualização) se testa no app empacotado:
  `CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --dir --publish never`.

## Armadilhas deste ambiente

- O Bash do Claude roda em sandbox: arquivos gravados **fora da pasta do projeto** (Downloads,
  /Applications, até a pasta temporária) podem parecer existir e sumir. Para algo que o Marcus precisa
  ver, grave dentro do projeto (ex.: `dist/`) ou rode sem sandbox, e confirme com ele.
- macOS: gravar o som da chamada exige "Gravação de Tela e Áudio do Sistema". Rodado pelo terminal
  do Claude, o app herda a permissão do VS Code: teste de captura no Mac só vale com o app aberto
  pelo Finder/`open`. Com assinatura ad-hoc o macOS esquece a permissão a cada versão; por isso o
  build assina com o certificado próprio (`scripts/mac-sign.cjs`, segredos `MAC_SIGN_P12` e
  `MAC_SIGN_PASSWORD`). Dados de teste dentro de ~/Documents fazem o macOS pedir acesso à pasta
  Documentos na tela do Marcus: para o app empacotado, use outra pasta.
- macOS: o app não tem assinatura da Apple. A cada instalação/atualização, liberar em Ajustes →
  Privacidade e Segurança → Abrir Mesmo Assim, ou `xattr -dr com.apple.quarantine "/Applications/XMeeting Notes.app"`.
- Mac: a Release traz dois instaladores (`mac-arm64` e `mac-x64`, Intel), os dois gerados no Mac Apple
  Silicon do GitHub. `scripts/mac-arch-deps.cjs` (gancho `beforePack`) troca o ffmpeg e o pacote do
  sherpa-onnx por arquitetura; a ordem x64 → arm64 deixa o `node_modules` do Marcus como estava. Gerar
  local: `npx electron-builder --mac --x64 --arm64 --dir --publish never`. Abaixo do macOS 14.2 não roda
  (Electron 45 exige 13 e o som dos outros exige 14.2); o x64 nunca foi aberto num Intel de verdade.
- O conector do Google Drive do Claude precisa estar na conta da BI (já esteve na da Univates).

## Pendências conhecidas

- Transcrição no computador nunca rodou num Windows/Linux real.
- Versão aberta: verificação do Google (tira o aviso "app não verificado" e o limite de 100 pessoas na agenda).
- Ideias aprovadas para depois: servidor MCP para usar as reuniões no Claude Desktop; assinatura da Apple.

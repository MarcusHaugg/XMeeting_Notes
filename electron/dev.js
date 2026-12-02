// Automação para desenvolvimento (só carregada com --selftest, --demo ou --screenshot).
//   --selftest=N     grava N segundos de verdade (microfone + sistema) e transcreve (precisa de login)
//   --demo=ID        processa uma reunião já existente na pasta de dados
//   --no-transcribe  pula a transcrição
//   --screenshot=DIR salva capturas de tela da interface (sozinho: só a tela inicial;
//                    com --open=ID: as abas de transcrição e resumo dessa reunião)
//   --settings       com --screenshot: captura também a janela de Configurações
//   --audio-test     com --settings: clica em "Testar áudio" e mostra o relatório
//   --fake-user=EMAIL  só com --screenshot: mostra a interface logada, sem sessão real
//                    (@gmail.com = conta pessoal; outro domínio = conta empresarial), com uma
//                    agenda de exemplo; --fake-no-calendar mostra a agenda ainda não conectada
//   --check-update   com --screenshot: procura atualização antes das capturas (só no app empacotado)
//   --auto-record-test com --screenshot e --fake-user: liga "gravar sozinho" e confere que a reunião
//                    falsa que começa em 20 s é gravada sem clique; depois para
//   --overtime-test  com --screenshot e --fake-user: grava por "Nova reunião" durante um compromisso
//                    que termina em 12 s; confere a pergunta "continuar gravando?", clica em
//                    Continuar, deixa a 2ª pergunta sem resposta e confere que a gravação parou
//                    sozinha (tempos encurtados: 20 s para responder, 30 s até perguntar de novo)
//   --overtime-test=quiet  o mesmo para o silêncio: toca uma frase (conta como conversa), deixa só o
//                    ruído do ambiente e confere que pergunta "a reunião acabou?" e para sozinha
//   --update-test    (app empacotado, com XMEETING_UPDATE_FEED=<servidor>) procura atualização, espera
//                    baixar e fecha o app: o atualizador instala a versão nova ao fechar
//   --width=N        largura da janela nas capturas de tela (ex.: 860, a mínima)
//   --keep           não apaga a reunião de teste no final
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.js';
import { transcriptToText } from './speech.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(id, isDone, interval = 500) {
  let meta = await store.getMeta(id);
  while (!isDone(meta)) {
    await sleep(interval);
    meta = await store.getMeta(id);
  }
  return meta;
}

export async function run({ app, win, transcriber, setQuitting }) {
  const has = (name) => app.commandLine.hasSwitch(name);
  const value = (name) => app.commandLine.getSwitchValue(name);
  const shotDir = value('screenshot') || null;
  const demo = has('demo');

  if (win.webContents.isLoadingMainFrame()) await new Promise((r) => win.webContents.once('did-finish-load', r));
  // --width=N: largura da janela nas capturas (ex.: 860, a mínima), para conferir o layout.
  if (Number(value('width'))) win.setSize(Number(value('width')), win.getSize()[1]);

  const shot = async (name) => {
    if (!shotDir) return;
    await sleep(700);
    const image = await win.webContents.capturePage();
    fs.mkdirSync(shotDir, { recursive: true });
    fs.writeFileSync(path.join(shotDir, name), image.toPNG());
    console.log(`[dev] captura de tela: ${name}`);
  };

  if (has('notify-test')) {
    const { notifyUser } = await import('./popup.js');
    let clicked = false;
    const popup = notifyUser({
      title: 'Sua reunião está começando',
      body: 'Reunião de teste do aviso',
      actions: [{ label: 'Dispensar' }, { label: 'Gravar', primary: true, onClick: () => (clicked = true) }],
      timeoutMs: 0,
    });
    await sleep(1500);
    if (popup?.webContents) {
      const img = await popup.webContents.capturePage();
      if (shotDir) fs.writeFileSync(path.join(shotDir, 'aviso.png'), img.toPNG());
      console.log('[dev] aviso visível:', popup.isVisible(), 'posição:', JSON.stringify(popup.getBounds()));
      await sleep(Number(value('notify-wait')) || 0); // tempo para uma captura da tela inteira
      const [w, h] = popup.getContentSize();
      for (const type of ['mouseDown', 'mouseUp']) popup.webContents.sendInputEvent({ type, x: w - 45, y: h - 26, button: 'left', clickCount: 1 });
      await sleep(800);
      console.log('[dev] clicou em Gravar:', clicked, '· aviso fechou:', popup.isDestroyed());
    }
    setQuitting();
    app.exit(0);
    return;
  }

  if (has('update-test')) {
    const { checkForUpdate, installForTest, updateState } = await import('./updater.js');
    const t0 = Date.now();
    // O atualizador carrega em segundo plano ao abrir: espera ele ficar pronto (até 15 s).
    while (!updateState().selfInstall && Date.now() - t0 < 15_000) await sleep(500);
    console.log('[dev] versão atual:', app.getVersion(), '· instala sozinho:', updateState().selfInstall, '· servidor:', process.env.XMEETING_UPDATE_FEED);
    console.log('[dev] resultado:', JSON.stringify(await checkForUpdate()));
    while (!['ready', 'error', 'none', 'available'].includes(updateState().status) && Date.now() - t0 < 180_000) await sleep(1000);
    console.log(`[dev] ${((Date.now() - t0) / 1000).toFixed(0)}s estado:`, JSON.stringify(updateState()));
    setQuitting();
    // Como o botão "Reiniciar e atualizar", mas sem abrir de novo (abriria com os dados de verdade).
    if (!installForTest()) app.quit();
    return;
  }

  if (has('overtime-test')) {
    const t0 = Date.now();
    const at = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
    await win.webContents.executeJavaScript('window.__record(null)', true); // "Nova reunião", sem escolher compromisso
    let rec = null;
    while (!rec && Date.now() - t0 < 15_000) {
      await sleep(500);
      rec = (await store.list()).find((m) => m.status === 'recording');
    }
    if (!rec) throw new Error('não começou a gravar');
    const bar = () => win.webContents.executeJavaScript(`(() => { const o = document.querySelector('#rec-overtime'); return o && !o.hidden ? o.textContent : null; })()`, true);
    const waitBar = async (want, limit) => {
      const s = Date.now();
      while (Date.now() - s < limit) {
        if (Boolean(await bar()) === want) return true;
        await sleep(500);
      }
      return false;
    };
    if (value('overtime-test') === 'quiet') {
      const { execFile } = await import('node:child_process');
      console.log(`[dev] ${at()} gravando; tocando uma frase (conversa)...`);
      await new Promise((r) => execFile('say', ['-v', 'Luciana', 'Bom dia pessoal, vamos começar a reunião de alinhamento do projeto. Obrigado a todos.'], r));
      console.log(`[dev] ${at()} frase tocada; agora só o ruído do ambiente`);
      console.log(`[dev] ${at()} pergunta "a reunião acabou?": ${await waitBar(true, 40_000)} · barra: ${await bar()}`);
      await shot('sem-conversa.png');
      const meta = await waitFor(rec.id, (m) => m && m.status !== 'recording' && m.status !== 'finalizing');
      console.log(`[dev] ${at()} sem resposta: parou sozinha · status=${meta.status} duração=${meta.durationSec}s`);
      if (!has('keep')) await store.remove(rec.id);
      setQuitting();
      app.exit(0);
      return;
    }
    console.log(`[dev] ${at()} gravando "${rec.title}"; o compromisso termina em 12 s`);
    console.log(`[dev] ${at()} 1ª pergunta apareceu: ${await waitBar(true, 20_000)} · barra: ${await bar()}`);
    await sleep(3000);
    await shot('passou-do-horario.png');
    await win.webContents.executeJavaScript(`document.querySelector('#rec-bar [data-rec="continue"]').click()`, true);
    console.log(`[dev] ${at()} clicou em Continuar gravando · contagem sumiu: ${await waitBar(false, 3000)}`);
    console.log(`[dev] ${at()} 2ª pergunta (30 s depois): ${await waitBar(true, 40_000)}`);
    const meta = await waitFor(rec.id, (m) => m && m.status !== 'recording' && m.status !== 'finalizing');
    console.log(`[dev] ${at()} sem resposta: parou sozinha · status=${meta.status} duração=${meta.durationSec}s`);
    await shot('parou-sozinha.png');
    if (!has('keep')) await store.remove(rec.id);
    setQuitting();
    app.exit(0);
    return;
  }

  if (has('auto-record-test')) {
    const { updateSettings } = await import('./settings.js');
    updateSettings({ autoRecordMeetings: true });
    win.hide(); // como no dia a dia: app só no ícone da barra, janela fechada
    console.log('[dev] gravar sozinho ligado, janela escondida; esperando a reunião começar...');
    const started = Date.now();
    let rec = null;
    while (!rec && Date.now() - started < 90_000) {
      await sleep(1000);
      rec = (await store.list()).find((m) => m.status === 'recording');
    }
    if (!rec) throw new Error('não começou a gravar sozinho');
    console.log(`[dev] começou sozinho em ${((Date.now() - started) / 1000).toFixed(0)}s: "${rec.title}" janela visível=${win.isVisible()}`);
    await sleep(4000);
    win.show();
    await shot('gravando-sozinho.png');
    await win.webContents.executeJavaScript('window.__stop()', true);
    const meta = await waitFor(rec.id, (m) => m && m.status !== 'recording' && m.status !== 'finalizing');
    console.log(`[dev] parado: status=${meta.status} duração=${meta.durationSec}s evento=${meta.calendarEvent?.title ?? '-'} participantes=${(meta.calendarEvent?.attendees ?? []).length}`);
    if (!has('keep')) await store.remove(rec.id);
    setQuitting();
    app.exit(0);
    return;
  }

  if (!demo && !has('selftest')) {
    if (has('check-update')) {
      const { checkForUpdate } = await import('./updater.js');
      console.log('[dev] atualização:', JSON.stringify(await checkForUpdate()));
    }
    const open = value('open');
    if (open) {
      for (const tab of ['transcript', 'summary']) {
        await win.webContents.executeJavaScript(`window.__open(${JSON.stringify(open)}, ${JSON.stringify(tab)})`);
        await shot(`reuniao-${tab}.png`);
      }
    } else {
      await shot('inicio.png');
    }
    if (has('settings')) {
      await win.webContents.executeJavaScript('window.__settings()');
      if (has('audio-test')) {
        // Clica em "Testar áudio" e espera o resultado (10 s).
        await win.webContents.executeJavaScript("document.querySelector('#audio-test-btn').click()");
        await sleep(6000);
        await shot('teste-audio-gravando.png');
        await sleep(7000);
        const report = await win.webContents.executeJavaScript('JSON.stringify(window.__audioTestReport?.() ?? null)');
        console.log('[dev] teste de áudio:', report);
      }
      await shot('configuracoes.png');
      await win.webContents.executeJavaScript("document.querySelector('#settings').scrollTop = 620");
      await shot('configuracoes-2.png');
      await win.webContents.executeJavaScript("document.querySelector('#settings').scrollTop = 99999");
      await shot('configuracoes-3.png');
    }
    setQuitting();
    app.exit(0);
    return;
  }

  let id;
  if (demo) {
    id = value('demo');
  } else {
    const seconds = Number(value('selftest')) || 20;
    console.log(`[selftest] gravando por ${seconds}s...`);
    const pending = win.webContents.executeJavaScript(`window.__selftest(${seconds})`, true);
    await sleep(Math.max(1000, (seconds - 3) * 1000)); // perto do fim, quando os avisos já apareceram
    await shot('gravando.png');
    const info = await pending;
    console.log('[selftest] captura:', JSON.stringify(info));
    id = info?.id;
    if (!id) throw new Error('a gravação não começou');
  }

  let meta = await waitFor(id, (m) => m && m.status !== 'recording' && m.status !== 'finalizing');
  console.log(`[dev] status=${meta.status} ${meta.error ?? ''} duração=${meta.durationSec}s áudioDoSistema=${meta.hasSystemAudio}`);
  for (const f of ['mic.webm', 'system.webm', 'audio.m4a']) {
    const p = path.join(store.dirOf(id), f);
    console.log(`[dev]   ${f}: ${fs.existsSync(p) ? `${(fs.statSync(p).size / 1024).toFixed(1)} KB` : 'não existe'}`);
  }

  if (meta.status === 'ready' && !has('no-transcribe')) {
    const t0 = Date.now();
    await transcriber.enqueue(id);
    meta = await waitFor(id, (m) => ['done', 'error'].includes(m.transcript?.status), 1000);
    const segments = (await store.get(id)).segments ?? [];
    console.log(`[dev] transcrição=${meta.transcript.status} em ${((Date.now() - t0) / 1000).toFixed(1)}s, ${segments.length} falas ${meta.transcript.error ?? ''}`);
    // Só imprime o texto no modo demo (áudio sintético); no autoteste o microfone pode ter captado o ambiente.
    if (demo && segments.length) console.log(transcriptToText(segments));
  }

  if (shotDir) {
    await win.webContents.executeJavaScript(`window.__open(${JSON.stringify(id)}, 'transcript')`);
    await shot('reuniao-transcricao.png');
    await win.webContents.executeJavaScript(`window.__open(${JSON.stringify(id)}, 'notes')`);
    await shot('reuniao-anotacoes.png');
  }

  if (!has('keep')) await store.remove(id);
  setQuitting();
  app.exit(0);
}

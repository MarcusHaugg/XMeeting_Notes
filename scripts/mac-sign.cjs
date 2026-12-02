// macOS: assina o app com o certificado próprio do XMeeting (gratuito, sem a Apple), logo depois
// do electron-builder e antes do .dmg.
//
// Por quê: sem assinatura fixa (a "ad-hoc" muda a cada versão), o macOS esquece a permissão
// "Gravação de Tela e Áudio do Sistema" a cada atualização: o app continua aparecendo ligado nos
// Ajustes, mas o som das outras pessoas da chamada deixa de ser gravado. Com um certificado que não
// muda, a identidade do app fica "app.xmeetingnotes + este certificado" e a permissão sobrevive.
// Não substitui a assinatura da Apple: o aviso de "desenvolvedor não verificado" continua.
//
// Segredos (Settings → Secrets and variables → Actions): MAC_SIGN_P12 (o .p12 em base64) e
// MAC_SIGN_PASSWORD. Sem eles, fica a assinatura ad-hoc de antes.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const crypto = require('node:crypto');

/** "Impressão digital" curta de um valor secreto: dá para comparar sem revelar nada. */
const fingerprint = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);

/** Aviso na página pública da execução (dá para conferir sem login). */
const annotate = (level, message) => {
  console.log(`  • mac-sign: ${message}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::${level} title=Assinatura do Mac::${message}`);
};

exports.default = async function macSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  // Colar num campo de segredo às vezes leva espaço ou quebra de linha junto: não fazem parte de nenhum dos dois.
  const p12 = (process.env.MAC_SIGN_P12 ?? '').replace(/\s+/g, '');
  const password = (process.env.MAC_SIGN_PASSWORD ?? '').trim();
  if (!p12) {
    annotate('warning', 'Sem o segredo MAC_SIGN_P12: o app do Mac saiu com a assinatura ad-hoc (a permissão de gravar o som se perde a cada atualização).');
    return;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-sign-'));
  const keychain = path.join(tmp, 'sign.keychain-db');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const der = Buffer.from(p12, 'base64');
  const searchList = () =>
    run('security', ['list-keychains', '-d', 'user'])
      .split('\n')
      .map((l) => l.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);
  let originalList = null;
  let identities = '';
  // Para comparar com os arquivos locais (dist/assinatura-mac) quando a senha "não abre" o certificado.
  const seen = `certificado ${der.length} bytes (${fingerprint(der)}), senha ${password.length} caracteres (${fingerprint(password)})`;
  try {
    const p12File = path.join(tmp, 'cert.p12');
    fs.writeFileSync(p12File, der);
    run('security', ['create-keychain', '-p', 'xmeeting', keychain]);
    run('security', ['unlock-keychain', '-p', 'xmeeting', keychain]);
    run('security', ['import', p12File, '-k', keychain, '-P', password, '-T', '/usr/bin/codesign']);
    run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', 'xmeeting', keychain]);
    // No GitHub (macOS 26) o codesign só achou o certificado com o chaveiro na lista de busca e o
    // certificado marcado como confiável para assinar código (lá há sudo sem senha). Aqui no Mac do
    // Marcus nada disso foi preciso; sem sudo, a confiança é pulada.
    originalList = searchList();
    run('security', ['list-keychains', '-d', 'user', '-s', keychain, ...originalList]);
    if (process.env.GITHUB_ACTIONS) {
      const pem = path.join(tmp, 'cert.pem');
      fs.writeFileSync(pem, run('security', ['find-certificate', '-a', '-p', keychain]));
      try {
        run('sudo', ['-n', 'security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'codeSign', '-k', '/Library/Keychains/System.keychain', pem]);
      } catch (err) {
        console.log(`  • mac-sign: não marquei o certificado como confiável (${String(err.stderr || err.message).trim().split('\n').pop()})`);
      }
    }
    identities = run('security', ['find-identity', '-p', 'codesigning', keychain]);
    const hash = /\b([0-9A-F]{40})\b/.exec(identities)?.[1];
    if (!hash) throw new Error('o certificado do MAC_SIGN_P12 não serve para assinar código');
    // --deep assina por dentro (frameworks, apps auxiliares) com o identificador de cada um.
    run('codesign', ['--force', '--deep', '--timestamp=none', '--keychain', keychain, '--sign', hash, app]);
    const designated = String(execFileSync('codesign', ['-d', '-r-', app], { stdio: ['ignore', 'pipe', 'pipe'] })).trim().split('\n').pop();
    annotate('notice', `Assinado com o certificado próprio (${designated}); ${seen}`);
  } catch (err) {
    // Não derruba a versão: o app sai com a assinatura ad-hoc (refeita, caso o codesign tenha parado
    // no meio) e o aviso diz o que estava nos segredos.
    const reason = String(err.stderr || err.message || err).trim().split('\n').pop();
    try {
      run('codesign', ['--force', '--deep', '--sign', '-', app]);
    } catch {
      /* fica a do electron-builder */
    }
    const listed = identities.replace(/\s+/g, ' ').trim().slice(0, 300);
    annotate('warning', `Não consegui assinar com o certificado próprio (${reason}); recebi ${seen}; o chaveiro listou: ${listed || 'nada'}. O app saiu com a assinatura ad-hoc.`);
  } finally {
    if (originalList) {
      try {
        run('security', ['list-keychains', '-d', 'user', '-s', ...originalList]);
      } catch {
        /* a lista volta sozinha quando o chaveiro é apagado */
      }
    }
    try {
      run('security', ['delete-keychain', keychain]);
    } catch {
      /* já apagado */
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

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

exports.default = async function macSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const p12 = process.env.MAC_SIGN_P12;
  const password = process.env.MAC_SIGN_PASSWORD ?? '';
  if (!p12) {
    console.log('  • mac-sign: sem MAC_SIGN_P12, fica a assinatura ad-hoc');
    // Aviso visível na página pública da execução (dá para conferir sem login).
    if (process.env.GITHUB_ACTIONS) console.log('::warning title=Assinatura do Mac::Sem o segredo MAC_SIGN_P12: o app do Mac saiu com a assinatura ad-hoc (a permissão de gravar o som se perde a cada atualização).');
    return;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-sign-'));
  const keychain = path.join(tmp, 'sign.keychain-db');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  try {
    const p12File = path.join(tmp, 'cert.p12');
    fs.writeFileSync(p12File, Buffer.from(p12, 'base64'));
    run('security', ['create-keychain', '-p', 'xmeeting', keychain]);
    run('security', ['unlock-keychain', '-p', 'xmeeting', keychain]);
    run('security', ['import', p12File, '-k', keychain, '-P', password, '-T', '/usr/bin/codesign']);
    run('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', 'xmeeting', keychain]);
    // O certificado não é "confiável" para a Apple (não é dela), mas o codesign assina com ele pelo hash.
    const hash = /\b([0-9A-F]{40})\b/.exec(run('security', ['find-identity', '-p', 'codesigning', keychain]))?.[1];
    if (!hash) throw new Error('mac-sign: o certificado do MAC_SIGN_P12 não serve para assinar código');
    // --deep assina por dentro (frameworks, apps auxiliares) com o identificador de cada um.
    run('codesign', ['--force', '--deep', '--timestamp=none', '--keychain', keychain, '--sign', hash, app]);
    const requirement = execFileSync('codesign', ['-d', '-r-', app], { stdio: ['ignore', 'pipe', 'pipe'] });
    const designated = String(requirement).trim().split('\n').pop();
    console.log(`  • mac-sign: assinado (${designated})`);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Assinatura do Mac::Assinado com o certificado próprio (${designated})`);
  } finally {
    try {
      run('security', ['delete-keychain', keychain]);
    } catch {
      /* já apagado */
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

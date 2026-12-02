import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// "Instalar agora" do Linux sem um Linux: pkexec e apt-get falsos. O apt-get "instala" o parec
// (cria o arquivo); o pkexec pode simular a pessoa cancelando a senha.
let dir;
let bin;
let mod;
const write = (file, text) => {
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o755);
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-instalar-'));
  bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const parec = path.join(dir, 'instalado', 'parec');
  write(path.join(bin, 'pactl'), '#!/bin/sh\nexit 0\n');
  write(path.join(bin, 'apt-get'), `#!/bin/sh\n[ "$*" = "install -y pulseaudio-utils" ] || exit 9\nmkdir -p "${path.dirname(parec)}"\nprintf '#!/bin/sh\\nexit 0\\n' > "${parec}"\nchmod +x "${parec}"\n`);
  write(path.join(bin, 'pkexec'), '#!/bin/sh\n[ -f "$CANCELAR" ] && exit 126\nexec "$@"\n');
  process.env.XMEETING_PACTL = path.join(bin, 'pactl');
  process.env.XMEETING_PAREC = parec;
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.CANCELAR = path.join(dir, 'cancelar');
  mod = await import('../electron/linux-capture.js');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('cancelar a senha: avisa e continua faltando', async () => {
  fs.writeFileSync(process.env.CANCELAR, '');
  try {
    assert.match(mod.linuxCaptureProblem(), /parec/);
    const r = await mod.installLinuxAudioTools();
    assert.equal(r.ok, false);
    assert.match(r.message, /cancelada/);
  } finally {
    fs.rmSync(process.env.CANCELAR);
  }
});

test('instalar agora: pede a senha (pkexec), instala o pulseaudio-utils e o parec passa a existir', async () => {
  const r = await mod.installLinuxAudioTools();
  assert.equal(r.ok, true, r.message);
  assert.equal(mod.linuxCaptureProblem(), null);
});

test('sem pkexec: mostra o comando para rodar no Terminal', async () => {
  fs.rmSync(path.join(bin, 'pkexec'));
  fs.symlinkSync('/bin/sh', path.join(bin, 'sh'));
  const saved = process.env.PATH;
  process.env.PATH = bin; // só os falsos + sh: nenhum pkexec de verdade (o Ubuntu do GitHub tem um)
  try {
    const r = await mod.installLinuxAudioTools();
    assert.equal(r.ok, false);
    assert.match(r.message, /sudo apt install pulseaudio-utils/);
  } finally {
    process.env.PATH = saved;
  }
});

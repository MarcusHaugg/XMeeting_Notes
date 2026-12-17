// macOS: antes de empacotar cada arquitetura (arm64 = Apple Silicon, x64 = Intel), deixa em
// node_modules os binários dela. O Mac do GitHub é Apple Silicon e o npm só instala o que serve a ele;
// para o instalador Intel faltariam:
//   - o pacote nativo da transcrição/detector de voz (sherpa-onnx-darwin-x64), que o npm pula;
//   - o ffmpeg do ffmpeg-static, que baixa só o da máquina e usa sempre o mesmo nome de arquivo.
// O pacote da outra arquitetura fica de fora de cada app (ver "files" no package.json).
//
// Ordem: o package.json lista x64 antes de arm64 para o node_modules terminar com os binários do
// Mac Apple Silicon (o do Marcus e o do GitHub), que são os que `npm test` e `npm start` usam.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Arch } = require('builder-util');

const root = path.resolve(__dirname, '..');
const log = (msg) => console.log(`  • mac-arch-deps: ${msg}`);

/** 'x86_64' ou 'arm64', como o comando `file` descreve um executável do macOS. */
const machOArch = (file) => {
  const out = execFileSync('file', ['-b', file]).toString();
  return /x86_64/.test(out) ? 'x64' : /arm64/.test(out) ? 'arm64' : 'desconhecida';
};

function ensureSherpa(arch) {
  const dir = path.join(root, 'node_modules', `sherpa-onnx-darwin-${arch}`);
  if (fs.existsSync(dir)) return;
  // Mesma versão (e mesmo hash) que o package-lock.json já registra.
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages[`node_modules/sherpa-onnx-darwin-${arch}`];
  if (!lock) throw new Error(`o package-lock.json não tem sherpa-onnx-darwin-${arch}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xmeeting-sherpa-'));
  try {
    const tgz = execFileSync('npm', ['pack', `sherpa-onnx-darwin-${arch}@${lock.version}`, '--silent', '--pack-destination', tmp]).toString().trim().split('\n').pop();
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['-xzf', path.join(tmp, tgz), '--strip-components=1', '-C', dir]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  log(`baixei sherpa-onnx-darwin-${arch}@${lock.version}`);
}

function ensureFfmpeg(arch) {
  const dir = path.join(root, 'node_modules', 'ffmpeg-static');
  const bin = path.join(dir, 'ffmpeg');
  if (fs.existsSync(bin) && machOArch(bin) === arch) return;
  fs.rmSync(bin, { force: true });
  execFileSync(process.execPath, [path.join(dir, 'install.js')], { env: { ...process.env, npm_config_arch: arch }, stdio: 'inherit' });
  if (machOArch(bin) !== arch) throw new Error(`o ffmpeg baixado não é ${arch}`);
  log(`ffmpeg ${arch} no lugar`);
}

exports.default = async function macArchDeps(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = Arch[context.arch];
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`arquitetura de Mac sem suporte: ${arch}`);
  ensureSherpa(arch);
  ensureFfmpeg(arch);
};

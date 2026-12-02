#!/bin/bash
# Teste de ponta a ponta do som no Linux (roda no GitHub Actions, .github/workflows/linux-audio.yml).
# Sobe o sistema de som ($1 = pipewire | pulseaudio) com duas saídas: "alto_falantes" (a padrão) e
# "fone_bluetooth" (NÃO padrão, como o fone de quem participa da chamada). Grava com o app enquanto uma
# voz em português toca no fone; no meio, o fone "troca de perfil" (a saída some e volta com outro
# nome, como o Bluetooth faz quando o microfone do fone liga). Confere que a voz entrou na gravação.
# Resultado nos avisos públicos da execução (::notice / ::error).
set -u
SERVER="${1:-pipewire}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
note() { echo "::notice title=Som no Linux ($SERVER)::$*"; }
fail() { echo "::error title=Som no Linux ($SERVER)::$*"; exit 1; }

export XDG_RUNTIME_DIR="$(mktemp -d)"
chmod 700 "$XDG_RUNTIME_DIR"
eval "$(dbus-launch --sh-syntax)"

if [ "$SERVER" = pipewire ]; then
  pipewire & sleep 1; wireplumber & sleep 1; pipewire-pulse & sleep 3
else
  pulseaudio --start --exit-idle-time=-1 --log-target=stderr || fail "o PulseAudio não subiu"
  sleep 2
fi
pactl info >/dev/null 2>&1 || fail "o servidor de som não respondeu"

pactl load-module module-null-sink sink_name=alto_falantes sink_properties=device.description=Alto-falantes >/dev/null
pactl load-module module-null-sink sink_name=fone_bluetooth sink_properties=device.description=Fone >/dev/null
sleep 1
pactl set-default-sink alto_falantes
note "$(pactl info | grep -E 'Server Name|Default Sink' | tr '\n' ' ')"

FALA="$(mktemp -d)/fala.wav"
espeak-ng -v pt-br -s 150 -w "$FALA" "Bom dia pessoal, obrigado por entrarem na reunião. Vamos falar do cronograma da implantação e dos próximos passos do projeto." \
  || fail "espeak-ng não gerou a fala"

DATA="$(mktemp -d)"
mkdir -p "$DATA/XMeetingNotes"
echo '{"loginItemConfigured":true,"notifyMeetings":false}' > "$DATA/XMeetingNotes/settings.json"

# A chamada: fala no fone (saída que NÃO é a padrão); aos ~14 s o fone troca de perfil.
(
  sleep 5
  paplay --device=fone_bluetooth "$FALA"
  ID=$(pactl list short modules | awk '/sink_name=fone_bluetooth/ {print $1}')
  pactl unload-module "$ID"
  pactl load-module module-null-sink sink_name=fone_bluetooth_handsfree sink_properties=device.description=Fone-HFP >/dev/null
  sleep 3
  paplay --device=fone_bluetooth_handsfree "$FALA"
) &
CALL=$!

cd "$ROOT"
LOCALAPPDATA="$DATA" XMEETING_GOOGLE_CLIENT_ID=teste timeout 180 xvfb-run -a npx electron . --no-sandbox \
  --selftest=32 --no-transcribe --keep --screenshot="$DATA/telas" --fake-user=teste@gmail.com --fake-no-calendar \
  > "$DATA/log.txt" 2>&1
wait "$CALL" 2>/dev/null
grep -E "selftest|\[dev\]" "$DATA/log.txt" | cut -c1-300

META="$(ls "$DATA"/XMeetingNotes/meetings/*/meta.json 2>/dev/null | head -1)"
[ -n "$META" ] || { tail -30 "$DATA/log.txt"; fail "a gravação não foi criada"; }
node -e '
const m = require(process.argv[1]);
const fala = 2 * Number(process.argv[2]);
const pick = m.systemCapture ?? {};
const linux = m.captureInfo?.linux ?? {};
const resumo = `status=${m.status} trilha do sistema=${pick.source ?? "chromium (sem captura própria)"} fala na captura própria=${pick.nativeSec ?? "-"} s, no Chromium=${pick.chromiumSec ?? "-"} s (tocadas ${fala.toFixed(0)} s) problema=${m.captureInfo?.nativeProblem ?? "nenhum"} audioProblem=${m.audioProblem ?? "nenhum"} saídas=${(linux.sinks ?? []).map((s) => s.name).join(",")}`;
console.log(`::notice title=Resultado::${resumo}`);
if (m.status !== "ready") process.exit(2);
if (pick.source !== "native") process.exit(3);
if ((pick.nativeSec ?? 0) < fala * 0.6) process.exit(4); // as duas falas, antes e depois da troca de perfil
' "$META" "$(soxi -D "$FALA" 2>/dev/null || python3 -c "import wave,sys; w=wave.open(sys.argv[1]); print(w.getnframes()/w.getframerate())" "$FALA")"
case $? in
  0) note "OK: a voz tocada no fone (saída não padrão) foi gravada, antes e depois da troca de perfil." ;;
  2) fail "a reunião não ficou pronta" ;;
  3) fail "o app não usou a captura própria do Linux (a voz no fone não foi ouvida)" ;;
  4) fail "a captura própria ouviu menos fala do que a tocada (perdeu a troca de perfil?)" ;;
  *) fail "não consegui ler o resultado" ;;
esac

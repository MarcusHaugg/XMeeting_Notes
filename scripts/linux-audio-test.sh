#!/bin/bash
# Teste de ponta a ponta do som no Linux (roda no GitHub Actions, .github/workflows/linux-audio.yml).
# Sobe o sistema de som ($1 = pipewire | pulseaudio) com duas saídas: "alto_falantes" (a padrão) e
# "fone_bluetooth" (NÃO padrão, como o fone de quem participa da chamada). Grava com o app enquanto uma
# voz em português toca no fone; no meio, o fone "troca de perfil" (a saída some e volta com outro
# nome, como o Bluetooth faz quando o microfone do fone liga). Confere que a voz entrou na gravação.
# Resultado nos avisos públicos da execução (::notice / ::error).
# $2 = fonte (roda o código direto) | appimage (monta e roda o AppImage de verdade).
# O fone fica com o volume em 20%: no PulseAudio, a gravação pela saída sai ~40 dB mais baixa, que é
# o "Outros quase mudo" visto no Linux; o app precisa gravar direto do programa ou nivelar.
set -u
SERVER="${1:-pipewire}"
MODE="${2:-fonte}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
note() { echo "::notice title=Som no Linux ($SERVER, $MODE)::$*"; }
fail() { echo "::error title=Som no Linux ($SERVER, $MODE)::$*"; exit 1; }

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
pactl set-sink-volume fone_bluetooth 20%
note "$(pactl info | grep -E 'Server Name|Default Sink' | tr '\n' ' ')"
# O app roda em português, como nos computadores da equipe (o pactl responde traduzido).
export LANG=pt_BR.UTF-8 LC_ALL=pt_BR.UTF-8 LANGUAGE=pt_BR:pt
note "pactl em português: $(pactl info 2>&1 | head -2 | tr '\n' ' ')"


FALA="$(mktemp -d)/fala.wav"
espeak-ng -v pt-br -s 150 -w "$FALA" "Bom dia pessoal, obrigado por entrarem na reunião. Vamos falar do cronograma da implantação e dos próximos passos do projeto." \
  || fail "espeak-ng não gerou a fala"

DATA="$(mktemp -d)"
mkdir -p "$DATA/XMeetingNotes"
echo '{"loginItemConfigured":true,"notifyMeetings":false}' > "$DATA/XMeetingNotes/settings.json"

# A chamada: fala no fone (saída que NÃO é a padrão); depois o fone troca de perfil e fala de novo.
# Só começa quando a gravação já começou (o AppImage leva vários segundos para abrir: antes, a 1ª
# fala tocava inteira antes de o app gravar, e o teste culpava a captura).
(
  for i in $(seq 1 120); do
    ls "$DATA"/XMeetingNotes/meetings/*/meta.json >/dev/null 2>&1 && break
    sleep 0.5
  done
  sleep 2
  paplay --device=fone_bluetooth "$FALA"
  ID=$(pactl list short modules | awk '/sink_name=fone_bluetooth/ {print $1}')
  pactl unload-module "$ID"
  pactl load-module module-null-sink sink_name=fone_bluetooth_handsfree sink_properties=device.description=Fone-HFP >/dev/null
  pactl set-sink-volume fone_bluetooth_handsfree 20%
  sleep 3
  paplay --device=fone_bluetooth_handsfree "$FALA"
) &
CALL=$!

cd "$ROOT"
if [ "$MODE" = appimage ]; then
  APP="$(ls "$ROOT"/dist/*.AppImage | head -1)"
  [ -n "$APP" ] || fail "o AppImage não foi montado"
  chmod +x "$APP"
  RUN=("$APP" --appimage-extract-and-run)
else
  RUN=(npx electron .)
fi
LOCALAPPDATA="$DATA" XMEETING_GOOGLE_CLIENT_ID=teste timeout 180 xvfb-run -a "${RUN[@]}" --no-sandbox \
  --selftest=40 --no-transcribe --keep --screenshot="$DATA/telas" --fake-user=teste@gmail.com --fake-no-calendar \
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
const resumo = `status=${m.status} trilha=${pick.source ?? "chromium (sem captura própria)"} via=${pick.via ?? "-"} fala: por saída ${pick.sinkSec ?? "-"} s, por programa ${pick.streamSec ?? "-"} s, Chromium ${pick.chromiumSec ?? "-"} s (tocadas ${fala.toFixed(0)} s) pico=${pick.peakDb ?? "-"} dB ganho=${pick.boostDb ?? 0} dB problema=${m.captureInfo?.nativeProblem ?? "nenhum"} audioProblem=${m.audioProblem ?? "nenhum"} saídas=${(linux.sinks ?? []).map((s) => s.name).join(",")}`;
console.log(`::notice title=Resultado::${resumo}`);
console.log(`::notice title=Gravações::${(pick.captures ?? []).map((c) => `${c.kind} ${c.who} a partir de ${c.fromSec}s por ${c.sec}s`).join(" | ") || "nenhuma"}`);
if (m.captureInfo?.nativeProblem) process.exit(5);
if (m.status !== "ready") process.exit(2);
if (pick.source !== "native") process.exit(3);
if ((pick.nativeSec ?? 0) < fala * 0.6) process.exit(4); // as duas falas, antes e depois da troca de perfil
if ((pick.peakDb ?? -99) + (pick.boostDb ?? 0) < -12) process.exit(6); // gravou, mas baixo demais
' "$META" "$(soxi -D "$FALA" 2>/dev/null || python3 -c "import wave,sys; w=wave.open(sys.argv[1]); print(w.getnframes()/w.getframerate())" "$FALA")"
case $? in
  0) note "OK: a voz tocada no fone (saída não padrão, volume 20%) foi gravada em volume normal, antes e depois da troca de perfil." ;;
  5) fail "o app achou que falta o componente de som (o aviso falso de instalar o pulseaudio-utils)" ;;
  6) fail "gravou a voz, mas baixa demais" ;;
  2) fail "a reunião não ficou pronta" ;;
  3) fail "o app não usou a captura própria do Linux (a voz no fone não foi ouvida)" ;;
  4) fail "a captura própria ouviu menos fala do que a tocada (perdeu a troca de perfil?)" ;;
  *) fail "não consegui ler o resultado" ;;
esac

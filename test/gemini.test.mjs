import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

// Servidor falso no lugar do Gemini: guarda o corpo de cada pedido para conferir o formato.
const pedidos = [];
let sobrecarregados = new Set(); // modelos que respondem 503 ("high demand")

const RESUMO = { summary: 'ok', decisions: [], action_items: [], topics: [] };

const servidor = http.createServer((req, res) => {
  const partes = [];
  req.on('data', (c) => partes.push(c));
  req.on('end', () => {
    const corpo = Buffer.concat(partes).toString();
    const host = `http://${req.headers.host}`;
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    if (req.url.startsWith('/upload/v1beta/files') && req.headers['x-goog-upload-command'] === 'start') {
      res.writeHead(200, { 'x-goog-upload-url': `${host}/upload-final` });
      return res.end('{}');
    }
    if (req.url === '/upload-final') {
      return json(200, { file: { name: 'files/abc', uri: `${host}/v1beta/files/abc`, mimeType: 'audio/mp3', state: 'ACTIVE' } });
    }
    if (req.url === '/v1beta/interactions') {
      const pedido = JSON.parse(corpo);
      pedidos.push(pedido);
      if (sobrecarregados.has(pedido.model)) {
        // retry-after curto para o teste não esperar os 5 s + 15 s de verdade
        return json(503, { error: { message: `${pedido.model} is currently experiencing high demand` } }, { 'retry-after': '0.001' });
      }
      const texto = pedido.response_format ? JSON.stringify(RESUMO) : 'olá';
      return json(200, { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: texto }] }] });
    }
    json(200, {}); // DELETE do arquivo
  });
});

let gemini;
before(async () => {
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${servidor.address().port}`;
  gemini = await import('../server/gemini.js'); // lê GEMINI_API_BASE ao carregar
});
after(() => servidor.close());

test('transcrição manda o áudio como type "audio" (a API recusa type "file")', async () => {
  pedidos.length = 0;
  const r = await gemini.transcribeAudio(Buffer.from('x'), { apiKey: 'chave-falsa', language: 'pt-BR', diarize: true });
  assert.equal(r.text, 'olá');
  const [item] = pedidos[0].input;
  assert.equal(item.type, 'audio');
  assert.match(item.uri, /\/v1beta\/files\/abc$/);
  assert.equal(item.mime_type, 'audio/mp3');
  assert.equal(item.file_uri, undefined);
});

test('resumo usa o modelo reserva quando o principal está sobrecarregado (503)', async () => {
  pedidos.length = 0;
  sobrecarregados = new Set([gemini.MODELS.summary]);
  try {
    const r = await gemini.summarizeTranscript({ title: 't', date: 'd', notes: '', transcript: 'x' }, { apiKey: 'chave-falsa' });
    assert.equal(r.model, gemini.MODELS.summaryFallback);
    assert.equal(r.summary.summary, 'ok');
    // 1 pedido + 2 novas tentativas no principal, depois o reserva
    assert.deepEqual(
      pedidos.map((p) => p.model),
      [gemini.MODELS.summary, gemini.MODELS.summary, gemini.MODELS.summary, gemini.MODELS.summaryFallback]
    );
  } finally {
    sobrecarregados = new Set();
  }
});

test('503 em todos os modelos vira mensagem em português', async () => {
  sobrecarregados = new Set([gemini.MODELS.summary, gemini.MODELS.summaryFallback]);
  try {
    await assert.rejects(
      gemini.summarizeTranscript({ title: 't', date: 'd', notes: '', transcript: 'x' }, { apiKey: 'chave-falsa' }),
      (err) => err.status === 503 && /sobrecarregado/.test(err.message)
    );
  } finally {
    sobrecarregados = new Set();
  }
});

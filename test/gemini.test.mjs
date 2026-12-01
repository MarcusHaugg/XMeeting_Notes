import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';

// Servidor falso no lugar do Gemini: guarda o corpo do pedido de transcrição para conferir o formato.
const pedidos = [];
const servidor = http.createServer((req, res) => {
  const partes = [];
  req.on('data', (c) => partes.push(c));
  req.on('end', () => {
    const corpo = Buffer.concat(partes).toString();
    const host = `http://${req.headers.host}`;
    if (req.url.startsWith('/upload/v1beta/files')) {
      if (req.headers['x-goog-upload-command'] === 'start') {
        res.writeHead(200, { 'x-goog-upload-url': `${host}/upload-final` });
        return res.end('{}');
      }
    }
    if (req.url === '/upload-final') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ file: { name: 'files/abc', uri: `${host}/v1beta/files/abc`, mimeType: 'audio/mp3', state: 'ACTIVE' } }));
    }
    if (req.url === '/v1beta/interactions') {
      pedidos.push(JSON.parse(corpo));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'olá' }] }] }));
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}'); // DELETE do arquivo
  });
});

test('transcrição manda o áudio como type "audio" (a API recusa type "file")', async () => {
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const { transcribeAudio } = await import('../server/gemini.js'); // lê GEMINI_API_BASE ao carregar
    const r = await transcribeAudio(Buffer.from('x'), { apiKey: 'chave-falsa', language: 'pt-BR', diarize: true });
    assert.equal(r.text, 'olá');
    const [item] = pedidos[0].input;
    assert.equal(item.type, 'audio');
    assert.match(item.uri, /\/v1beta\/files\/abc$/);
    assert.equal(item.mime_type, 'audio/mp3');
    assert.equal(item.file_uri, undefined);
  } finally {
    servidor.close();
  }
});

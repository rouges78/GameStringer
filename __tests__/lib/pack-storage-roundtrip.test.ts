/**
 * Un file pubblicato deve tornare identico. Fino al 24/12/2026 il passaggio via Rust
 * perdeva il content-type del multipart: Storage salvava anche l'involucro e ogni
 * pack pubblicato dall'app veniva poi rifiutato dal controllo dell'impronta.
 */
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sha256Hex, unwrapMultipart, packFileBytes } from '@/lib/pack-integrity';
import { createGspack, importGspack } from '@/lib/gspack-manager';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@/lib/tauri-api', () => ({ isTauri: () => true, invoke }));

import { getSupabase, downloadPackFiles, fetchPackById } from '@/lib/social/community-hub-backend';

const enc = (s: string) => new TextEncoder().encode(s);
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const wrap = (b: Uint8Array) => new Uint8Array(Buffer.concat([
  enc('------WebKitFormBoundaryX\r\nContent-Disposition: form-data; name="cacheControl"\r\n\r\n3600\r\n'),
  enc('------WebKitFormBoundaryX\r\nContent-Disposition: form-data; name=""; filename="a.json"\r\nContent-Type: application/json\r\n\r\n'),
  b, enc('\r\n------WebKitFormBoundaryX--\r\n'),
]));
const json = (body: unknown) => ({ status: 200, status_text: 'OK', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Risponde come Supabase: elenco dei file, contenuto da Storage, contatore. */
function serve(stored: Uint8Array, sha256: string) {
  invoke.mockImplementation(async (_cmd: string, { req }: { req: { url: string } }) => {
    if (req.url.includes('/pack_files')) return json([{ name: 'a.json', path: 'packs/1/a.json', sha256 }]);
    if (req.url.includes('/storage/')) {
      return { status: 200, status_text: 'OK', headers: { 'content-type': 'application/octet-stream' }, body: '', body_base64: b64(stored) };
    }
    return json(null);
  });
}

beforeEach(async () => {
  invoke.mockReset();
  // Blob, File e FormData di jsdom non parlano con Response: servono quelli veri.
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', (await new Response(new URLSearchParams()).formData()).constructor);
});

describe('caricamento verso Storage', () => {
  it('dichiara il multipart e conserva ogni byte del file', async () => {
    invoke.mockResolvedValue(json({ Key: 'k', Id: 'i' }));
    const bytes = new Uint8Array([0x50, 0x4b, 0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80]);
    const { error } = await (await getSupabase()).storage.from('translation-packs').upload('packs/1/a.zip', new NodeFile([Buffer.from(bytes)], 'a.zip') as unknown as File);
    expect(error).toBeNull();
    const req = invoke.mock.calls.map(c => c[1].req).find(r => r.url.includes('/storage/'));
    const sent = new Uint8Array(Buffer.from(req.body_base64, 'base64'));
    const boundary = /^multipart\/form-data; ?boundary=(.+)$/.exec(req.headers['content-type'])?.[1];
    expect(boundary).toBeTruthy();
    expect(new TextDecoder('latin1').decode(sent).startsWith(`--${boundary}`)).toBe(true);
    expect(Array.from(unwrapMultipart(sent)!)).toEqual(Array.from(bytes));
  });
});

describe('scaricamento da Storage', () => {
  const original = enc('{"ciao":"è\\r\\n"}');

  it('legge un file salvato bene', async () => {
    serve(original, await sha256Hex(original));
    expect((await downloadPackFiles('1'))[0].content).toBe('{"ciao":"è\\r\\n"}');
  });

  it('recupera un vecchio file chiuso nel suo involucro', async () => {
    serve(wrap(original), await sha256Hex(original));
    expect((await downloadPackFiles('1'))[0].content).toBe('{"ciao":"è\\r\\n"}');
  });

  it('rifiuta un contenuto manomesso, anche dentro un involucro', async () => {
    const sha = await sha256Hex(original);
    serve(wrap(enc('{"ciao":"altro"}')), sha);
    await expect(downloadPackFiles('1')).rejects.toThrow('integrità');
    serve(enc('{"ciao":"altro"}'), sha);
    await expect(downloadPackFiles('1')).rejects.toThrow('integrità');
  });
});

describe('dal download al file da applicare al gioco', () => {
  it.each([
    ['testo', enc('{"ciao":"è 🎮"}'), '1.0'],
    ['testo con BOM', new Uint8Array([0xef, 0xbb, 0xbf, ...enc('{"a":"b"}')]), '1.0'],
    ['ogni byte possibile', Uint8Array.from({ length: 1024 }, (_, i) => i % 256), '1.1'],
  ])('%s: nessun byte perso', async (_n, bytes, version) => {
    serve(bytes, await sha256Hex(bytes));
    const files = (await downloadPackFiles('1')).map(f => ({ path: f.name, content: f.content, encoding: f.encoding, format: 'json' }));
    const { data } = await createGspack({
      gameName: 'g', platform: 'pc', sourceLanguage: 'en', targetLanguage: 'it', authorName: 'a', packName: 'p',
      description: '', quality: 'final', includeGlossary: false, includeNotes: false, files,
    });
    const pack = await importGspack(data);
    expect(pack.error).toBeUndefined();
    expect(pack.manifest!.version).toBe(version);
    expect(pack.files![0].stringCount).toBe(version === '1.0' ? 1 : 0);
    expect(Array.from(packFileBytes(pack.files![0]))).toEqual(Array.from(bytes));
  });
});

it('la dimensione del pack è la somma dei file quando la riga non la dice', async () => {
  invoke.mockResolvedValue(json({ id: '1', status: 'pending', size: null, pack_files: [{ size: 31 }, { size: 1024 }] }));
  expect((await fetchPackById('1'))?.size).toBe(1055);
});

it('unwrapMultipart ignora ciò che non è un involucro', () => {
  expect(unwrapMultipart(enc('{"a":1}'))).toBeNull();
  expect(unwrapMultipart(enc('--- titolo markdown\r\n\r\ntesto'))).toBeNull();
});

import { open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const mode = process.env.STORAGE || 'local';
const { MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_DRIVE_ID, MS_FOLDER_ID } = process.env;
if (!['local', 'onedrive'].includes(mode)) throw new Error('Use STORAGE=local or STORAGE=onedrive');
if (mode === 'onedrive' && ![MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_DRIVE_ID, MS_FOLDER_ID].every(Boolean)) {
  throw new Error('OneDrive mode requires all five MS_ settings');
}
const encode = encodeURIComponent;
let token;
let refreshAt = 0;
async function accessToken() {
  if (Date.now() < refreshAt) return token;
  const response = await fetch('https://login.microsoftonline.com/' + encode(MS_TENANT_ID) + '/oauth2/v2.0/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: MS_CLIENT_ID, client_secret: MS_CLIENT_SECRET,
      grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Microsoft token request returned ' + response.status);
  const result = await response.json();
  token = result.access_token;
  refreshAt = Date.now() + (result.expires_in - 60) * 1000;
  return token;
}

export function proofStorage(directory) {
  const path = name => join(directory, name);
  async function graph(name, suffix = '', options = {}) {
    if (!MS_DRIVE_ID || !MS_FOLDER_ID || !MS_CLIENT_SECRET || !MS_CLIENT_ID || !MS_TENANT_ID) {
      throw new Error('OneDrive settings are required to access existing OneDrive proof');
    }
    const url = 'https://graph.microsoft.com/v1.0/drives/' + encode(MS_DRIVE_ID)
      + '/items/' + encode(MS_FOLDER_ID) + ':/' + encode(name) + suffix;
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(90000),
      headers: { ...options.headers, Authorization: 'Bearer ' + await accessToken() } });
    if (!response.ok && response.status !== 404 && response.status !== 302) throw new Error('Microsoft Graph returned ' + response.status);
    return response;
  }
  return {
    async save(name, type, bytes) {
      if (mode === 'local') return writeFile(path(name), bytes, { flag: 'wx', mode: 0o600 });
      const response = await graph(name, ':/content', { method: 'PUT', body: bytes, headers: { 'Content-Type': type } });
      if (!response.ok) throw new Error('OneDrive proof folder could not be found');
      await response.body?.cancel();
    },
    async remove(proof) {
      if (proof.backend === 'local') return rm(path(proof.name), { force: true });
      const response = await graph(proof.name, '', { method: 'DELETE' });
      await response.body?.cancel();
    },
    async play(proof, req, res) {
      const range = req.headers.range;
      if (proof.backend === 'onedrive') {
        let response = await graph(proof.name, ':/content', { redirect: 'manual' });
        if (response.status === 302) {
          const location = new URL(response.headers.get('location'));
          await response.body?.cancel();
          if (location.protocol !== 'https:') throw new Error('OneDrive supplied an invalid download URL');
          response = await fetch(location, {
            headers: range ? { Range: range } : {},
            signal: AbortSignal.timeout(90000)
          });
        }
        if (!response.ok && ![404, 416].includes(response.status)) {
          await response.body?.cancel();
          throw new Error('OneDrive download returned ' + response.status);
        }
        const headers = { 'Content-Type': proof.mime };
        for (const key of ['content-range', 'content-length', 'accept-ranges']) {
          if (response.headers.has(key)) headers[key] = response.headers.get(key);
        }
        if (response.status === 404) {
          await response.body?.cancel();
          res.writeHead(404).end();
          return;
        }
        res.writeHead(response.status, headers);
        for await (const chunk of response.body) {
          if (res.destroyed) break;
          if (!res.write(chunk)) {
            await new Promise(resolve => {
              const resume = () => {
                res.off('drain', resume);
                res.off('close', resume);
                resolve();
              };
              res.once('drain', resume);
              res.once('close', resume);
              if (res.destroyed) resume();
            });
          }
        }
        res.end();
        return;
      }
      const { size } = await stat(path(proof.name));
      const headers = { 'Content-Type': proof.mime, 'Accept-Ranges': 'bytes' };
      if (!range) {
        res.writeHead(200, { ...headers, 'Content-Length': size }).end(await readFile(path(proof.name)));
        return;
      }
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
      const end = match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (!match || start > end || !Number.isSafeInteger(start)) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        return;
      }
      const file = await open(path(proof.name));
      try {
        const bytes = Buffer.alloc(end - start + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, start);
        res.writeHead(206, { ...headers, 'Content-Length': bytesRead,
          'Content-Range': 'bytes ' + start + '-' + (start + bytesRead - 1) + '/' + size }).end(bytes.subarray(0, bytesRead));
      } finally {
        await file.close();
      }
    }
  };
}

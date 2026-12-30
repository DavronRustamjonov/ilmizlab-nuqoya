import { put, list } from '@vercel/blob';
import { createHash } from 'node:crypto';

async function total(prefix) {
  let cursor, count = 0;
  do {
    const result = await list({ prefix, cursor, limit: 1000 });
    count += result.blobs.length;
    cursor = result.hasMore ? result.cursor : undefined;
  } while (cursor);
  return count;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST'].includes(req.method)) return res.status(405).end();
  try {
    if (req.method === 'POST') {
      if (req.headers.origin !== 'https://' + req.headers.host ||
          req.headers['content-type'] !== 'application/json') return res.status(403).end();
      const { id, event } = req.body || {};
      if (!/^[a-f0-9]{32}$/.test(id) || !['visit','start'].includes(event)) return res.status(400).end();
      const key = createHash('sha256').update(id).digest('hex');
      const mark = prefix => put(prefix + '/' + key, '1', {
        access: 'private', addRandomSuffix: false, allowOverwrite: true
      });
      await mark('visit');
      if (event === 'start') await mark('start');
    }
    const [started, visitors] = await Promise.all([total('start/'),total('visit/')]);
    res.json({visitors,started});
  } catch (e) {
    console.error('Statistics unavailable', e.name);
    res.status(503).json({error:'unavailable'});
  }
}

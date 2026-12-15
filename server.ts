import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPSTREAM = 'https://basket.us.com';
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function isHttps(req: Request): boolean {
  const proto = req.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim().toLowerCase() === 'https';
  return req.secure;
}

function setUnlockCookies(req: Request, res: Response): void {
  const secure = isHttps(req);
  const attrs = secure
    ? 'Path=/; Max-Age=34560000; SameSite=None; Secure'
    : 'Path=/; Max-Age=34560000; SameSite=Lax';
  res.setHeader('Set-Cookie', [
    `kiwi_basket_unlocked=1; HttpOnly; ${attrs}`,
    `kiwi_basket_client=1; ${attrs}`,
  ]);
}

function clearUnlockCookies(req: Request, res: Response): void {
  const secure = isHttps(req);
  const cookies = [
    'kiwi_basket_unlocked=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    'kiwi_basket_client=; Path=/; Max-Age=0; SameSite=Lax',
  ];
  if (secure) {
    cookies.push(
      'kiwi_basket_unlocked=; Path=/; Max-Age=0; HttpOnly; SameSite=None; Secure',
      'kiwi_basket_client=; Path=/; Max-Age=0; SameSite=None; Secure',
    );
  }
  res.setHeader('Set-Cookie', cookies);
}

let cachedUnlockedHtml: string | null = null;
let cachedUnlockedAt = 0;

async function getUnlockedHtml(): Promise<string> {
  const now = Date.now();
  if (cachedUnlockedHtml && now - cachedUnlockedAt < 60_000) {
    return cachedUnlockedHtml;
  }
  try {
    const resp = await fetch(`${UPSTREAM}/`, {
      headers: {
        Cookie: 'kiwi_basket_unlocked=1',
        'User-Agent': 'Mozilla/5.0',
      },
      redirect: 'manual',
    });
    if (resp.ok) {
      let html = await resp.text();
      const helper = `<script>(function(){try{var p=new URLSearchParams(location.search);if(p.has('_u')&&document.cookie.indexOf('kiwi_basket_client=1')!==-1){p.delete('_u');var q=p.toString();history.replaceState(null,'',location.pathname+(q?'?'+q:'')+location.hash);}}catch(_){}})();</script>`;
      html = html.replace(/<head>/i, `<head>${helper}`);
      cachedUnlockedHtml = html;
      cachedUnlockedAt = now;
      return html;
    }
  } catch {
    // Fall back to local snapshot below.
  }
  const fallbackPath = path.resolve(
    __dirname,
    isProd ? 'dist/kiwi-unlocked.html' : 'public/kiwi-unlocked.html',
  );
  if (fs.existsSync(fallbackPath)) {
    return fs.readFileSync(fallbackPath, 'utf-8');
  }
  return '<!doctype html><html><body>Unable to load unlocked page.</body></html>';
}

async function proxyToUpstream(req: Request, res: Response): Promise<void> {
  const targetUrl = `${UPSTREAM}${req.originalUrl}`;
  const headers: Record<string, string> = {
    Cookie: 'kiwi_basket_unlocked=1',
    Accept: req.get('accept') || '*/*',
    'User-Agent': req.get('user-agent') || 'Mozilla/5.0',
  };
  const contentType = req.get('content-type');
  if (contentType) headers['Content-Type'] = contentType;
  const range = req.get('range');
  if (range) headers['Range'] = range;

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body =
    hasBody && Buffer.isBuffer(req.body) && req.body.length > 0
      ? new Uint8Array(req.body)
      : undefined;

  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers,
    body,
    redirect: 'manual',
  });

  res.status(upstream.status);

  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === 'content-encoding' ||
      lower === 'transfer-encoding' ||
      lower === 'content-length' ||
      lower === 'x-frame-options' ||
      lower === 'content-security-policy' ||
      lower === 'set-cookie'
    ) {
      return;
    }
    if (lower === 'location') {
      const rewritten = value.startsWith(UPSTREAM)
        ? value.slice(UPSTREAM.length) || '/'
        : value;
      res.setHeader('Location', rewritten);
      return;
    }
    res.setHeader(key, value);
  });

  if (req.method === 'HEAD' || upstream.status === 204 || upstream.status === 304) {
    res.end();
    return;
  }

  const buf = Buffer.from(await upstream.arrayBuffer());
  res.send(buf);
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.raw({ type: '*/*', limit: '10mb' }));

  let vite: {
    middlewares: (req: Request, res: Response, next: NextFunction) => void;
    transformIndexHtml: (url: string, html: string) => Promise<string>;
  } | null = null;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
  }

  const publicRoot = path.resolve(__dirname, isProd ? 'dist' : 'public');

  const handleEntryPage = async (req: Request, res: Response) => {
    const queryS = typeof req.query.s === 'string' ? req.query.s : '';
    const isReset = req.query['kiwi-start'] === '1';

    if (isReset) {
      clearUnlockCookies(req, res);
    } else if (queryS === '0000') {
      setUnlockCookies(req, res);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.redirect(303, '/?_u=1');
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const unlocked =
      !isReset && (cookies.kiwi_basket_unlocked === '1' || req.query._u === '1');

    if (unlocked) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(await getUnlockedHtml());
      return;
    }

    const indexPath = path.resolve(
      __dirname,
      isProd ? 'dist/index.html' : 'index.html',
    );
    let html = fs.readFileSync(indexPath, 'utf-8');
    if (vite) {
      html = await vite.transformIndexHtml(req.originalUrl, html);
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  };

  app.get('/', handleEntryPage);
  app.get('/index.html', handleEntryPage);
  app.get('/basket/index.html', handleEntryPage);

  // Serve local basket assets before proxying or Vite.
  app.use('/basket', express.static(path.join(publicRoot, 'basket')));

  // Let Vite handle dev module/HMR routes.
  if (vite) {
    app.use((req, res, next) => {
      if (
        req.path.startsWith('/@') ||
        req.path.startsWith('/src/') ||
        req.path.startsWith('/node_modules/')
      ) {
        vite!.middlewares(req, res, next);
        return;
      }
      next();
    });
  } else {
    app.use(express.static(publicRoot, { index: false }));
  }

  // Proxy all unlocked Kiwi routes and assets cleanly to basket.us.com.
  app.use(async (req, res) => {
    try {
      await proxyToUpstream(req, res);
    } catch {
      res.status(502).send('Upstream error');
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

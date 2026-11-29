import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('./web', import.meta.url));
const types = {html:'text/html', js:'text/javascript', css:'text/css', json:'application/json', wav:'audio/wav'};
const port = Number(process.env.PORT ?? 8055);
createServer(async (req, res) => {
    try {
        if (req.method !== 'GET') { res.writeHead(405).end(); return; }
        const url = new URL(req.url, 'http://localhost');
        const file = resolve(root, url.pathname === '/' ? 'index.html' : '.' + decodeURIComponent(url.pathname));
        const type = types[file.split('.').at(-1)];
        if (!file.startsWith(root + sep) || !type) { res.writeHead(404).end(); return; }
        const contents = await readFile(file);
        res.writeHead(200, {'Content-Type':`${type}; charset=utf-8`}).end(contents);
    } catch {
        if (!res.headersSent) res.writeHead(404);
        res.end();
    }
}).listen(port, '127.0.0.1', () => console.log(`Impulse Loom at http://127.0.0.1:${port}`));

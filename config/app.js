const Koa = require('koa');
const compress = require('koa-compress');
const fsPromise = require('fs').promises;
const {
    DEV_META_PATH,
    getDebugProjectJsonBuffer,
    getDistIndexHtmlPath,
    readServedFileBuffer,
    listProjectFiles,
    buildFileManifest,
} = require('./devManifest');

const app = new Koa();

app.use(compress({
    filter: function (_content_type) {
        return true;
    },
    threshold: 512,
    flush: require('zlib').Z_SYNC_FLUSH,
}));

app.use(async (ctx) => {
    const now = new Date();
    console.log(`[${now.toLocaleDateString()} ${now.toLocaleTimeString()}] load: ${ctx.path}`);

    if (ctx.path === '/') {
        const fileList = await listProjectFiles();
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = JSON.stringify([...fileList, DEV_META_PATH]);
        return;
    }

    if (ctx.path === '/project.json') {
        // DebugPlayer 调试加载时直接运行本地构建，避免 main.js 又去下载线上 Release
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = getDebugProjectJsonBuffer();
        return;
    }

    if (ctx.path === '/dist/index.html') {
        ctx.type = 'text/html; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = await fsPromise.readFile(getDistIndexHtmlPath());
        return;
    }

    if (ctx.path === DEV_META_PATH) {
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {
            serverUrl: `${ctx.protocol}://${ctx.host}`,
            buildId: 0,
            updatedAt: Date.now(),
            files: await buildFileManifest(),
        };
        return;
    }

    if (ctx.path === '/___dev_manifest') {
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {
            status: 'ready',
            buildId: 0,
            updatedAt: Date.now(),
            errorSummary: '',
            files: await buildFileManifest(),
        };
        return;
    }

    try {
        ctx.set('Cache-Control', 'no-store');
        ctx.body = await readServedFileBuffer(ctx.path);
    } catch (_e) {
        ctx.status = 404;
        ctx.body = 'Not Found';
    }
});

app.listen(2516, () => {
    const ipList = getLocalIP();
    console.log('访问地址：');
    ipList.forEach(ip => {
        console.log(`http://${ip}:2516`);
    });
    console.log('\n');
});

function getLocalIP() {
    const interfaces = require('os').networkInterfaces();
    const res = [];
    for (const devName in interfaces) {
        const iface = interfaces[devName];
        for (let i = 0; i < iface.length; i++) {
            const alias = iface[i];
            if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
                res.push(alias.address);
            }
        }
    }
    return res;
}

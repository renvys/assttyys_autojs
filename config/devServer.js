const Koa = require('koa');
const { koaBody } = require('koa-body');
const staticServe = require('koa-static');
const mount = require('koa-mount');
const compress = require('koa-compress');
const fsPromise = require('fs').promises;
const {
    DEV_META_PATH,
    getDebugProjectJsonBuffer,
    getDistIndexHtmlPath,
    listProjectFiles,
    buildFileManifest,
} = require('./devManifest');

const app = new Koa();

const buildState = {
    status: 'ready', // 'compiling' | 'ready' | 'error'
    buildId: 0,
    updatedAt: Date.now(),
    errorSummary: '',
};

app.use(koaBody());

app.use(compress({
    filter: function (_content_type) {
        return true;
    },
    threshold: 512,
}));

app.use(async (ctx, next) => {
    if (ctx.path !== '/___dev_log') {
        console.log(`[${ctx.method}] ${ctx.path}`);
    }
    if (ctx.path === '/') {
        const fileList = await listProjectFiles();
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = JSON.stringify([...fileList, DEV_META_PATH]);
    } else if (ctx.path === '/project.json') {
        // DebugPlayer 调试加载时直接运行本地构建，避免 main.js 又去下载线上 Release
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = getDebugProjectJsonBuffer();
    } else if (ctx.path === '/dist/index.html') {
        ctx.type = 'text/html; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = await fsPromise.readFile(getDistIndexHtmlPath());
    } else if (ctx.path === DEV_META_PATH) {
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {
            serverUrl: `${ctx.protocol}://${ctx.host}`,
            buildId: buildState.buildId,
            updatedAt: buildState.updatedAt,
            files: await buildFileManifest(),
        };
    } else if (ctx.path === '/___dev_manifest') {
        ctx.type = 'application/json; charset=utf-8';
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {
            status: buildState.status,
            buildId: buildState.buildId,
            updatedAt: buildState.updatedAt,
            errorSummary: buildState.errorSummary,
            files: buildState.status === 'ready' ? await buildFileManifest() : {},
        };
    } else if (ctx.path === '/___dev_log') {
        const { t, m, d } = ctx.request.body;
        if (['info', 'log', 'trace', 'debug', 'error'].includes(m));
        const dt = new Date(t);
        console.log(`[remote] ${dt.toLocaleString()}.${dt.getTime() % 1000}/${m}: ${d}`);
        ctx.body = 'success';
    } else {
        await next();
    }
});

// 使用 koa-static 中间件来提供静态文件服务
app.use(mount('/assets', staticServe('assets', { maxage: 0 })));
app.use(mount('/dist', staticServe('dist', { maxage: 0 })));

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

function formatCompilationErrors(stats) {
    const errors = (stats && stats.compilation && stats.compilation.errors) || [];
    const summary = errors
        .slice(0, 3)
        .map(err => (err && err.message ? err.message : String(err)))
        .join('\n');
    return summary.length > 500 ? summary.slice(0, 500) : summary;
}

let count = 0;
class DevServer {
    apply(compiler) {
        const markCompiling = () => {
            buildState.status = 'compiling';
            buildState.errorSummary = '';
        };

        compiler.hooks.invalid.tap('DevServer', markCompiling);
        compiler.hooks.compile.tap('DevServer', markCompiling);

        compiler.hooks.done.tap('DevServer', (stats) => {
            const hasErrors = stats.hasErrors();
            if (hasErrors) {
                buildState.status = 'error';
                buildState.errorSummary = formatCompilationErrors(stats);
            } else {
                buildState.status = 'ready';
                buildState.buildId += 1;
                buildState.updatedAt = Date.now();
                buildState.errorSummary = '';
            }
            setTimeout(() => {
                count++;
                if (hasErrors) {
                    console.error('存在编译报错，请处理报错');
                } else {
                    console.log('代码已发生变更，请重新加载运行');
                }
                if (count === 1) {
                    app.listen(2516, () => {
                        const ipList = getLocalIP();
                        console.log('\n\n\nassttyys debug player 加载/日志地址:');
                        console.log(ipList.map(ip => `http://${ip}:2516`).join('\n'));
                    });
                }
            }, 500);
        });
    }
}

DevServer.app = app;
DevServer.buildState = buildState;

module.exports = DevServer;

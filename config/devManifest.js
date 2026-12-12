const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const fsPromise = fs.promises;

const PROJECT_ROOT = path.resolve(__dirname, '..');
const STATIC_ROOTS = ['assets', 'dist', 'project.json'];
const DEV_META_PATH = '/___dev_meta.json';

const localUiRoot = process.env.ASSTTYYS_UI_DIR
    ? path.resolve(process.env.ASSTTYYS_UI_DIR)
    : path.resolve(PROJECT_ROOT, '../assttyys_ui');
const localUiIndex = path.resolve(localUiRoot, 'dist/index.html');

/**
 * 在内存中生成 DebugPlayer 专用的 project.json，不修改仓库文件。
 */
function getDebugProjectJsonBuffer() {
    const projectPath = path.resolve(PROJECT_ROOT, 'project.json');
    const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
    project.main = 'dist/auto.js';
    return Buffer.from(JSON.stringify(project, null, 2), 'utf8');
}

/**
 * 优先返回本地 UI 仓库产物，使调试期修改 UI 无需重启 dev server。
 */
function getDistIndexHtmlPath() {
    if (fs.existsSync(localUiIndex)) {
        return localUiIndex;
    }
    return path.resolve(PROJECT_ROOT, 'dist/index.html');
}

/**
 * 校验相对路径并解析为合法的磁盘路径（仅允许 assets/ 与 dist/）。
 */
function resolveSafeStaticPath(urlPath) {
    if (typeof urlPath !== 'string' || !urlPath.startsWith('/')) {
        return null;
    }
    if (urlPath.includes('\0') || urlPath.includes('\\')) {
        return null;
    }
    const trimmed = urlPath.slice(1);
    const allowedRoots = [
        path.resolve(PROJECT_ROOT, 'assets'),
        path.resolve(PROJECT_ROOT, 'dist'),
    ];
    const resolved = path.resolve(PROJECT_ROOT, trimmed);
    for (const rootDir of allowedRoots) {
        if (resolved.startsWith(rootDir + path.sep)) {
            return resolved;
        }
    }
    return null;
}

async function readServedFileBuffer(urlPath) {
    if (urlPath === '/project.json') {
        return getDebugProjectJsonBuffer();
    }
    if (urlPath === '/dist/index.html') {
        return fsPromise.readFile(getDistIndexHtmlPath());
    }
    const safePath = resolveSafeStaticPath(urlPath);
    if (!safePath) {
        const err = new Error(`Illegal path: ${urlPath}`);
        err.code = 'ENOENT';
        throw err;
    }
    return fsPromise.readFile(safePath);
}

async function listProjectFiles() {
    const fileSet = new Set();

    async function walk(relPath) {
        if (relPath.endsWith('.')) {
            return;
        }
        const absPath = path.resolve(PROJECT_ROOT, relPath);
        let stat;
        try {
            stat = await fsPromise.stat(absPath);
        } catch (_e) {
            return;
        }
        if (stat.isDirectory()) {
            const entries = await fsPromise.readdir(absPath);
            for (const entry of entries) {
                await walk(`${relPath}/${entry}`);
            }
        } else {
            fileSet.add(`/${relPath.replace(/\\/g, '/')}`);
        }
    }

    for (const rootItem of STATIC_ROOTS) {
        await walk(rootItem);
    }

    if (!fileSet.has('/dist/index.html') && fs.existsSync(localUiIndex)) {
        fileSet.add('/dist/index.html');
    }

    return Array.from(fileSet).sort();
}

async function buildFileManifest() {
    const files = await listProjectFiles();
    const manifest = {};
    for (const relPath of files) {
        const buf = await readServedFileBuffer(relPath);
        const hash = crypto.createHash('sha1').update(buf).digest('hex');
        manifest[relPath] = {
            hash,
            size: buf.length,
        };
    }
    return manifest;
}

module.exports = {
    PROJECT_ROOT,
    STATIC_ROOTS,
    DEV_META_PATH,
    getDebugProjectJsonBuffer,
    getDistIndexHtmlPath,
    resolveSafeStaticPath,
    readServedFileBuffer,
    listProjectFiles,
    buildFileManifest,
};

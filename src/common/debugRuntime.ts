function normalizeRuntimePath(path: any) {
	return String(path || '').replace(/\\/g, '/').replace(/\/+$/, '');
}

function getEngineId(engine: any) {
	return typeof engine.getId === 'function' ? engine.getId() : engine.id;
}

/** 停止同一 DebugPlayer 项目目录下的旧脚本引擎，不影响其他 Auto.js 脚本。 */
export function stopPreviousDebugEngines(currentEngine: any, allEngines: any[], runtimePath: string, excludeEngineId?: any) {
	let currentId;
	try {
		currentId = getEngineId(currentEngine);
	} catch (error) {
		console.warn('[DebugPlayer] 无法读取当前脚本引擎 ID，跳过重载清理', error);
		return 0;
	}

	const targetPath = normalizeRuntimePath(runtimePath);
	if (currentId === undefined || currentId === null || !targetPath) {
		console.warn('[DebugPlayer] 当前脚本引擎或项目目录无效，跳过重载清理');
		return 0;
	}

	let stopped = 0;
	for (const engine of allEngines || []) {
		try {
			if (!engine || engine === currentEngine) continue;
			const engineId = getEngineId(engine);
			if (String(engineId) === String(currentId)) continue;
			if (excludeEngineId !== undefined && String(engineId) === String(excludeEngineId)) continue;

			const enginePath = normalizeRuntimePath(engine.cwd());
			if (enginePath !== targetPath && enginePath.indexOf(`${targetPath}.reload.`) !== 0) continue;
			engine.forceStop();
			stopped++;
		} catch (error) {
			console.warn('[DebugPlayer] 停止旧脚本引擎失败', error);
		}
	}
	return stopped;
}

/** 生成独立的重载控制脚本：验证新包后替换目录，并在失败时恢复旧版。 */
export function createDebugReloadBootstrap(oldEngineId: any, stagingPath: string, runtimePath: string, storageName: string, buildHash: string) {
	return `
var oldEngineId = ${JSON.stringify(oldEngineId)};
var stagingPath = ${JSON.stringify(stagingPath)};
var runtimePath = ${JSON.stringify(runtimePath)};
var buildHash = ${JSON.stringify(buildHash)};
var reloadStore = storages.create(${JSON.stringify(storageName)});
var nextEngine = null;
var nextEngineId = null;
var nextEngineStarted = false;
var backupPath = null;
var runtimeSwapped = false;
function findEngine(engineId) {
	if (engineId === null || engineId === undefined) return null;
	var running = engines.all();
	for (var i = 0; i < running.length; i++) {
		var engine = running[i];
		var id = typeof engine.getId === 'function' ? engine.getId() : engine.id;
		if (String(id) === String(engineId)) return engine;
	}
	return null;
}
try {
	var deadline = new Date().getTime() + 30000;
	var request = null;
	while (new Date().getTime() < deadline) {
		request = reloadStore.get('request');
		if (request && request.stagingPath === stagingPath) break;
		sleep(100);
	}
		if (!request || request.stagingPath !== stagingPath) throw new Error('等待重载指令超时');

		var oldEngine = findEngine(oldEngineId);
		if (oldEngine) oldEngine.forceStop();
		deadline = new Date().getTime() + 15000;
		while (findEngine(oldEngineId) && new Date().getTime() < deadline) sleep(100);
		if (findEngine(oldEngineId)) throw new Error('等待旧脚本停止超时');

		backupPath = runtimePath + '.previous.' + new Date().getTime();
		if (!files.move(runtimePath, backupPath)) throw new Error('保留旧版本失败');
		if (!files.move(stagingPath, runtimePath)) {
			files.move(backupPath, runtimePath);
			throw new Error('切换新版项目文件失败，已恢复旧版本');
		}
		runtimeSwapped = true;

		var nextRun = engines.execScriptFile(runtimePath + '/dist/auto.js', { path: runtimePath });
		if (!nextRun) throw new Error('启动新版脚本失败');
		nextEngine = nextRun.getEngine();
		if (!nextEngine) throw new Error('无法取得新版脚本引擎');
		nextEngineId = typeof nextEngine.getId === 'function' ? nextEngine.getId() : nextEngine.id;
		if (nextEngineId === undefined || nextEngineId === null) throw new Error('无法识别新版脚本引擎');
		nextEngineStarted = true;


	deadline = new Date().getTime() + 60000;
	while (new Date().getTime() < deadline) {
		var handoff = reloadStore.get('handoff');
		if (handoff && handoff.stagingPath === stagingPath && handoff.ready) break;
		if (nextEngineId !== null && nextEngineId !== undefined && !findEngine(nextEngineId)) {
			throw new Error('新版脚本启动失败');
		}
		sleep(200);
	}
		var handoff = reloadStore.get('handoff');
		if (!handoff || handoff.stagingPath !== stagingPath || !handoff.ready) throw new Error('等待新版界面就绪超时');
		reloadStore.remove('reloadPending');

		var project = JSON.parse(files.read(runtimePath + '/project.json'));

	if (project.main !== 'dist/auto.js' || !files.isFile(runtimePath + '/dist/auto.js')) {
		throw new Error('新版本入口检查失败');
	}
		reloadStore.put('runtimePath', runtimePath);
		reloadStore.remove('request');
		reloadStore.remove('handoff');
		reloadStore.remove('reloadPending');
		console.log('[DebugPlayer] 最新构建已启动 ' + buildHash);
		if (!files.removeDir(backupPath)) console.warn('[DebugPlayer] 旧版本备份清理失败: ' + backupPath);
		engines.myEngine().forceStop();

} catch (error) {
	console.error('[DebugPlayer] 调试重载失败', error);
	if (nextEngineStarted && nextEngineId !== null && nextEngineId !== undefined) {
		var failedEngine = findEngine(nextEngineId);
		if (failedEngine) failedEngine.forceStop();
		deadline = new Date().getTime() + 10000;
		while (findEngine(nextEngineId) && new Date().getTime() < deadline) sleep(100);
	}
		if (runtimeSwapped && backupPath && files.exists(backupPath)) {
			if (files.exists(runtimePath)) files.removeDir(runtimePath);
			if (!files.move(backupPath, runtimePath)) {
				console.error('[DebugPlayer] 恢复旧项目目录失败: ' + backupPath);
				toastLog('调试重载失败且旧项目恢复失败，请检查 DebugPlayer 文件目录');
			} else {
				runtimeSwapped = false;
			}
		}
		reloadStore.remove('request');

		var handoff = reloadStore.get('handoff');
		if (handoff && handoff.stagingPath === stagingPath && !runtimeSwapped) {
			if (files.exists(stagingPath)) files.removeDir(stagingPath);
			reloadStore.remove('handoff');
			reloadStore.remove('reloadPending');
		}
		if (runtimeSwapped) reloadStore.remove('reloadPending');

	try {

		if (!findEngine(oldEngineId)) engines.execScriptFile(runtimePath + '/dist/auto.js', { path: runtimePath });
	} catch (fallbackError) {
		console.error('[DebugPlayer] 恢复旧脚本失败', fallbackError);
		toastLog('调试重载失败，请从 DebugPlayer 重新加载');
	}
	engines.myEngine().forceStop();
}
`;
}

/** 拉取已编译的 DebugPlayer 项目到独立目录，返回新入口路径。 */
export function downloadDebugProject(serverUrl: string, runtimePath: string) {

	const baseUrl = String(serverUrl || '').replace(/\/+$/, '');
	if (!/^https?:\/\//i.test(baseUrl)) throw new Error('开发服务器地址必须以 http:// 或 https:// 开头');

	const buildResponse = http.get(`${baseUrl}/___debug_build`) as any;
	if (!buildResponse || buildResponse.statusCode !== 200) {
		throw new Error('无法读取开发服务器的编译状态');
	}
	const buildStatus = buildResponse.body.json();
	if (!buildStatus || !buildStatus.ready || !buildStatus.hash) {
		const buildError = String(buildStatus && buildStatus.error || '').trim();
		throw new Error(buildError || 'webpack 尚未成功编译，请查看电脑端构建日志');
	}

	const filesResponse = http.get(baseUrl) as any;
	if (!filesResponse || filesResponse.statusCode !== 200) throw new Error('无法读取开发服务器文件清单');
	const fileList = filesResponse.body.json();
	if (!Array.isArray(fileList) || !fileList.includes('/project.json') || !fileList.includes('/dist/auto.js')) {
		throw new Error('开发服务器文件清单缺少 project.json 或 dist/auto.js');
	}

	const normalizedRuntimePath = normalizeRuntimePath(runtimePath);
	if (!normalizedRuntimePath || !/\/debug_runtime$/.test(normalizedRuntimePath)) {
		throw new Error('当前目录不是 DebugPlayer 调试项目，已取消重载');
	}
	const stagingPath = `${normalizedRuntimePath}.reload.${new Date().getTime()}`;
	files.ensureDir(`${stagingPath}/`);

	try {
		for (const item of fileList) {
			if (typeof item !== 'string' || item.charAt(0) !== '/') throw new Error('开发服务器返回了无效文件路径');
			const relativePath = item.substring(1);
			const segments = relativePath.split('/');
			if (!segments.length || segments.some(segment => !segment || segment === '.' || segment === '..')) {
				throw new Error(`开发服务器返回了越界路径: ${item}`);
			}

			const response = http.get(`${baseUrl}${item}`) as any;
			if (!response || response.statusCode !== 200) throw new Error(`下载失败: ${item}`);
			const targetPath = `${stagingPath}/${relativePath}`;
			files.ensureDir(targetPath);
			files.writeBytes(targetPath, response.body.bytes());
		}

		const project = JSON.parse(files.read(`${stagingPath}/project.json`));
		if (project.main !== 'dist/auto.js' || !files.isFile(`${stagingPath}/dist/auto.js`)) {
			throw new Error('新版本入口校验失败，当前运行版本未更改');
		}
		const manifestResponse = http.get(`${baseUrl}/project.json`) as any;
		if (!manifestResponse || manifestResponse.statusCode !== 200) throw new Error('无法读取 DebugPlayer 项目入口配置');
		const manifest = manifestResponse.body.json();
		if (!manifest || manifest.main !== 'dist/auto.js') throw new Error('开发服务器尚未提供 DebugPlayer 调试入口');
		const latestBuildResponse = http.get(`${baseUrl}/___debug_build`) as any;
		if (!latestBuildResponse || latestBuildResponse.statusCode !== 200) throw new Error('无法再次确认电脑端编译状态');
		const latestBuild = latestBuildResponse.body.json();
		if (!latestBuild || !latestBuild.ready || latestBuild.hash !== buildStatus.hash) {
			throw new Error('下载期间代码发生了变化，请等待 webpack 再次编译后重试');
		}

		return {
			entryPath: `${stagingPath}/${project.main}`,
			stagingPath,
			runtimePath: normalizedRuntimePath,
			buildHash: String(buildStatus.hash),
		};
	} catch (error) {
		if (files.exists(stagingPath)) files.removeDir(stagingPath);
		throw error;
	}
}

import { isDebugPlayerRunning, myToast } from '@/common/toolAuto';
import { storeCommon } from '@/system/Store/store';
import drawFloaty from '@/system/drawFloaty';
import script from '@/system/script';

const DEV_META_FILE = '___dev_meta.json';
const DEV_RELOAD_STATE_FILE = '___dev_reload_state.json';
const DEBUG_SERVER_URL_STORE_KEY = 'debug_reload_server_url';
const COMPILE_POLL_INTERVAL_MS = 500;
const COMPILE_WAIT_TIMEOUT_MS = 30000;
const RELOAD_STATE_TTL_MS = 30000;

interface DevManifestEntry {
	hash: string;
	size: number;
}

interface DevMeta {
	serverUrl?: string;
	buildId?: number;
	updatedAt?: number;
	files?: Record<string, DevManifestEntry>;
}

interface DevManifestResponse {
	status: 'compiling' | 'ready' | 'error';
	buildId: number;
	updatedAt: number;
	errorSummary?: string;
	files: Record<string, DevManifestEntry>;
}

interface ReloadState {
	returnToBackground: boolean;
	updatedCount: number;
	removedCount: number;
	timestamp: number;
}

export interface DebugReloadOptions {
	onBeforeRestart?: () => void;
}

let appForeground = true;
let reloading = false;

export function setDebugAppForeground(flag: boolean): void {
	appForeground = !!flag;
}

export function isDebugAppForeground(): boolean {
	return appForeground;
}

function getMetaFilePath(): string {
	return files.cwd() + '/' + DEV_META_FILE;
}

function getReloadStateFilePath(): string {
	return files.cwd() + '/' + DEV_RELOAD_STATE_FILE;
}

function normalizeServerUrl(url: string): string {
	let trimmed = String(url || '').trim().replace(/\/+$/, '');
	if (!trimmed) return '';
	if (!/^https?:\/\//i.test(trimmed)) {
		trimmed = 'http://' + trimmed;
	}
	return trimmed;
}

function readLocalMeta(): DevMeta {
	const metaPath = getMetaFilePath();
	if (!files.isFile(metaPath)) {
		return { serverUrl: '', files: {} };
	}
	try {
		const parsed = JSON.parse(files.read(metaPath));
		return {
			serverUrl: typeof parsed?.serverUrl === 'string' ? parsed.serverUrl : '',
			buildId: typeof parsed?.buildId === 'number' ? parsed.buildId : 0,
			updatedAt: typeof parsed?.updatedAt === 'number' ? parsed.updatedAt : 0,
			files: parsed?.files && typeof parsed.files === 'object' ? parsed.files : {},
		};
	} catch (e) {
		console.warn('读取本地 ___dev_meta.json 失败，将回退全量校验', e);
		return { serverUrl: '', files: {} };
	}
}

function resolveInitialServerUrl(localMeta: DevMeta): string {
	const metaUrl = normalizeServerUrl(localMeta.serverUrl || '');
	if (metaUrl) return metaUrl;
	const storeSettings = storeCommon.get('settings', {});
	const remoteLogUrl = normalizeServerUrl(storeSettings?.remote_log_url || '');
	if (remoteLogUrl) return remoteLogUrl;
	return normalizeServerUrl(storeCommon.get(DEBUG_SERVER_URL_STORE_KEY, ''));
}

function isManagedRelPath(relPath: string): boolean {
	if (typeof relPath !== 'string') return false;
	if (relPath.indexOf('\\') !== -1 || relPath.indexOf('..') !== -1) return false;
	if (relPath === '/project.json') return true;
	return relPath.indexOf('/dist/') === 0 || relPath.indexOf('/assets/') === 0;
}

function toLocalFilePath(relPath: string): string {
	return files.cwd() + relPath;
}

function encodeUrlPath(relPath: string): string {
	return relPath
		.split('/')
		.map((segment, index) => (index === 0 ? '' : encodeURIComponent(segment)))
		.join('/');
}

function closeResponse(response: any): void {
	try {
		if (response && response.body && typeof response.body.close === 'function') {
			response.body.close();
		}
	} catch (_e) {
		// 忽略关闭异常
	}
}

function fetchManifest(serverUrl: string): DevManifestResponse {
	let response: any = null;
	try {
		response = http.get(serverUrl + '/___dev_manifest');
		if (!response || response.statusCode !== 200) {
			const code = response ? response.statusCode : '无响应';
			throw new Error('接口返回状态码 ' + code);
		}
		const text = response.body.string();
		const data = JSON.parse(text);
		if (!data || typeof data.status !== 'string') {
			throw new Error('返回数据格式无效');
		}
		return data as DevManifestResponse;
	} finally {
		closeResponse(response);
	}
}

function promptServerUrlRetry(currentUrl: string, errorMessage: string): string | null {
	const latch = new java.util.concurrent.CountDownLatch(1);
	let result: string | null = null;
	const safeErr = String(errorMessage || '连接失败').slice(0, 300);

	ui.post(() => {
		try {
			const customView = ui.inflate(
				`<vertical padding="16 12 16 4">
					<text id="errText" textColor="#666666" textSize="13sp" margin="0 0 0 8"/>
					<text text="devServer 地址：" textColor="#222222" textSize="14sp"/>
					<input id="urlInput" singleLine="true" hint="http://192.168.1.x:2516"/>
				</vertical>`
			);
			customView.errText.setText(safeErr);
			customView.urlInput.setText(currentUrl || 'http://');

			const dialog = dialogs.build({
				title: '无法连接开发服务器',
				customView: customView,
				positive: '重试',
				negative: '取消',
				cancelable: false,
				canceledOnTouchOutside: false,
				autoDismiss: false,
			});
			dialog.on('positive', () => {
				const nextUrl = normalizeServerUrl(String(customView.urlInput.getText()));
				if (!nextUrl) {
					toast('请输入有效的 devServer 地址');
					return;
				}
				result = nextUrl;
				dialog.dismiss();
				latch.countDown();
			});
			dialog.on('negative', () => {
				result = null;
				dialog.dismiss();
				latch.countDown();
			});
			dialog.show();
		} catch (e) {
			console.error('弹出 devServer 地址修改框失败', e);
			result = null;
			latch.countDown();
		}
	});

	latch.await();
	return result;
}

function downloadFileBytes(serverUrl: string, relPath: string, expectedSize: number): any {
	let response: any = null;
	try {
		response = http.get(serverUrl + encodeUrlPath(relPath));
		if (!response || response.statusCode !== 200) {
			const code = response ? response.statusCode : '无响应';
			throw new Error(`下载 ${relPath} 失败，状态码: ${code}`);
		}
		const bytes = response.body.bytes();
		if (!bytes || (expectedSize > 0 && bytes.length === 0)) {
			throw new Error(`下载 ${relPath} 得到空内容`);
		}
		return bytes;
	} finally {
		closeResponse(response);
	}
}

function writeFileSafely(targetPath: string, bytes: any): void {
	const tmpPath = targetPath + '.__reload_tmp';
	const bakPath = targetPath + '.__reload_bak';
	files.ensureDir(targetPath);
	if (files.exists(tmpPath)) files.remove(tmpPath);
	if (files.exists(bakPath)) files.remove(bakPath);

	files.writeBytes(tmpPath, bytes);
	if (!files.isFile(tmpPath)) {
		throw new Error('写入临时文件失败: ' + tmpPath);
	}

	let hadOriginal = false;
	try {
		if (files.isFile(targetPath)) {
			if (files.move(targetPath, bakPath) !== false && files.isFile(bakPath)) {
				hadOriginal = true;
			} else {
				files.remove(targetPath);
			}
		}
		if (files.move(tmpPath, targetPath) === false || !files.isFile(targetPath)) {
			files.writeBytes(targetPath, bytes);
		}
		if (!files.isFile(targetPath)) {
			throw new Error('替换目标文件失败: ' + targetPath);
		}
		if (files.exists(bakPath)) files.remove(bakPath);
		if (files.exists(tmpPath)) files.remove(tmpPath);
	} catch (e) {
		if (hadOriginal && files.isFile(bakPath) && !files.isFile(targetPath)) {
			files.move(bakPath, targetPath);
		}
		if (files.exists(tmpPath)) files.remove(tmpPath);
		throw e;
	}
}

function syncIncrementalFiles(serverUrl: string, localMeta: DevMeta, manifest: DevManifestResponse): {
	updatedCount: number;
	removedCount: number;
} {
	const localFiles = localMeta.files || {};
	const remoteFiles = manifest.files || {};
	const toDownload: string[] = [];
	const toRemove: string[] = [];

	Object.keys(remoteFiles).forEach(relPath => {
		if (!isManagedRelPath(relPath)) return;
		const remoteEntry = remoteFiles[relPath];
		const localEntry = localFiles[relPath];
		const localPath = toLocalFilePath(relPath);
		if (!localEntry || localEntry.hash !== remoteEntry.hash || !files.isFile(localPath)) {
			toDownload.push(relPath);
		}
	});

	Object.keys(localFiles).forEach(relPath => {
		if (!isManagedRelPath(relPath)) return;
		if (!Object.prototype.hasOwnProperty.call(remoteFiles, relPath)) {
			toRemove.push(relPath);
		}
	});

	if (toDownload.length > 0) {
		myToast(`正在同步 ${toDownload.length} 个变更文件...`);
	}

	for (let i = 0; i < toDownload.length; i++) {
		const relPath = toDownload[i];
		const expectedSize = remoteFiles[relPath]?.size || 0;
		const bytes = downloadFileBytes(serverUrl, relPath, expectedSize);
		writeFileSafely(toLocalFilePath(relPath), bytes);
	}

	let actualRemoved = 0;
	for (let i = 0; i < toRemove.length; i++) {
		const localPath = toLocalFilePath(toRemove[i]);
		if (files.isFile(localPath)) {
			files.remove(localPath);
			actualRemoved++;
		}
	}

	const nextMeta: DevMeta = {
		serverUrl: serverUrl,
		buildId: manifest.buildId,
		updatedAt: manifest.updatedAt,
		files: remoteFiles,
	};
	files.write(getMetaFilePath(), JSON.stringify(nextMeta));
	storeCommon.put(DEBUG_SERVER_URL_STORE_KEY, serverUrl);

	return {
		updatedCount: toDownload.length,
		removedCount: actualRemoved,
	};
}

function fetchReadyManifest(initialUrl: string): { serverUrl: string; manifest: DevManifestResponse } | null {
	let serverUrl = initialUrl;
	if (!serverUrl) {
		const entered = promptServerUrlRetry('http://', '未检测到 devServer 地址，请输入地址（如 http://192.168.1.2:2516）');
		if (!entered) {
			myToast('已取消重载');
			return null;
		}
		serverUrl = entered;
	}

	let waitStart = 0;
	let notifiedCompiling = false;

	for (let done = false; !done;) {
		let manifest: DevManifestResponse;
		try {
			manifest = fetchManifest(serverUrl);
		} catch (e) {
			const msg = e && e.message ? e.message : String(e);
			console.warn('连接 devServer 失败:', serverUrl, msg);
			const nextUrl = promptServerUrlRetry(serverUrl, `连接 ${serverUrl} 失败：${msg}`);
			if (!nextUrl) {
				myToast('已取消重载');
				return null;
			}
			serverUrl = nextUrl;
			waitStart = 0;
			notifiedCompiling = false;
			continue;
		}

		if (manifest.status === 'compiling') {
			if (!waitStart) {
				waitStart = Date.now();
			}
			if (!notifiedCompiling) {
				myToast('代码正在编译中，等待完成...');
				notifiedCompiling = true;
			}
			if (Date.now() - waitStart > COMPILE_WAIT_TIMEOUT_MS) {
				myToast('等待编译超时，已取消重载');
				return null;
			}
			sleep(COMPILE_POLL_INTERVAL_MS);
			continue;
		}

		if (manifest.status === 'error') {
			console.error('webpack 编译报错，已取消重载:\n' + (manifest.errorSummary || '未知编译错误'));
			myToast('编译存在报错，已取消重载', 2000);
			return null;
		}

		return { serverUrl, manifest };
	}
}

export function triggerDebugReload(options?: DebugReloadOptions): void {
	if (!isDebugPlayerRunning()) return;
	if (reloading) {
		myToast('正在重载中，请稍候');
		return;
	}

	reloading = true;
	const wasForeground = isDebugAppForeground();

	threads.start(function () {
		let launchedNewInstance = false;
		try {
			if (script.runThread) {
				script.stop();
			}
			myToast('正在检查更新...');

			const localMeta = readLocalMeta();
			const ready = fetchReadyManifest(resolveInitialServerUrl(localMeta));
			if (!ready) return;

			const syncResult = syncIncrementalFiles(ready.serverUrl, localMeta, ready.manifest);

			const reloadState: ReloadState = {
				returnToBackground: !wasForeground,
				updatedCount: syncResult.updatedCount,
				removedCount: syncResult.removedCount,
				timestamp: Date.now(),
			};
			files.write(getReloadStateFilePath(), JSON.stringify(reloadState));

			if (script.runThread) {
				script.stop();
			}
			drawFloaty.destroy();
			if (options && typeof options.onBeforeRestart === 'function') {
				options.onBeforeRestart();
			}
			try {
				// @ts-expect-error d.ts 缺少 stopScreenCapture 声明
				images.stopScreenCapture();
			} catch (_e) {
				// 忽略释放截图权限异常
			}

			const cwd = files.cwd();
			engines.execScriptFile(cwd + '/dist/auto.js', {
				path: cwd,
			});
			launchedNewInstance = true;
		} catch (e) {
			if (String(e).indexOf('ScriptInterruptedException') !== -1) {
				return;
			}
			console.error('调试重载失败', e);
			const msg = e && e.message ? e.message : String(e);
			myToast('重载失败: ' + msg, 2000);
		} finally {
			reloading = false;
		}

		if (launchedNewInstance) {
			try {
				sleep(400);
				ui.run(() => {
					try {
						ui.finish();
					} catch (_e) {
						// 忽略界面关闭异常
					}
				});
				sleep(300);
				exit();
			} catch (_e) {
				// 旧实例退出阶段被 ScriptInterruptedException 中断属正常现象
			}
		}
	});
}

export function handleDebugPostReloadReady(): void {
	if (!isDebugPlayerRunning()) return;
	const statePath = getReloadStateFilePath();
	if (!files.isFile(statePath)) return;

	let state: ReloadState | null = null;
	try {
		state = JSON.parse(files.read(statePath));
	} catch (e) {
		console.warn('读取重载状态文件失败', e);
	} finally {
		if (files.exists(statePath)) {
			files.remove(statePath);
		}
	}

	if (!state || typeof state.timestamp !== 'number') return;
	if (Date.now() - state.timestamp > RELOAD_STATE_TTL_MS) return;

	if (state.updatedCount === 0 && state.removedCount === 0) {
		myToast('无文件变更，已重启');
	} else {
		const removeTip = state.removedCount > 0 ? `，清理 ${state.removedCount} 个文件` : '';
		myToast(`重载完成，更新 ${state.updatedCount} 个文件${removeTip}`);
	}

	if (state.returnToBackground) {
		setTimeout(() => {
			ui.run(() => {
				try {
					activity.moveTaskToBack(true);
				} catch (e) {
					console.warn('退回后台失败', e);
				}
			});
		}, 150);
	}
}

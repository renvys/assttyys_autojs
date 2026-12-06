import { createDebugReloadBootstrap, downloadDebugProject } from '@/common/debugRuntime';
import { isDebugPlayerRunning } from '@/common/toolAuto';
import { webview } from '@/system';

const DEBUG_RELOAD_STORAGE = 'assttyys_debug_reload';

export default function debugReload() {
	webview.on('getDebugReloadConfig').subscribe(([_param, done]) => {
		const reloadStore = storages.create(DEBUG_RELOAD_STORAGE);
		done({
			enabled: isDebugPlayerRunning(),
			serverUrl: reloadStore.get('serverUrl', ''),
			reloadPending: reloadStore.get('reloadPending', false),
		});
	});

	webview.on('reloadDebugBuild').subscribe(([serverUrl, done]) => {
		if (!isDebugPlayerRunning()) {
			done({ error: 'only-debugplayer' });
			return;
		}

		threads.start(() => {
			let stage;
			try {
				const currentEngine: any = engines.myEngine();
				const oldEngineId = typeof currentEngine.getId === 'function' ? currentEngine.getId() : currentEngine.id;
				if (oldEngineId === undefined || oldEngineId === null) throw new Error('无法确认当前脚本引擎，已取消重载');
				const runtimePath = files.cwd();
				const normalizedServerUrl = String(serverUrl || '').trim().replace(/\/+$/, '');
				const reloadStore = storages.create(DEBUG_RELOAD_STORAGE);
				if (reloadStore.get('reloadPending', false)) throw new Error('已有调试重载正在执行，请稍后再试');
				reloadStore.put('reloadPending', true);
				stage = downloadDebugProject(normalizedServerUrl, runtimePath);
				reloadStore.put('serverUrl', normalizedServerUrl);
				reloadStore.put('handoff', stage);
				const bootstrap = createDebugReloadBootstrap(oldEngineId, stage.stagingPath, runtimePath, DEBUG_RELOAD_STORAGE, stage.buildHash);
				const controllerPath = `${runtimePath}.reload_controller`;
				if (!files.exists(controllerPath)) files.ensureDir(`${controllerPath}/`);
				const bootstrapRun = engines.execScript('DebugPlayer 调试重载', bootstrap, { path: controllerPath });
				if (!bootstrapRun || !bootstrapRun.getEngine()) throw new Error('启动重载控制脚本失败');
				reloadStore.put('request', { runtimePath, stagingPath: stage.stagingPath });
				done({ success: true, started: true, buildHash: stage.buildHash });
			} catch (error) {
				const reloadStore = storages.create(DEBUG_RELOAD_STORAGE);

				const handoff = reloadStore.get('handoff');
				if (handoff && (!stage || handoff.stagingPath === stage.stagingPath)) {
					if (files.exists(handoff.stagingPath)) files.removeDir(handoff.stagingPath);
					reloadStore.remove('handoff');
				}
				reloadStore.remove('request');
				reloadStore.remove('reloadPending');
				console.error('[DebugPlayer] 调试重载失败', error);
				done({ error: String(error) });

			}
		});
	});
}

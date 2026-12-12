import { BaseOcr } from './BaseOcr';
import { IOcrDetector, OcrResult } from './IOcr';

class YunxiOcrDetector implements IOcrDetector {
	instance = null;
	initResult: boolean = false;

	init(path1, path2, path3) {
		const result = this.instance.init(4, files.read(path1), files.path(path2), files.path(path3)); // 设置模型文件路径
		if (result) {
			return true;
		} else {
			console.error(this.instance.getLastError());
			return false; // this.instance.getLastError(); //如果有错误可以用getLastError获取
		}
	}

	constructor(path1, path2, path3) {
		this.instance = new com.plugin.PaddleOCR.YunxiPlugin(context);
		const isLoad = this.instance.OnLoad();
		this.initResult = this.init(path1, path2, path3);
		console.log(`YunxiOcr Prepared: ${isLoad}`);
		events.on('exit', () => {
			this.instance.destroy(); // 必须释放,否则下次无法init
		});
	}

	loadImage(bitmap): Array<OcrResult> {
		if (this.initResult !== true || !bitmap) {
			return [];
		}
		try {
			const result = this.instance.ocr(bitmap, 0.1);
			const parsed = JSON.parse(result);
			return Array.isArray(parsed) ? parsed : [];
		} catch (e) {
			console.error('[YunxiOcr] 解析 OCR 结果异常:', e);
			return [];
		}
	}

	destroy() {
		this.instance.destroy();
	}
}

export class YunxiOcr extends BaseOcr {
	detector: YunxiOcrDetector;
	is64: boolean = /64$/.test(context.getApplicationInfo().nativeLibraryDir);
	typeName: string = 'YunxiOcr';

	/**
     * 获取ocr是否安装
     */
	isInstalled(): boolean {
		const path = context.getExternalFilesDir(null).getAbsolutePath() + '/assttyus_ng';
		const toCheckPaths = [
			path + '/ocr/libs/YunxiOcr.dex',
			path + '/ocr/libs/libc++_shared.so',
			path + '/ocr/libs/libedge-infer.so',
			path + '/ocr/data/config.json',
			path + '/ocr/data/eng.traineddata',
			path + '/ocr/data/chi_sim.traineddata',
		];
		let flag = true
		for (const path of toCheckPaths) {
			if (!files.exists(path)) {
				console.error(`该文件不存在${path}`);
				flag = false;
			}
		}
		return flag;
	}

	/**
     * 安装
     */
	install(option) {
		toastLog('暂不提供该OCR插件');
		option.failCallback();
		// const self = this;
		// dialogs.confirm('提示', '大约消耗12Mb，是否下载OCR扩展？', function (cr) {
		// 	if (cr) {
		// 		try {
		// 			threads.start(function () {
		// 				try {
		// 					toastLog('下载中，请稍后...');
		// 					const path = context.getExternalFilesDir(null).getAbsolutePath() + '/assttyus_ng/ocr';
		// 					let url = 'https://assttyys.zzliux.cn/static/ocr_deps_64.zip';
		// 					if (!self.is64) {
		// 						url = 'https://assttyys.zzliux.cn/static/ocr_deps_32.zip';
		// 					}
		// 					const r = http.get(url);
		// 					console.log(`解压路径：${path}`);
		// 					files.ensureDir(path + '/ocr_deps.zip');
		// 					// @ts-expect-error d.ts文件问题
		// 					files.writeBytes(path + '/ocr_deps.zip', r.body.bytes());
		// 					$zip.unzip(path + '/ocr_deps.zip', path);
		// 					toastLog('下载完成');
		// 					files.remove(path + '/ocr_deps.zip');
		// 					if (self.isInstalled()) {
		// 						option.successCallback();
		// 					} else {
		// 						option.failCallback();
		// 					}
		// 				} catch (e) {
		// 					toast(e);
		// 					console.error($debug.getStackTrace(e));
		// 					option.failCallback();
		// 				}
		// 			});
		// 		} catch (e) {
		// 			toast(e);
		// 			console.error($debug.getStackTrace(e));
		// 			option.failCallback();
		// 		}
		// 	} else {
		// 		option.failCallback();
		// 	}
		// });
	}

	prepare() {
		try {
			const path = context.getExternalFilesDir(null).getAbsolutePath() + '/assttyus_ng/ocr';
			console.log(`YunxiOcr Path: ${path}`);
			runtime.loadDex(path + '/libs/YunxiOcr.dex');
			if (!files.exists(runtime.files.join(runtime.libraryDir, 'libc++_shared.so'))) {
				files.copy(path + '/libs/libc++_shared.so', runtime.files.join(runtime.libraryDir, 'libc++_shared.so'));
			}
			if (!files.exists(runtime.files.join(runtime.libraryDir, 'libedge-infer.so'))) {
				files.copy(path + '/libs/libedge-infer.so', runtime.files.join(runtime.libraryDir, 'libedge-infer.so'));
			}
			this.detector = new YunxiOcrDetector(path + '/data/config.json', path + '/data/eng.traineddata', path + '/data/chi_sim.traineddata');
			return this.detector;
		} catch (e) {
			console.error($debug.getStackTrace(e));
			return null;
		}
	}
}

export const yunxiOcr = new YunxiOcr();

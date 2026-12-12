import { isD6DebugMode } from '@/common/d6Debug';
import { BaseOcr } from './BaseOcr';
import { IOcrDetector, OcrResult } from './IOcr';

export class MlkitOcrDetector implements IOcrDetector {
	instance: any;
	constructor() {
		const MLKitOCR = $plugins.load('org.autojs.autojspro.plugin.mlkit.ocr');
		this.instance = new MLKitOCR();
	}
	loadImage(bitmap: any): Array<OcrResult> {
		if (!bitmap) return [];
		const ajImg = com.stardust.autojs.core.image.ImageWrapper.ofBitmap(bitmap);
		const debugMode = isD6DebugMode();
		let resultOrigin: any[] = [];
		try {
			if (debugMode) console.time('ocr.detect');
			resultOrigin = this.instance.detect(ajImg) || [];
			if (debugMode) console.timeEnd('ocr.detect');
		} finally {
			if (ajImg && typeof ajImg.recycle === 'function') {
				try {
					ajImg.recycle();
				} catch (_e) {
					/* ignore */
				}
			}
		}
		const result = resultOrigin.map(item => {
			return new OcrResult(item.confidence, item.text, item.rotation, [{
				// 左上
				x: item.bounds.left,
				y: item.bounds.top
			}, {
				// 右上
				x: item.bounds.right,
				y: item.bounds.top
			}, {
				// 右下
				x: item.bounds.right,
				y: item.bounds.bottom
			}, {
				// 左下
				x: item.bounds.left,
				y: item.bounds.bottom
			}]);
		});
		if (debugMode) {
			console.log('[MlkitOcr]', JSON.stringify(result.map(i => i.label)));
		}
		return result;
	}
}

class MlkitOcr extends BaseOcr {

	detector: MlkitOcrDetector;
	typeName: string = 'MlkitOcr';

	constructor() {
		super();
		this.detector = null;
	}

	/**
	 * 获取ocr是否安装
	 */
	isInstalled(): boolean {
		try {
			$plugins.load('org.autojs.autojspro.plugin.mlkit.ocr');
		} catch (e) {
			console.error(e);
			return false;
		}
		return true;
	}

	/**
	 * 安装
	 */
	install(option: { failCallback: Function, successCallback: Function }): void {
		if (app.autojs.versionCode < 9121400) {
			toastLog('软件版本过低，当前版本不支持ocr请安装新版');
			option.failCallback();
			return;
		}
		if (this.isInstalled()) {
			option.successCallback();
			return;
		}
		dialogs.confirm('提示', '请根据CPU架构自行下载并安装OCR插件', function (cr: boolean) {
			if (cr) {
				$app.openUrl('https://github.com/zzliux/assttyys_autojs/releases');
			}
			option.failCallback();
		});
	}

	prepare(): MlkitOcrDetector {
		try {
			this.detector = new MlkitOcrDetector();
			return this.detector;
		} catch (e) {
			console.error($debug.getStackTrace(e));
			return null;
		}
	}
}

export const mlkitOcr = new MlkitOcr();

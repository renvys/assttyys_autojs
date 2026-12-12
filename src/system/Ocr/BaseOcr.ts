import { nlpSimilarity } from '@/common/toolAuto';
import drawFloaty from '@/system/drawFloaty';
import { IOcr, IOcrDetector, OcrResult } from './IOcr';

export function safeRecycleBitmap(bmp: any): void {
	if (!bmp || typeof bmp.recycle !== 'function') return;
	try {
		if (typeof bmp.isRecycled !== 'function' || !bmp.isRecycled()) {
			bmp.recycle();
		}
	} catch (_e) {
		/* ignore */
	}
}

export function parseTextMatchMode(textMatchMode: string): { mode: string, sim: number } {
	const [mode, simStr] = (textMatchMode || '').split('|');
	let sim = 0.7;
	if (simStr !== undefined && simStr !== '') {
		const parsed = Number(simStr);
		if (!isNaN(parsed) && isFinite(parsed)) {
			sim = parsed;
		}
	}
	return { mode, sim };
}

export abstract class BaseOcr implements IOcr {
	abstract typeName: string;
	detector: IOcrDetector = null;

	abstract isInstalled(): boolean;
	abstract install(option: { failCallback: Function, successCallback: Function }): void;
	abstract prepare(): IOcrDetector;

	findText(getBmpFunc: Function, text: string, timeout: number, region: Array<number>, textMatchMode: string): Array<OcrResult> {
		return this.findTextByOcr(this.detector, getBmpFunc, text, timeout, region, textMatchMode);
	}

	findTextByOcr(detector: IOcrDetector, getBmpFunc: Function, text: string, timeout: number, region: Array<number>, textMatchMode: string): Array<OcrResult> {
		if (!detector) {
			console.error(`[${this.typeName}] OCR detector 未就绪，跳过识别`);
			return [];
		}
		const startTime = new Date().getTime();
		// eslint-disable-next-line no-constant-condition
		while (true) {
			let bmp: any = null;
			let croppedBmp: any = null;
			let offsetX = 0;
			let offsetY = 0;
			let rs: Array<OcrResult> = [];
			try {
				bmp = getBmpFunc();
				if (bmp) {
					let targetBmp = bmp;
					let canDetect = true;
					if (region && region.length >= 4) {
						const bmpW = bmp.getWidth();
						const bmpH = bmp.getHeight();
						if (bmpW > 0 && bmpH > 0) {
							const x0 = Math.max(0, Math.min(bmpW - 1, Math.floor(Math.min(region[0], region[2]))));
							const y0 = Math.max(0, Math.min(bmpH - 1, Math.floor(Math.min(region[1], region[3]))));
							const x1 = Math.max(x0 + 1, Math.min(bmpW, Math.ceil(Math.max(region[0], region[2]))));
							const y1 = Math.max(y0 + 1, Math.min(bmpH, Math.ceil(Math.max(region[1], region[3]))));
							offsetX = x0;
							offsetY = y0;
							croppedBmp = android.graphics.Bitmap.createBitmap(bmp, x0, y0, x1 - x0, y1 - y0);
							safeRecycleBitmap(bmp);
							bmp = null;
							targetBmp = croppedBmp;
						} else {
							canDetect = false;
						}
					}
					if (canDetect) {
						const raw = detector.loadImage(targetBmp);
						rs = Array.isArray(raw) ? raw : [];
					}
				}
			} catch (e) {
				console.error(`[${this.typeName}] OCR 识别异常:`, e);
				rs = [];
			} finally {
				safeRecycleBitmap(croppedBmp);
				safeRecycleBitmap(bmp);
			}

			if (region && region.length >= 4 && rs.length > 0) {
				rs.forEach(item => {
					if (item && Array.isArray(item.points)) {
						item.points.forEach(point => {
							point.x += offsetX;
							point.y += offsetY;
						});
					}
				});
			}

			const { mode, sim } = parseTextMatchMode(textMatchMode);
			const res = this.findTextByOcrResult(text, rs, mode, sim);

			if (res.length > 0) {
				return res;
			} else if (new Date().getTime() - startTime > timeout) {
				return [];
			}
			// 循环延时作为sleep，防止一直在执行ocr导致cpu占用过高，与findTextWithCompareColor的做法保持一致
			sleep(200);
		}
	}

	findTextByOcrResult(text: string, ocrResult: Array<OcrResult>, textMatchMode: string, similarityRatio?: number): Array<OcrResult> {
		if (!Array.isArray(ocrResult) || ocrResult.length === 0) {
			return [];
		}
		const threshold = (typeof similarityRatio === 'number' && !isNaN(similarityRatio) && isFinite(similarityRatio))
			? similarityRatio
			: 0.7;
		let res: Array<OcrResult> = [];
		if (textMatchMode === '包含') {
			const reg = new RegExp(text);
			res = ocrResult.filter(item => reg.test(item.label));
			if (drawFloaty.instacne) {
				const toDraw = ocrResult.map(item => ({
					region: [item.points[0].x, item.points[0].y, item.points[2].x, item.points[2].y],
					color: reg.test(item.label) ? 'green' : 'red',
					text: item.label + ':' + item.confidence
				}));
				drawFloaty.draw(toDraw, 200);
			}
		} else /* if (textMatchMode === '模糊') */ {
			res = ocrResult.filter(item => {
				item.similar = nlpSimilarity(item.label, text);
				return (item.similar as number) >= threshold;
			});
			res.sort((a, b) => (b.similar || 0) - (a.similar || 0));
			if (drawFloaty.instacne) {
				const toDraw = ocrResult.map(item => ({
					region: [item.points[0].x, item.points[0].y, item.points[2].x, item.points[2].y],
					color: (item.similar as number) >= threshold ? 'green' : 'red',
					text: item.label + ':' + item.confidence
				}));
				drawFloaty.draw(toDraw, 200);
			}
		}
		return res;
	}
}

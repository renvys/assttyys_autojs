import { IScheme } from '@/interface/IScheme';
import { getPushClient } from '@/system/PushClient';
import { Message } from '@/system/PushClient/AbstractPushClient';
import { IhelperBridge } from '@/system/helperBridge';
import type { Script } from '@/system/script';
import script from '@/system/script';

import { getWidthPixels, getHeightPixels } from '@auto.pro/core';

let cachedFmmxQuestionList: Array<{ question: string, ans: string }> | null = null;
function loadFmmxQuestionList(): Array<{ question: string, ans: string }> {
	if (cachedFmmxQuestionList !== null) return cachedFmmxQuestionList;
	try {
		if (typeof files !== 'undefined' && files && typeof files.cwd === 'function') {
			const raw = files.read(files.cwd() + '/assets/data/fmmxQuestionList.json');
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) {
					cachedFmmxQuestionList = parsed;
					return cachedFmmxQuestionList;
				}
			}
		}
	} catch (e) {
		console.error('[toolAuto] 读取 fmmxQuestionList.json 失败:', e);
	}
	cachedFmmxQuestionList = [];
	return cachedFmmxQuestionList;
}

export function search(list: Record<string, any>[], prop: string, str: string) {
	let maxSimilarity = 0;
	let maxSimilarityIndex = -1;
	for (let i = 0; i < list.length; i++) {
		const sim = nlpSimilarity(list[i][prop], str) || 0;
		if (sim > maxSimilarity) {
			maxSimilarity = sim;
			maxSimilarityIndex = i;
		}
	}
	if (-1 === maxSimilarityIndex) {
		return null;
	}
	return {
		data: list[maxSimilarityIndex],
		similarity: maxSimilarity
	}
}

export function questionSearch(str: string) {
	return search(loadFmmxQuestionList(), 'question', str);
}
export function requestMyScreenCapture(callback: Function, helperBridge: IhelperBridge) {
	if (device.sdkInt >= 29 && auto.service) {
		// 安卓10以上，有无障碍服务，通过无障碍服务把申请权限点了
		threads.start(function () {
			let cnt = 0;
			while (cnt++ < 10) {
				const obj = text('立即开始').findOnce() || desc('立即开始').findOnce();
				if (obj) {
					obj.click();
					myToast('已自动允许截图权限');
					break;
				}
				sleep(500);
			}
		});
	}
	const width = getWidthPixels();
	const height = getHeightPixels();

	const rotation = activity.getWindowManager().getDefaultDisplay().getRotation();

	// 1 rotation=0传width<height
	// 2 rotation!=0传width>height
	console.log('rotation', rotation);
	console.log('width', width);
	console.log('height', height);

	// @ts-expect-error d.ts文件问题
	requestScreenCaptureAsync(rotation == 0 ? width < height : width > height).then(function (success: boolean) {
		if (success) {
			helperBridge.init();
			script.initMultiDetectColors(); // 多点比色初始化要在helperbridge后才能进行
		}
		callback(success);
	});
}

/**
 * TODO，增加参数：{
 *    gravity: 对齐方向
 *    x, y:  两个坐标轴方向的相对距离
 *    timout: 多久后消失
 * }
 * @param {string} str
 */
function _toast(str: string, duration: number) {
	const toast = android.widget.Toast.makeText(context.getApplicationContext(), str.toString(), android.widget.Toast.LENGTH_LONG);
	// let layout = toast.getView();
	// 设置景
	// layout.setBackgroundColor(android.graphics.Color.parseColor("#000000"))
	// layout.setBackgroundResource(context.getResources().getIdentifier("null", "id", context.getPackageName()));
	// let tv = layout.getChildAt(0);
	// 设置字体大小
	// tv.setTextSize(18);
	// let gradientDrawable = new android.graphics.drawable.GradientDrawable();
	// gradientDrawable.setColor(android.graphics.Color.parseColor("#ffffff"));//背景
	// gradientDrawable.setCornerRadius(10) //设置圆角
	// tv.setBackground(gradientDrawable);
	// 设置字体颜色
	// tv.setTextColor(android.graphics.Color.parseColor("#64feda"));//字体颜色
	// 显示的位置
	toast.setGravity(android.view.Gravity.CENTER | android.view.Gravity.BOTTOM, 0, 0);
	toast.show();
	setTimeout(function () {
		toast.cancel();
	}, duration)
}

/**
 * @description 消息提示
 * @param {string}str
 */
export function myToast(str: string, duration: number = 1000): void {
	ui.run(() => _toast(str, duration));
	console.log(str);
}

function parsePMFlags(options, def) {
	if (!options) {
		return def;
	}

	function parseFlags(type, options) {
		let flags = 0;
		const flagStrings = options[type];
		if (!flagStrings) {
			return flags;
		}
		if (!Array.isArray(flagStrings)) {
			throw new TypeError();
		}
		flagStrings.forEach(str => {
			// TODO 找到aj源码里面的PM是啥玩意儿
			// @ts-expect-error d.ts文件问题
			flags |= PM[(type + '_' + str).toUpperCase()];
		});
		return flags;
	}

	return def | parseFlags('get', options) | parseFlags('match', options);
}

export const getInstalledApps = function (options) {
	const flags = parsePMFlags(options, android.content.pm.PackageManager.GET_META_DATA);
	return toJsArray(context.packageManager.getInstalledApplications(flags)).map(appInfo => {
		return new com.stardust.autojs.core.pm.AppInfo(context, appInfo)
	});
}

export const getInstalledPackages = function (options?) {
	const flags = parsePMFlags(options, android.content.pm.PackageManager.GET_META_DATA);
	return toJsArray(context.packageManager.getInstalledPackages(flags)).map(pkgInfo => {
		pkgInfo.applicationInfo = new com.stardust.autojs.core.pm.AppInfo(context, pkgInfo.applicationInfo);
		return pkgInfo;
	});
}

export const getApkInfo = function (file, options) {
	const flags = parsePMFlags(options, android.content.pm.PackageManager.GET_META_DATA);
	return context.packageManager.getPackageArchiveInfo(files.path(file), flags);
}

export const toJsArray = function (iterable) {
	const iterator = iterable.iterator();
	const arr = [];
	while (iterator.hasNext()) {
		arr.push(iterator.next());
	}
	return arr;
};


/**
 *
 * @param {*} region 区域[x1, y1, x2, y2]
 * @param {*} pointBias 偏向坐标 [x, y]
 * @param {*} influence 影响力 [0, 1]之间
 * @returns
 */
export function getRegionBiasRnd(region, pointBias, influence) {
	const rnd1 = Math.random() * (region[2] - region[0]) + region[0];
	const rnd2 = Math.random() * (region[3] - region[1]) + region[1];
	const mix1 = Math.sqrt(Math.random() * influence);
	const mix2 = Math.sqrt(Math.abs(mix1 * mix1 - Math.pow(Math.random() * influence, 2)));
	if (region[2] - region[0] < region[3] - region[1]) {
		return [Math.floor(rnd1 * (1 - mix1) + pointBias[0] * mix1), Math.floor(rnd2 * (1 - mix2) + pointBias[1] * mix2)];
	} else {
		return [Math.floor(rnd1 * (1 - mix2) + pointBias[0] * mix2), Math.floor(rnd2 * (1 - mix1) + pointBias[1] * mix1)];
	}
}

/**
 * 生成服从正态分布随机数，均值需尽量传入region的1/4至3/4区间内的值，否则容易出现均值统计概率过高的问题
 * @param range 范围
 * @param mean 均值
 * @returns v
 */
export function getNormalRandom(range: [number, number], mean: number): number {
	let lo = Number(range[0]);
	let hi = Number(range[1]);
	if (!isFinite(lo) || !isFinite(hi)) return 0;
	if (lo > hi) {
		const tmp = lo;
		lo = hi;
		hi = tmp;
	}
	if (lo === hi) return Math.floor(lo);
	let safeMean = isFinite(mean) ? mean : (lo + hi) / 2;
	if (safeMean < lo) safeMean = lo;
	if (safeMean > hi) safeMean = hi;

	const edgeDist = Math.min(hi - safeMean, safeMean - lo);
	if (edgeDist <= 0) return Math.floor(safeMean);
	const stdDevMin = edgeDist / 4;

	let lastNum = safeMean;
	for (let attempt = 0; attempt < 32; attempt++) {
		let u = 0;
		let v = 0;
		while (u === 0) u = Math.random(); // 避免u为0
		while (v === 0) v = Math.random();
		const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
		const num = z * stdDevMin + safeMean; // 应用标准差和平均值
		lastNum = num;
		if (num >= lo && num <= hi) {
			return Math.floor(num);
		}
	}
	return Math.floor(Math.max(lo, Math.min(hi, lastNum)));
}


/**
 * new bing生成的服从二维正态分布的函数，手动调了下根据influence与region生成方差
 * @param region
 * @param pointBias
 * @param influence
 * @returns
 */
export function getRegionBiasRnd2(region, pointBias, influence) {
	const r0 = Number(region[0]);
	const r1 = Number(region[1]);
	const r2 = Number(region[2]);
	const r3 = Number(region[3]);
	const minX = Math.min(r0, r2);
	const maxX = Math.max(r0, r2);
	const minY = Math.min(r1, r3);
	const maxY = Math.max(r1, r3);
	if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minY) || !isFinite(maxY)) {
		return [0, 0];
	}
	if (minX === maxX && minY === maxY) {
		return [minX, minY];
	}

	let [meanX, meanY] = Array.isArray(pointBias) ? pointBias : [NaN, NaN];
	meanX = Number(meanX);
	meanY = Number(meanY);
	// 防御：均值不是有限数或越界时约束回区间内，避免 NaN 或出界死递归。
	meanX = isFinite(meanX) ? Math.max(minX, Math.min(maxX, meanX)) : (minX + maxX) / 2;
	meanY = isFinite(meanY) ? Math.max(minY, Math.min(maxY, meanY)) : (minY + maxY) / 2;

	let curInfluence = (typeof influence === 'number' && isFinite(influence) && influence > 0) ? influence : 1;
	let lastX = meanX;
	let lastY = meanY;
	for (let attempt = 0; attempt < 16; attempt++) {
		const sdX = 0.1 / (curInfluence * curInfluence) * (maxX - minX);
		const sdY = 0.1 / (curInfluence * curInfluence) * (maxY - minY);
		let u = 0;
		let v = 0;
		while (u === 0) u = Math.random();
		while (v === 0) v = Math.random();
		const zx = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
		const zy = Math.sqrt(-2.0 * Math.log(u)) * Math.sin(2.0 * Math.PI * v);
		const x = meanX + zx * sdX;
		const y = meanY + zy * sdY;
		lastX = x;
		lastY = y;
		if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
			return [x, y];
		}
		curInfluence *= 2;
	}
	return [
		Math.max(minX, Math.min(maxX, lastX)),
		Math.max(minY, Math.min(maxY, lastY))
	];
}

/**
 * 根据str进行hash，返回值在lowerBound与upperBound之间
 * @param lowerBound 下限
 * @param upperBound 上限
 * @param str 被hash的字符串
 * @returns
 */
export function hash(lowerBound: number, upperBound: number, str: string): number {
	let hash = 0;
	if (str.length === 0) {
		return lowerBound;
	}
	for (let i = 0; i < str.length; i++) {
		const charCode = str.charCodeAt(i);
		hash = ((hash << 5) - hash) + charCode;
		hash = hash & hash; // Convert to 32bit integer
	}
	const range = upperBound - lowerBound + 1;
	return (hash & 0x7fffffff) % range + lowerBound;
}

/**
 * 根据Androidid 和点击区域 hash 出一个偏向点，偏向点不能过于接近start和end
 * @param {*} str
 * @param {*} start
 * @param {*} end
 * @returns
 */
export function strHashToNum(str, start, end) {
	// 统一成 lo..hi，兼容反向区间；区间过窄时取中点。
	// 地图随机点会构造 2px 宽/高的点击区，原公式的模数是 0，会返回 NaN，
	// 最终在 automator.press(NaN, NaN) 抛 “Cannot convert NaN to java.lang.Integer”。
	const lo = Math.min(start, end);
	const hi = Math.max(start, end);
	const sStart = lo + (hi - lo) / 4;
	const span = (hi - lo) / 2 - 1;
	if (!(span > 0)) return (lo + hi) / 2;
	let sum = 0;
	const factor = 13;
	for (let i = 0; i < str.length; i++) {
		sum += str.charCodeAt(i) * factor;
	}
	return sum * Math.max((sum % factor), 1) % span + sStart;
}

/**
 * 使用osp推送qq
 * @param {*} userToken
 * @param {*} data
 */
export function ospPush(userToken: string, data: { type: string, data: string }[] | string) {
	return http.postJson('https://assttyys.zzliux.cn/api/osp/send', {
		// @ts-expect-error d.ts文件问题
		userToken,
		data
	});
}

/**
 * 发起oneBot推送
 * @param url
 * @param data
 */
export function oneBotPush(url: string, data: { type: string, data: Record<string, any> }[] | string) {
	return http.postJson(url, {
		// @ts-expect-error d.ts文件问题
		message: data
	});
}

/**
 * 发起gotify推送
 * @url https://gotify.net/docs/index
 * @param url
 * @param data
 */
export function gotifyPush(url: string, data: any) {
	return http.postJson(url, data);
}

export function pushplusPush(data: any) {
	return http.post('https://pushplus.plus/send', data)
}

export function bmpToBase64(bmp: any): string {
	const baos = new java.io.ByteArrayOutputStream();
	bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, baos);
	baos.flush();
	baos.close();
	bmp.recycle();
	const b64str = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
	return b64str;
}

export function scaleBmp(bmp: any, scale: number) {
	const width = bmp.getWidth();
	const height = bmp.getHeight();
	const matrix = new android.graphics.Matrix();
	matrix.postScale(scale, scale);
	const newBmp = android.graphics.Bitmap.createBitmap(bmp, 0, 0, width, height, matrix, false);
	bmp.recycle();
	return newBmp;
}

export function doPush(thisScript: Script, options: {
	text: string,
	before?: () => void,
	after?: () => void
}): void {
	const pushClient = getPushClient();
	if (!pushClient) {
		const uri = android.media.RingtoneManager.getDefaultUri(
			android.media.RingtoneManager.TYPE_NOTIFICATION
		);

		if (uri) {
			const ringtone = android.media.RingtoneManager.getRingtone(context, uri);
			ringtone.play();
		}
		console.log('未配置推送类型，不推送');
		return;
	}
	console.log(`尝试使用${pushClient.name}推送`);
	const bmpImage = thisScript.helperBridge.helper.GetBitmap();
	const data: Message[] = [{
		type: 'text',
		data: options && options.text || ''
	}, {
		type: 'image',
		data: bmpImage
	}]
	try {
		const res = pushClient.push(data, pushClient.getKVConfig());
		bmpImage.recycle();
		myToast(`使用${pushClient.name}推送结果：${res.body.string()}`);
		return res;
	} catch (e) {
		myToast(`使用${pushClient.name}推送报错了，请查看日志`);
		console.error($debug.getStackTrace(e));
		bmpImage.recycle();
		return null;
	}
}

export const mergeSchemeList = (savedSchemeList: IScheme[], innerSchemeList: IScheme[]) => {
	const toMerge = [];
	for (const innerScheme of innerSchemeList) {
		let flag = true;
		innerScheme.inner = true;
		for (const savedScheme of savedSchemeList) {
			if (savedScheme.schemeName === innerScheme.schemeName) {
				flag = false;
				break;
			}
		}
		if (flag) {
			toMerge.push(innerScheme);
		}
	}
	return [...savedSchemeList, ...toMerge];
}

let hanZiSimilarBridge = null;
export function nlpSimilarity(s1: string, s2: string) {
	// console.log(`s1=${s1}`);
	// console.log(`s2=${s2}`);
	if (!hanZiSimilarBridge) {
		// @ts-expect-error dex包
		hanZiSimilarBridge = new Packages.cn.zzliux.HanZiSimilarBridge();
		hanZiSimilarBridge.init(
			files.read(files.cwd() + '/assets/lib/nlp/bihuashu.txt'),
			files.read(files.cwd() + '/assets/lib/nlp/bushou.txt'),
			files.read(files.cwd() + '/assets/lib/nlp/jiegou.txt'),
			files.read(files.cwd() + '/assets/lib/nlp/sijiao.txt'),
			files.read(files.cwd() + '/assets/lib/nlp/userdefine.txt')
		);
	}
	const result = hanZiSimilarBridge.similarity(s1, s2);
	return result;
}

export function isDebugPlayerRunning() {
	return context.packageName.match(/debugplaye[rs]/) || context.packageName.match(/^org.autojs.autojs(pro)?$/);
}


// 保存原始console方法
const originalMethods: Record<string, Function> = {};
const proxyMethods = ['assert', 'log', 'print', 'debug', 'verbose', 'info', 'warn', 'error'];
proxyMethods.forEach((method) => {
	originalMethods[method] = console[method];
});

let remoteLogTimer: any = null;
let remoteLogQueue: Array<{ t: number, m: string, d: string }> = [];
let remoteLogFailCount = 0;
let remoteLogPausedUntil = 0;
let inRemoteLogHook = false;
let activeRemoteLogUrl = '';

function safeFormatLogArg(arg: any): string {
	if (typeof arg === 'object' && arg !== null) {
		try {
			return JSON.stringify(arg);
		} catch (_e) {
			return String(arg);
		}
	}
	return String(arg);
}

function restoreOriginalConsole(): void {
	if (remoteLogTimer) {
		clearTimeout(remoteLogTimer);
		remoteLogTimer = null;
	}
	remoteLogQueue = [];
	remoteLogFailCount = 0;
	remoteLogPausedUntil = 0;
	activeRemoteLogUrl = '';
	proxyMethods.forEach((method) => {
		if (originalMethods[method]) {
			console[method] = originalMethods[method];
		}
	});
}

function recordRemoteLogFailure(): void {
	remoteLogFailCount++;
	if (remoteLogFailCount >= 5) {
		remoteLogPausedUntil = Date.now() + 30000;
		remoteLogQueue = [];
		if (originalMethods.warn) {
			originalMethods.warn.call(console, '[remote_log] 连续失败 5 次，暂停远程上报 30 秒');
		}
	}
}

function flushRemoteLogs(): void {
	if (remoteLogTimer) {
		clearTimeout(remoteLogTimer);
		remoteLogTimer = null;
	}
	if (!activeRemoteLogUrl || remoteLogQueue.length === 0) return;
	if (Date.now() < remoteLogPausedUntil) {
		remoteLogQueue = [];
		return;
	}
	const batch = remoteLogQueue.splice(0, 50);
	const payload = batch.length === 1
		? { t: batch[0].t, m: batch[0].m, d: batch[0].d }
		: {
			t: batch[batch.length - 1].t,
			m: batch[0].m,
			d: batch.map(item => `[${item.m}] ${item.d}`).join('\n')
		};
	const targetUrl = `${activeRemoteLogUrl}/___dev_log`;
	inRemoteLogHook = true;
	try {
		// @ts-expect-error d.ts文件问题
		http.postJson(targetUrl, payload, (res, err) => {
			if (err || (res && res.statusCode >= 400)) {
				recordRemoteLogFailure();
			} else {
				remoteLogFailCount = 0;
			}
		});
	} catch (_e) {
		recordRemoteLogFailure();
	} finally {
		inRemoteLogHook = false;
	}
	if (remoteLogQueue.length > 0 && Date.now() >= remoteLogPausedUntil) {
		remoteLogTimer = setTimeout(flushRemoteLogs, 50);
	}
}

export function doInitHookConsoleLog(remoteUrl: string) {
	restoreOriginalConsole();
	const trimmed = remoteUrl ? String(remoteUrl).trim() : '';
	if (!trimmed) {
		return;
	}
	const baseUrl = trimmed.replace(/\/+$/, '');
	// 初始化时尝试调用远程日志，如果远程日志调用失败，则不做任何处理
	try {
		const initPayload = {
			t: new Date().getTime(),
			m: 'I',
			d: '远程日志初始化成功'
		};
		// @ts-expect-error d.ts文件问题
		http.postJson(`${baseUrl}/___dev_log`, initPayload, (res, err) => {
			if (err || (res && res.statusCode >= 400)) {
				recordRemoteLogFailure();
			}
		});
	} catch (e) {
		if (originalMethods.error) {
			originalMethods.error.call(console, '远程日志服务调用报错，请检查远程日志服务状态', e);
		}
		if (typeof toast === 'function') {
			toast('远程日志服务调用报错，请检查远程日志服务状态');
		}
		return;
	}

	activeRemoteLogUrl = baseUrl;

	const mMap = {
		'assert': 'A',
		'log': 'D',
		'print': 'D',
		'debug': 'D',
		'verbose': 'V',
		'info': 'I',
		'warn': 'W',
		'error': 'E',
	};

	proxyMethods.forEach((method) => {
		console[method] = (...args: any[]) => {
			if (originalMethods[method]) {
				originalMethods[method].apply(console, args);
			}
			if (inRemoteLogHook || !activeRemoteLogUrl) return;
			if (Date.now() < remoteLogPausedUntil) return;
			let shouldFlushNow = false;
			inRemoteLogHook = true;
			try {
				if (remoteLogQueue.length >= 200) {
					remoteLogQueue.shift();
				}
				remoteLogQueue.push({
					t: Date.now(),
					m: mMap[method] || 'D',
					d: args.map(safeFormatLogArg).join(' ')
				});
				if (remoteLogQueue.length >= 20) {
					shouldFlushNow = true;
				} else if (!remoteLogTimer) {
					remoteLogTimer = setTimeout(flushRemoteLogs, 500);
				}
			} finally {
				inRemoteLogHook = false;
			}
			if (shouldFlushNow) {
				flushRemoteLogs();
			}
		};
	});
}


export function escapeMarkdown(str: string) {
	return str.replace(/[\\`*_{}[\]()#+\-.]/g, '\\$&');
}


let webLoaded: boolean = false;
export const getWebLoaded = () => {
	return webLoaded
};
export const setWebLoaded = (flag: boolean) => {
	webLoaded = flag;
};


export const getDeviceId = () => {
	return device.getAndroidId();
}

/**
 * 格式化运行时长，美化可读性
 * 规则：
 * - 不足1分钟：显示"X秒"
 * - 超过1分钟且不足1小时：显示"X分Y秒"，整分钟时不显示秒
 * - 超过1小时：显示"X小时Y分Z秒"，整分钟/整小时时省略对应单位
 * @param seconds 秒数
 */
export const formatRunTime = (seconds: number) => {
	const totalSeconds = Math.floor(seconds);
	if (totalSeconds < 60) {
		return `${totalSeconds}秒`;
	}
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const secs = totalSeconds % 60;
	let result = '';
	if (hours > 0) {
		result += `${hours}小时`;
	}
	if (minutes > 0) {
		result += `${minutes}分`;
	}
	if (secs > 0) {
		result += `${secs}秒`;
	}
	return result;
};


/**
 * 格式化当前时间为本地时区时间字符串
 * 格式：YYYY-MM-DD HH:mm:ss
 * 使用 getFullYear/getMonth/getDate 等本地时区方法，避免 toLocaleString 显示 UTC 时间加时区偏移
 */
export const formatTime = (date: Date) => {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};
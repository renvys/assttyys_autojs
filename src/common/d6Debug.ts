/**
 * 六道通用调试与日志工具模块：
 * - 调试模式开关（isD6DebugMode）
 * - 性能日志双写缓冲（perfLogLine）
 * - 多轮策略分析日志（d6AnalysisSetRun / d6AnalysisPath / d6AnalysisLog）
 * - 调试截图与超大性能日志自动清理（d6PruneArtifacts）
 */

let d6DebugModeCached: boolean | null = null;

/**
 * 仅在本地调试环境（DebugPlayer / Auto.js Pro）开启落盘日志与调试截图；
 * 打包发布版返回 false，避免向用户设备写入调试文件。
 */
export function isD6DebugMode(): boolean {
	if (d6DebugModeCached !== null) return d6DebugModeCached;
	try {
		const pkg = typeof context !== 'undefined' && context && context.packageName
			? String(context.packageName)
			: '';
		d6DebugModeCached = /debugplaye[rs]/.test(pkg) || /^org\.autojs\.autojs(pro)?$/.test(pkg);
	} catch (e) {
		d6DebugModeCached = false;
	}
	return d6DebugModeCached;
}

let buffer: string[] = [];
let started = false;
let lastFlush = 0;

function logPath(): string {
	const dir = context.getExternalFilesDir(null);
	if (!dir) throw new Error('external files dir is null');
	return dir.getAbsolutePath() + '/d6jue_perf.log';
}

function flush(): void {
	if (buffer.length === 0) return;
	try {
		files.append(logPath(), buffer.join('\n') + '\n');
	} catch (e) {
		// 忽略日志写入异常，不能影响主流程
	}
	buffer = [];
	lastFlush = new Date().getTime();
}

export function perfLogLine(line: string): void {
	if (!isD6DebugMode()) return;
	const now = new Date().getTime();
	if (!started) {
		started = true;
		try {
			files.append(logPath(), `--- d6 perf session ${new Date().toISOString()} ---\n`);
		} catch (e) {
			// 忽略
		}
		lastFlush = now;
	}
	buffer.push(`[${new Date(now).toISOString()}] ${line}`);
	if (buffer.length >= 20 || now - lastFlush >= 3000) flush();
}

const D6_ANALYSIS_ROTATE_BYTES = 5 * 1024 * 1024;

let sessionStarted = false;
let currentRun = 0;
let sessionVersion = '';

export function d6AnalysisSetRun(run: number, ver?: string): void {
	currentRun = run || 0;
	if (ver) sessionVersion = ver;
}

function rotateIfNeeded(path: string): void {
	try {
		const f = new java.io.File(path);
		if (!f.exists() || f.length() < D6_ANALYSIS_ROTATE_BYTES) return;
		const backup = new java.io.File(path + '.1');
		if (backup.exists()) backup.delete();
		f.renameTo(backup);
	} catch (e) {
		// 轮转失败不影响继续追加
	}
}

export function d6AnalysisPath(): string {
	try {
		const dir = context.getExternalFilesDir(null);
		if (!dir) return '';
		return dir.getAbsolutePath() + '/d6jue_analysis.log';
	} catch (e) {
		return '';
	}
}

export function d6AnalysisLog(event: string, data?: { [key: string]: string | number | boolean }): void {
	if (!isD6DebugMode()) return;
	try {
		const path = d6AnalysisPath();
		if (!path) return;
		if (!sessionStarted) {
			sessionStarted = true;
			rotateIfNeeded(path);
			const verPart = sessionVersion ? ` ver=${sessionVersion}` : '';
			files.append(path, `=== d6 analysis session ${new Date().toISOString()}${verPart} ===\n`);
		}
		const parts: string[] = [];
		if (data) {
			for (const key in data) {
				if (Object.prototype.hasOwnProperty.call(data, key)) {
					const value = data[key];
					parts.push(`${key}=${value === undefined || value === null ? '' : value}`);
				}
			}
		}
		files.append(path, `[${new Date().toISOString()}] run=${currentRun} ${event}${parts.length ? ' ' + parts.join(' ') : ''}\n`);
	} catch (e) {
		// 分析日志写入失败不影响主流程
	}
}

const D6_KEEP_SHOTS = 60;
const D6_PERF_MAX_SIZE = 2 * 1024 * 1024;

let pruned = false;

// 截图名都以 _<毫秒时间戳>.png 结尾；解析失败按最旧处理
function shotTime(name: string): number {
	const m = /_(\d{10,})\.png$/.exec(name);
	return m ? parseInt(m[1], 10) : 0;
}

function fileSize(path: string): number {
	try {
		return new java.io.File(path).length();
	} catch (e) {
		return 0;
	}
}

export function d6PruneArtifacts(): void {
	if (!isD6DebugMode()) return;
	// 每个脚本进程只清理一次，多次开局不重复扫目录
	if (pruned) return;
	pruned = true;
	try {
		const dir = context.getExternalFilesDir(null);
		if (!dir) return;
		const base = dir.getAbsolutePath();
		let removedShots = 0;
		const shots: string[] = [];
		const names = files.listDir(base) as string[];
		for (let i = 0; i < names.length; i++) {
			if (/^(?:d6jue|d6ci|d6mark)_.*\.png$/.test(names[i])) shots.push(names[i]);
		}
		if (shots.length > D6_KEEP_SHOTS) {
			shots.sort((a, b) => shotTime(b) - shotTime(a));
			for (let i = D6_KEEP_SHOTS; i < shots.length; i++) {
				try {
					files.remove(base + '/' + shots[i]);
					removedShots++;
				} catch (e) {
					// 单个文件删除失败继续
				}
			}
		}
		const perf = base + '/d6jue_perf.log';
		if (fileSize(perf) > D6_PERF_MAX_SIZE) {
			try {
				files.remove(perf);
			} catch (e) {
				// 忽略
			}
		}
		if (removedShots > 0) {
			console.log(`[d6-artifacts] 清理旧截图 ${removedShots} 张`);
		}
	} catch (e) {
		// 清理失败不影响主流程
	}
}

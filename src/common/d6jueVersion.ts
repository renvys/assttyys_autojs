/**
 * 六道觉策略版本号。
 *
 * 只在一处维护，供分析日志/性能日志的 session 头、run.start 使用，
 * 这样拿到设备日志就能确认跑的是哪一版，而不必靠时间或事件特征反推。
 *
 * 规则：影响识别、步数、取点、流程策略的改动，提交前同步改这里。
 * 建议格式：<主题><序号>，例如 counter3+bannerRetry。
 */
export const D6_LOGIC_VERSION = 'stepTransition1+clickDist1+buffSimilar1+buffWait4+clickSmall1+mapCache2+stepGuard1+clearedChaos1+twoRight1+buffCont1+huanxiDeduct2+buffFast1+battleFail1+initBuffRight1+mapFast1+settleReal2+buffFast2+postReward1+fastFlow2+refreshGuard1+openIntro2+shopRetry1+bannerFast1+huanxiAll1+mapRefine1+skillUnlock1+chaosWallet1+scaleFix1+logRotate1+shopCamera2+buffWait5+unknownDelay1';

/**
 * 六道茨木（净佛刹）策略版本号。
 * 规则与 D6_LOGIC_VERSION 一致：影响识别、取点、冷却或流程策略的改动，提交前同步更新。
 */
export const D6CI_LOGIC_VERSION = 'ci_v19b_rewardSkip_refreshFrame';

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

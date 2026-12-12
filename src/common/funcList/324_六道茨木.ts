import { IFuncOrigin, IFuncOperatorOrigin, IFuncOperator } from '@/interface/IFunc';
import { Script } from '@/system/script';
import {
	analyzeD6Map,
	pickD6MapChoice,
	warmUpD6Map,
	readD6MapIcons,
	d6MapSlotFor,
	d6MapSlotIndex,
	d6MapColName,
	bitmapToImageData,
	D6MapState,
	D6MapSlot,
	D6MapImageData,
	D6MinimapOptions,
	D6RawIconTemplate,
} from '@/common/d6Tools';
import {
	d6AnalysisLog,
	d6AnalysisSetRun,
	d6PruneArtifacts,
	perfLogLine,
	isD6DebugMode,
} from '@/common/d6Debug';

// const normal = -1; // 定义常量
const left = 0;
const center = 1;
const right = 2;
const D6CI_LOGIC_VERSION = 'ci_v27_4stepTable';
const D6_BLESSING_COLOR_SIMILAR = 88;

/**
 * 六道茨木（净佛刹速刷）
 * ============================================================================
 * 流程：
 *   1. 入口（左上「净佛刹」）→ 右下「开启」
 *   2. 「请从下列列表中选择1名试炼式神」→ 默认已选中，直接点右下「确定」
 *   3. 「请从下列列表中拖动式神上阵」→ 右下「开启 x60」
 *   4. 法器三选一 → 固定选最左「金刚杵」
 *   5. 初始技能三选一 → 固定选最右「大妖威势」
 *   6. 主地图：3D 竖排节点名称识别 + 小地图两步选路/兜底，满足条件时点「唤息 300」召唤宁息
 *   7. 岛屿处理：
 *      - 鏖战：选怪 → 右下「挑战」
 *      - 混沌：宝匣直接「离开」，精英选怪 → 右下「挑战」
 *      - 宁息：商店直接「离开」，回血面板点空白关闭（余额不足弹窗秒点「进入」）
 *      - 神秘：点左上返回（不仿造/不转换）
 *      - 淬炼：右下「离开」（不赌；战斗确认弹窗兜底点「取消」）
 *   8. 战后 4 张卡 → 固定点第 4 张「万相之赐」的「选择」（不刷新、不选 buff）
 *   9. 首领「破魔伏诛」→ 右下「挑战」
 *  10. 结算双倍掉落（「使用万相赐福」）、获得奖励面板与通关统计 → 点空白关闭并衔接下一局
 * ============================================================================
 */

// ===================== 一、净佛刹小地图识别与选路（合并自 d6ciMap） =====================

export type D6CIMapSlot = D6MapSlot;

export interface D6CIMapNode {
	type: string;
	col: number;
	x: number;
	y: number;
	score: number;
	bright: boolean;
}

export interface D6CIMapState {
	nodes: D6CIMapNode[];
	reachable: D6CIMapNode[];
	nextRowY: number;
	pin: { x: number; y: number } | null;
	lookahead: string[][] | null;
	nextRowTypes: string[] | null;
}

export interface D6CIMapChoice {
	target: D6CIMapNode;
	index: number;
	count: number;
	slot: D6CIMapSlot;
}

/** 净佛刹小地图区域（1280x720 开发坐标，含边界；左侧 2 节点中心 x≈1087，必须把 x=1072 包进来） */
export const D6CI_MINIMAP_DEV_REGION = { x0: 1072, y0: 14, x1: 1268, y1: 226 } as const;

const D6CI_BRIGHT_MEAN_DEFAULT = 135;
const D6CI_BRIGHT_MEAN_MIN = 125;
const D6CI_BRIGHT_MEAN_MAX = 148;
const D6CI_GOLD_MIN_LUM = 100;
const D6CI_MAX_CANDIDATE_X = 1253;
const D6CI_MIN_REFINE_SCORE = 0.45;

export const D6CI_EXTRA_TEMPLATES: readonly D6RawIconTemplate[] = [
	{ key: 'quenlian_bright', type: '淬炼', size: 24, data: '44444346474182bcd5d84c428cd2d1d19d4637c7c7b67542434343423e79d4dac7643f4058b7d1b045403f7fc3cfce844443433d75d1dca4413b4142408fd0963e42403a478cd2c942433c69c5c79cb9623c3c3c48abcfb14741413e4b91aaba41444cb9d18a48a1b07748395ab9cec46f403c4da3a85084403d82d1b3554049b7cb8d4a55b1cec97a3c45b9c366374c795979d1793b41415eb5c88a4f72cc903f59cbc06e394139bc824e814d4141414063b6b67454bf7b63b0b086423d4140a4ba744a4141414040393dbc8d4eb8807dbf71403d3b413f6abebb6a4d50545c89633b458277b88aa15a42669e6e4e4c5ebebbbb899cb1bbbbba88979fafbbb69caa8bb3c0bcb89ea0b6b6b66296b8babab59a978ea4b3ac8fa783b1b1b5b39bb3b4b4a33b3c42468e74463f5878ae7e8e4337579855474458aeb4583d434546463e55b08e58a9837dab79494244434146a195393f474d4d496f9ea75d41a772519da97c4b4545434a8a51906b4d5654609ea28d3772aa823656a5a174514b4b41478da492625e54a4a08d445ea3a8a56743549fa3694f5647426ca4a47b487f987d4440589ba6a365404458889e5b6649505b76a491788e5b4343424287a396504143424e5b91915b707e61779b99513a4145443f6a9481424141403d4aa4a4798e886d527d969663413f42414b906843413e45699fa3899b93745946456898988f6860514382404c60628e999b744e9f7c5c4847423a587a9b9d9b8e7e8d7a81959999815c414483604a4a474646433f75989898989898989c865139424444' },
	{ key: 'ningxi_ci_bright', type: '宁息', size: 24, data: '49494a57ddf9f9f2eee3d8d2d1d1d0d8e5eaf8f0efca5c484b4b4b456ea47a9dc4f3f4f0d4d9eee6e2c88971aa614448707d5044b88a51a04c435881bbb3774c466c7d479594405388f3b387785373bd584c4c8fe3d77a4a496cb05547738ebc506f7ad4d1dcdcceaa8179bcdbd9a86482a9cccec1c6cd7b4d56a4b1417be0cdd5dedecfc8c8d4d5d2cfd2e2655abe904b64cddc7981df8a4d4b4e4d4c4d4c4d4a4a9ee289abe1c24a4d738455bdd1774b4a4a4a4a4a4f4c48448bd5b86980714a4c7f4e66d9bf644a4a4a4a4d55895e484873c9c25149654c60494ba2d5ad544a4b4a4b5d7aa858484856c3cd84484553c54949b6bc954b4a4a4768a5b59f4e484848b7cc97494651784a59c0c67c484a4860adc8ca8f5481484988cfab5c47514b4c89bbcb6a4a4a4885cc848b74c157494a62cdb66b484c4a509eb8b5594b4a5aa6616ec3afc54c494a48c6b77f474b4b62adb5974b4c49997654a7c0ada1675e4b46b1adb14a555670afb66d4d4d4cb2548cb86384ab9f4e4d4e8db2b85b51b3bcafb75d4e4b4c60507d59659a54434a4c4f6fbaa6c75156afb0b14d4b4c4e4d505d69514a484646474b59a9adb0595c75aab152507e8c8a8c9195908b87868b673f5aafa46a64635661acad8e999fa3a8a5a4a4a4a0a0a49883b39c6160685b514a599eb5a29f9b97999b9b9b9d9e9da2ae94514f595e534b4a4a526c8a9aa3a7a3a1a1a2a6a290895e4c494850544b4b4a4b4d4f546771798a928d857c6e534d4b494a494b4c4c4b4a4a4c505254535e90c09160514f4f4d4c4848484b' },
];

const D6CI_ANALYZE_OPTIONS: D6MinimapOptions = {
	region: D6CI_MINIMAP_DEV_REGION,
	brightMeanDefault: D6CI_BRIGHT_MEAN_DEFAULT,
	brightMeanMin: D6CI_BRIGHT_MEAN_MIN,
	brightMeanMax: D6CI_BRIGHT_MEAN_MAX,
	extraTemplates: D6CI_EXTRA_TEMPLATES,
	minRefineScore: D6CI_MIN_REFINE_SCORE,
	goldMinLum: D6CI_GOLD_MIN_LUM,
	maxCandidateX: D6CI_MAX_CANDIDATE_X,
};

export const D6CI_ISLAND_COST_MS: { [type: string]: number } = {
	神秘: 1930,
	宁息: 3000,
	淬炼: 4200,
	混沌: 8400,
	鏖战: 11530,
};

const D6CI_LOOKAHEAD_X = [1091, 1168, 1244];
const D6CI_ROUTE_MIN_SAVING_MS = 1000;
const D6CI_HUANXI_REFRESH_MS = 3800;
const D6CI_HUANXI_NINGXI_MS = 4000;

function d6ciMapLum(image: D6MapImageData, x: number, y: number): number {
	const region = D6CI_MINIMAP_DEV_REGION;
	const sx = Math.floor((x - region.x0 + 0.5) * image.width / (region.x1 - region.x0 + 1));
	const sy = Math.floor((y - region.y0 + 0.5) * image.height / (region.y1 - region.y0 + 1));
	const i = (sy * image.width + sx) * 4;
	return 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2];
}

function d6ciLineCoverage(image: D6MapImageData, fromX: number, toX: number): number {
	const dx = toX - fromX;
	const dy = 61 - 136;
	const length = Math.sqrt(dx * dx + dy * dy);
	const nx = -dy / length;
	const ny = dx / length;
	let hits = 0;
	for (let i = 0; i < 35; i++) {
		const t = 0.27 + 0.47 * i / 34;
		const x = fromX + dx * t;
		const y = 136 + dy * t;
		const sample = (offset: number) => d6ciMapLum(image, Math.round(x + nx * offset), Math.round(y + ny * offset));
		let ridge = 0;
		for (let offset = -2; offset <= 2; offset++) ridge = Math.max(ridge, sample(offset));
		if (ridge - Math.max(sample(-5), sample(5)) >= 11) hits++;
	}
	return hits / 35;
}

function analyzeD6CILookahead(image: D6MapImageData, nodes: D6CIMapNode[], needAllNextRow = true): {
	routes: string[][] | null;
	nextRowTypes: string[] | null;
} | null {
	if (nodes.length === 0 || nodes.length > 3) return null;
	const columnOf = (x: number) => D6CI_LOOKAHEAD_X.findIndex(col => Math.abs(col - x) <= 8);
	const columns = nodes.map(n => columnOf(n.x));
	if (columns.some((col, i) => col < 0 || (i > 0 && col <= columns[i - 1]))
		|| nodes.some(n => Math.abs(n.y - 138) > 7 || !D6CI_ISLAND_COST_MS[n.type] || n.score < 0.72)) return null;

	const links: number[][] = [];
	const linkedColMask = [false, false, false];
	for (const col of columns) {
		const next: number[] = [];
		for (let j = 0; j < D6CI_LOOKAHEAD_X.length; j++) {
			const coverage = d6ciLineCoverage(image, D6CI_LOOKAHEAD_X[col], D6CI_LOOKAHEAD_X[j]);
			if (coverage >= 0.8) {
				next.push(j);
				linkedColMask[j] = true;
			} else if (coverage >= 0.35) {
				return null;
			}
		}
		if (next.length === 0) return null;
		links.push(next);
	}
	const colsToRead: number[] = [];
	for (let j = 0; j < D6CI_LOOKAHEAD_X.length; j++) {
		if (needAllNextRow || linkedColMask[j]) colsToRead.push(j);
	}
	const icons = readD6MapIcons(
		image,
		D6CI_MINIMAP_DEV_REGION,
		colsToRead.map(col => ({ x: D6CI_LOOKAHEAD_X[col], y: 64 })),
		{ extraTemplates: D6CI_EXTRA_TEMPLATES },
	);
	const types = ['', '', ''];
	for (let k = 0; k < colsToRead.length; k++) {
		const icon = icons[k];
		if (icon && icon.score >= 0.72 && D6CI_ISLAND_COST_MS[icon.type]) {
			types[colsToRead[k]] = icon.type;
		}
	}
	const nextRowTypes = types.filter(Boolean);
	const routes = links.map(next => next.map(col => types[col] || ''));
	return {
		routes: routes.some(route => route.some(type => !type)) ? null : routes,
		nextRowTypes: nextRowTypes.length ? nextRowTypes : null,
	};
}

export function analyzeD6CIMap(
	image: D6MapImageData,
	withLookahead = false,
	allowHuanxi = true,
): D6CIMapState | null {
	const state = analyzeD6Map(image, D6CI_ANALYZE_OPTIONS);
	if (!state) return null;
	const kept = state.nodes.filter(n => !(n.type === 'unknown' && n.score < 0.32));
	if (kept.length === 0) return null;
	const nextRowY = Math.round(kept.reduce((sum, n) => sum + n.y, 0) / kept.length);
	const hasNingxi = kept.some(n => n.type === '宁息');
	const needAllNextRow = allowHuanxi && !hasNingxi && kept.length < 4;
	const runLookahead = withLookahead && (kept.length > 1 || needAllNextRow);
	const ahead = runLookahead ? analyzeD6CILookahead(image, kept, needAllNextRow) : null;
	return {
		nodes: kept,
		reachable: kept.slice(),
		nextRowY,
		pin: state.pin,
		lookahead: ahead ? ahead.routes : null,
		nextRowTypes: ahead ? ahead.nextRowTypes : null,
	};
}

export function pickD6CIMapChoice(state: D6CIMapState, priority: { [key: string]: number }): D6CIMapChoice | null {
	const choice = pickD6MapChoice(state as unknown as D6MapState, priority);
	if (!choice) return null;
	return {
		target: choice.target as D6CIMapNode,
		index: choice.index,
		count: choice.count,
		slot: choice.slot as D6CIMapSlot,
	};
}

function getD6CIRouteCosts(state: D6CIMapState): number[] | null {
	const { lookahead, reachable } = state;
	if (!lookahead || !reachable.length || lookahead.length !== reachable.length) return null;
	return reachable.map((node, i) => {
		const next = lookahead[i];
		return D6CI_ISLAND_COST_MS[node.type] + Math.min(...next.map(type => D6CI_ISLAND_COST_MS[type]));
	});
}

function compareEqualCostRoutes(state: D6CIMapState, a: number, b: number): number {
	const { reachable, lookahead } = state;
	if (!lookahead) return 0;
	const aChaos = reachable[a].type === '混沌' ? 1 : 0;
	const bChaos = reachable[b].type === '混沌' ? 1 : 0;
	if (aChaos !== bChaos) return bChaos - aChaos;
	const nextA = lookahead[a];
	const nextB = lookahead[b];
	if (nextA.length !== nextB.length) return nextA.length - nextB.length;
	const stepDiff = D6CI_ISLAND_COST_MS[reachable[b].type] - D6CI_ISLAND_COST_MS[reachable[a].type];
	if (stepDiff !== 0) return stepDiff;
	const avgA = nextA.reduce((sum, type) => sum + D6CI_ISLAND_COST_MS[type], 0) / nextA.length;
	const avgB = nextB.reduce((sum, type) => sum + D6CI_ISLAND_COST_MS[type], 0) / nextB.length;
	return Math.abs(avgA - avgB) > 1e-6 ? avgB - avgA : 0;
}

export function pickD6CIRouteIndex(state: D6CIMapState, currentIndex: number): number {
	const costs = getD6CIRouteCosts(state);
	if (!costs || currentIndex < 0 || currentIndex >= costs.length) return currentIndex;
	const bestCost = Math.min(...costs);
	if (costs[currentIndex] - bestCost >= D6CI_ROUTE_MIN_SAVING_MS) {
		let best = -1;
		for (let i = 0; i < costs.length; i++) {
			if (costs[i] !== bestCost) continue;
			if (best < 0 || compareEqualCostRoutes(state, i, best) > 0) best = i;
		}
		return best >= 0 ? best : currentIndex;
	}
	const curType = state.reachable[currentIndex].type;
	let bestSame = currentIndex;
	for (let i = 0; i < costs.length; i++) {
		if (i === bestSame || state.reachable[i].type !== curType) continue;
		if (costs[i] < costs[bestSame]
			|| (costs[i] === costs[bestSame] && compareEqualCostRoutes(state, i, bestSame) > 0)) {
			bestSame = i;
		}
	}
	return bestSame;
}

export interface D6CIRouteOverride {
	key: string;
	quenlianCount: number;
	nodes: string;
	route: string;
	targetIndex: number;
}

/** 净佛刹 4 步实测最优路径覆盖（两步前瞻打平但第 3~4 步明显更优的固定模板） */
export const D6CI_ROUTE_OVERRIDES: readonly D6CIRouteOverride[] = [
	// Act 1: 选右列 鏖战→神秘→鏖战→神秘 (26.9s) 优于 左列 神秘→混沌→鏖战→混沌 (30.3s)
	{ key: 'a1_mb_cab', quenlianCount: 0, nodes: '神秘/鏖战', route: '混沌/鏖战|神秘', targetIndex: 1 },
	// Act 3: 选右列 鏖战→神秘→鏖战→混沌 (33.4s免唤息) 优于 左列 鏖战→神秘→鏖战→鏖战 (36.5s)
	{ key: 'a3_bcb_mbm', quenlianCount: 2, nodes: '鏖战/混沌/鏖战', route: '神秘|鏖战|神秘', targetIndex: 2 },
];

export function pickD6CIRouteOverride(state: D6CIMapState, quenlianCount: number): D6CIRouteOverride | null {
	if (!state.lookahead || state.lookahead.length !== state.reachable.length) return null;
	const nodes = state.reachable.map(n => n.type).join('/');
	const route = state.lookahead.map(next => next.join('/')).join('|');
	for (const item of D6CI_ROUTE_OVERRIDES) {
		if (item.quenlianCount !== quenlianCount) continue;
		if (item.nodes !== nodes || item.route !== route) continue;
		if (item.targetIndex < 0 || item.targetIndex >= state.reachable.length) return null;
		return item;
	}
	return null;
}

export interface D6CIHuanxiPlanOptions {
	/** 为 true 时，若当前行已有直通下一行最优岛的路径（无跨列解锁收益），延迟普通唤息 */
	deferNoUnlock?: boolean;
}

export function planD6CIHuanxi(
	state: D6CIMapState,
	options?: D6CIHuanxiPlanOptions,
): { normalMs: number; huanxiMs: number; nextType: string } | null {
	const { reachable, nextRowTypes } = state;
	if (!reachable.length || reachable.length >= 4
		|| reachable.some(node => node.type === '宁息' || !D6CI_ISLAND_COST_MS[node.type] || node.score < 0.72)) return null;

	const routeCosts = getD6CIRouteCosts(state);
	let normalMs = D6CI_ISLAND_COST_MS.鏖战;
	let huanxiMs = D6CI_HUANXI_REFRESH_MS + D6CI_HUANXI_NINGXI_MS;
	let nextType = '';
	if (routeCosts && nextRowTypes && nextRowTypes.length) {
		nextType = nextRowTypes.reduce((best, type) => D6CI_ISLAND_COST_MS[type] < D6CI_ISLAND_COST_MS[best] ? type : best);
		const minCurMs = Math.min(...reachable.map(node => D6CI_ISLAND_COST_MS[node.type]));
		if (minCurMs < D6CI_ISLAND_COST_MS.鏖战 && minCurMs <= D6CI_ISLAND_COST_MS[nextType]) {
			return null;
		}
		normalMs = Math.min(...routeCosts);
		const unlockSaving = normalMs - (minCurMs + D6CI_ISLAND_COST_MS[nextType]);
		if (options && options.deferNoUnlock && unlockSaving <= 0) {
			return null;
		}
		huanxiMs += D6CI_ISLAND_COST_MS[nextType];
	} else if (reachable.some(node => node.type !== '鏖战')) {
		return null;
	}
	return normalMs - huanxiMs >= D6CI_ROUTE_MIN_SAVING_MS ? { normalMs, huanxiMs, nextType } : null;
}

export function pickD6CIMapChoiceByIndex(state: D6CIMapState, index: number): D6CIMapChoice | null {
	const count = state.reachable.length;
	const slot = d6MapSlotFor(count, index);
	if (!slot) return null;
	return {
		target: state.reachable[index],
		index,
		count,
		slot,
	};
}

export function warmUpD6CIMap(): void {
	warmUpD6Map(D6CI_ANALYZE_OPTIONS);
}

// ===================== 二、流程常量与操作索引 =====================

const D6I_MAP_CLICK_COOLDOWN_MS = 2500;
const D6I_LABEL_RETRY_BEFORE_FALLBACK = 3;
const D6I_STUCK_TIMEOUT_MS = 120000;

const D6I_SLOT_CANDIDATES: { [key: string]: number[][] } = {
	single: [[645, 430], [625, 430], [620, 390], [665, 460], [650, 340], [390, 430], [915, 490], [900, 450]],
	'two-left': [[390, 430], [470, 380], [400, 500], [430, 340]],
	'two-right': [[900, 490], [915, 490], [805, 350], [865, 380], [930, 420], [835, 420]],
	'three-left': [[282, 390], [282, 325], [280, 435]],
	'three-center': [[735, 420], [650, 325], [690, 370], [650, 460]],
	'three-right': [[1042, 380], [945, 325], [1000, 420], [1050, 330]],
	'four-1': [[215, 465], [215, 405]],
	'four-2': [[477, 585], [477, 525]],
	'four-3': [[897, 595], [897, 535]],
	'four-4': [[1030, 495], [1030, 435]],
};

// 离岛/选卡/开局技能点击后，按来源等待 3D 镜头停稳再扫标签；读图计算尽量重叠进动画。
// 数据沿用 v22（commit 44ba8bfb）实测表，避免回图首帧拿到移动中的标签。
const D6I_MAP_RETURN_CLICK_MIN_MS = 800;
const D6I_MAP_RETURN_MIN_MS_BY_SOURCE: { [source: string]: number } = {
	start_skill: 600,
	mystery: 480,
	ningxi: 730,
	chaos_chest: 980,
	quenlian: 850,
	card: 780,
	ningxi_shop: 700,
};
const D6I_MAP_RETURN_READ_MIN_MS_BY_SOURCE: { [source: string]: number } = {
	start_skill: 400,
	mystery: 320,
	ningxi: 480,
	chaos_chest: 680,
	quenlian: 580,
	card: 550,
	ningxi_shop: 500,
};
const D6I_MAP_RETURN_NULL_GRACE_MS = 1600;
// 只有回图后短窗口内才校验标签稳定性；窗口外直接点，避免每次点击固定等 140ms。
const D6I_MAP_LABEL_VERIFY_WINDOW_MS = 1200;
const D6I_MAP_LABEL_VERIFY_RADIUS = 24;
const D6I_MAP_LABEL_SHIFT_RETRIES = 3;
const D6I_MAP_LABEL_SHIFT_POLL_MS = 150;

const D6I_HUANXI_TIMEOUT_MS = 6000;
const D6I_HUANXI_MAX_WAIT_MS = 30000;
const D6I_HUANXI_STABLE_MS = 350;
const D6I_HUANXI_LABEL_MIN_CONFIRM_MS = 2450;
const D6I_HUANXI_LABEL_STABLE_MS = 160;
const D6I_HUANXI_LABEL_RADIUS = 14;
const D6I_HUANXI_MAP_FALLBACK_MS = 3500;
const D6I_HUANXI_CONFIRM_RETRY_MS = 800;
const D6I_HUANXI_CONFIRM_POLL_TRIES = 6;
const D6I_HUANXI_CONFIRM_POLL_MS = 90;

const D6I_NINGXI_ENTER_POLL_TRIES = 6;
const D6I_NINGXI_ENTER_POLL_MS = 80;
const D6I_SELECT_CHALLENGE_POLL_MS = 100;
const D6I_SELECT_CHALLENGE_TIMEOUT_MS = 1400;
const D6I_START_CHAIN_POLL_MS = 100;
const D6I_START_CHAIN_TIMEOUT_MS = 1400;
const D6I_START_ENTRY_TIMEOUT_MS = 4000;
const D6I_SETTLE_POLL_MS = 100;
const D6I_SETTLE_STATS_TIMEOUT_MS = 1400;
const D6I_SETTLE_START_TIMEOUT_MS = 2800;
const D6I_BLESSING_SETTLE_TIMEOUT_MS = 1400;
const D6I_CARD_POLL_MS = 100;
const D6I_CARD_POLL_TIMEOUT_MS = 1800;
const D6I_CARD_POLL_MIN_GAP_MS = 400;

const D6I_UNKNOWN_NOTIFY_MS = 10000;
const D6I_UNKNOWN_DIAG_MS = 1500;
const D6I_MAP_NULL_LOG_COOLDOWN_MS = 3000;
const D6I_DEBUG_SHOT_COOLDOWN_MS = 6000;
const D6I_DEBUG_SHOT_MAX_PER_RUN = 12;
const D6I_BOSS_TIMEOUT_MS = 60000;
const D6I_BOSS_IDLE_GRACE_MS = 40000;

const D6I_MAP_ORDER = ['神秘', '宁息', '淬炼', '混沌', '鏖战'];
const D6I_MAP_PRIORITY = D6I_MAP_ORDER.reduce((priority, type, index) => {
	priority[type] = D6I_MAP_ORDER.length - index;
	return priority;
}, {} as { [key: string]: number });

const D6I_ID = 324;
const OP = {
	START: 0,
	CONFIRM_SHIKIGAMI: 1,
	START_DEPLOY: 2,
	WEAPON_PICK: 3,
	INIT_SKILL: 4,
	HUANXI_DARK: 5,
	HUANXI_BRIGHT: 6,
	MAP_SLOTS: 7,
	NINGXI_SKIP: 8,
	MYSTERY_EXIT: 9,
	QUENLIAN_EXIT: 10,
	CHAOS_ELITE: 11,
	BATTLE_SELECT_MONSTER: 12,
	BATTLE_CHALLENGE: 13,
	CARD_FIXED_PICK: 14,
	BOSS_CHALLENGE: 15,
	BATTLE_FAIL_GIVEUP: 16,
	BATTLE_FAIL_CONFIRM: 17,
	SETTLE_DONE: 18,
	CHAOS_CHEST: 19,
	NINGXI_SHOP: 20,
	STATS_CONTINUE: 21,
	MAP_TITLE: 22,
	QUENLIAN_FIGHT_CANCEL: 23,
	BATTLE_LINEUP_UNLOCKED: 24,
	BATTLE_LINEUP_LOCKED: 25,
	BOSS_BATTLE_HUD: 26,
	HUANXI_AVAILABLE: 27,
	HUANXI_CONFIRM: 28,
	HUANXI_GENERIC_DIALOG: 29,
	BOSS_BATTLE_HUD_GOLD: 30,
	SETTLE_DONE_TALL: 31,
	REWARD_SKIP: 32,
	NINGXI_ENTER_CONFIRM: 33,
	BLESSING_USE: 34,
} as const;

const D6I_MAP_PHASE_OPERATORS: { [key: number]: boolean } = {
	[OP.HUANXI_DARK]: true,
	[OP.HUANXI_BRIGHT]: true,
	[OP.MAP_TITLE]: true,
	[OP.HUANXI_CONFIRM]: true,
};

export class Func324 implements IFuncOrigin {
	id = 324;
	name = '六道茨木';
	desc = '六道之门·茨木速刷（净佛刹）；不识别/不选buff；应排在[2退出结算]前';
	config = [{
		desc: '配置',
		config: [{
			name: 'pushResult',
			desc: '结束时使用ospPush推送结果',
			type: 'switch',
			default: false,
		}, {
			name: 'overTimes',
			desc: '挂机局数，完成后自动切换方案，0表示一直刷',
			type: 'integer',
			default: '0',
		}, {
			name: 'next_scheme',
			desc: '下一个方案',
			type: 'scheme',
			default: '返回庭院',
		}],
	}];

	// ===================== 三、operator 识别配置 =====================
	operator: IFuncOperatorOrigin[] = [
		{ // 0 START: 六道之门入口「开启」（只进入试炼选择）
			// 1280x720 实机取点：tools/d6ciLocal/images/MuMu-20261126-214738-848.png
			desc: [1280, 720, [
				[right, 1176, 659, 0x19282c],
				[right, 1148, 611, 0x2e3c37],
				[right, 1185, 614, 0xcac497],
				[right, 1196, 638, 0x415047],
				[right, 1206, 666, 0x97a796],
				[right, 1210, 588, 0x72623a],
			]],
			oper: [[right, 1280, 720, 1122, 578, 1235, 668, 300]],
		},
		{ // 1 CONFIRM_SHIKIGAMI: 试炼式神列表右下「确定」
			// 试炼式神默认已选中，不需要点式神卡；直接点「确定」。
			// 1280x720 实机取点：MuMu-20261126-214320-494.png
			desc: [1280, 720, [
				[right, 1165, 608, 0x081c24],
				[right, 1225, 661, 0xd1d2c0],
				[right, 1135, 625, 0xcdd0bd],
				[right, 1182, 634, 0xa2bda3],
				[right, 1210, 636, 0xffe8a3],
				[right, 1147, 588, 0x989465],
			]],
			oper: [[right, 1280, 720, 1128, 590, 1240, 665, 200]],
		},
		{ // 2 START_DEPLOY: 上阵页右下「开启 x60」（真正开始本局）
			// 1280x720 实机取点：MuMu-20261126-214323-074.png
			desc: [1280, 720, [
				[right, 1174, 636, 0xb0b8b0],
				[right, 1145, 618, 0xaaaaaa],
				[right, 1200, 635, 0x5c6655],
				[right, 1189, 611, 0xaea982],
				[right, 1209, 663, 0xbccdb3],
				[right, 1180, 663, 0x898989],
			]],
			oper: [[right, 1280, 720, 1125, 575, 1245, 665, 350]],
		},
		{ // 3 WEAPON_PICK: 法器三选一 → 最左「金刚杵」的「选择」
			// 依据：视频与实机截图都出现「获得法器 金刚杵」提示（如 214327-504 顶部提示）。
			// 1280x720 实机取点：MuMu-20261126-214325-026.png
			// 若要改选破邪弓/伏魔剑：desc 点与 oper 点击区都要移到对应卡片的「选择」按钮，不能只改点击区。
			desc: [1280, 720, [
				[left, 280, 624, 0x514b3e],
				[left, 251, 624, 0x4f4731],
				[left, 208, 618, 0xb5a375],
				[left, 308, 599, 0x82765c],
				[left, 310, 639, 0x262221],
			]],
			oper: [[left, 1280, 720, 205, 600, 310, 645, 200]],
		},
		{ // 4 INIT_SKILL: 初始技能三选一 → 最右「大妖威势」的「选择」
			// 依据：实机主地图出现「获得新技能 大妖威势 / 技能 大妖威势 已装配」（如 214331-137）。
			// 1280x720 实机取点：MuMu-20261126-214327-504.png
			// 若要改选炼狱豪拳/诅咒鬼手：desc 点与 oper 点击区都要移到对应卡片的「选择」按钮。
			desc: [1280, 720, [
				[center, 973, 575, 0xd6d2c2],
				[center, 947, 567, 0xf7f2df],
				[center, 935, 594, 0xd4cdad],
				[center, 1018, 592, 0xbcbc9e],
				[center, 991, 594, 0xfdf5db],
			]],
			oper: [[center, 1280, 720, 922, 556, 1035, 608, 300]],
		},
		{ // 5 HUANXI_DARK: 右下「唤息」灰态，用于排除不可用状态。
			desc: [1280, 720, [
				[right, 1188, 619, 0x484848],
				[right, 1156, 601, 0x555555],
				[right, 1134, 606, 0x5d5d5d],
				[right, 1149, 591, 0x484848],
			]],
			notForCnt: true,
		},
		{ // 6 HUANXI_BRIGHT: 唤息文字/外圈，亮暗态都命中，仅用于判断主地图。
			desc: [1280, 720, [
				[right, 1162, 665, 0xcdc9b8],
				[right, 1142, 674, 0x676355],
				[right, 1188, 665, 0xa7a396],
				[right, 1143, 693, 0xb9b5a3],
				[right, 1171, 689, 0xcfcbb8],
				[right, 1180, 649, 0x312e29],
			]],
			notForCnt: true,
		},
		{ // 7 MAP_SLOTS: 主地图固定选择位（顺序与 D6_MAP_SLOTS 一致）
			// TODO(取点): 当前坐标 = 323 的槽位 y+60 的估算值；two-left/two-right 已对照实时画面，
			// single/three/four 尚未用净佛刹 3/4 节点行验证，实机跑过后再逐槽微调。
			oper: [
				[center, 1280, 720, 625, 370, 685, 500, 500], // single（实测淬炼单节点竖排名约 x645~660 / y340~460）
				[center, 1280, 720, 384, 380, 424, 550, 500], // two-left
				[center, 1280, 720, 885, 410, 940, 570, 500], // two-right
				[center, 1280, 720, 265, 370, 320, 520, 500], // three-left
				[center, 1280, 720, 710, 400, 765, 560, 500], // three-center
				[center, 1280, 720, 1005, 380, 1065, 540, 500], // three-right
				[center, 1280, 720, 190, 390, 240, 540, 500], // four-1
				[center, 1280, 720, 450, 510, 505, 660, 500], // four-2
				[center, 1280, 720, 870, 520, 925, 670, 500], // four-3
				[center, 1280, 720, 1000, 420, 1060, 570, 500], // four-4
			],
		},
		{ // 8 NINGXI_SKIP: 宁息之屿-点空白关闭（放弃奖励，恢复式神生命值）
			// 跨帧取点：214528-328 + 214128-334（面板标题/提示条）
			desc: [1280, 720, [
				[center, 513, 249, 0xdededd],
				[center, 756, 231, 0x3b3733],
				[center, 549, 238, 0xc6c4c2],
				[center, 649, 248, 0x4a433d],
				[center, 800, 248, 0xb4b4b2],
				[center, 487, 248, 0xdbdad9],
			]],
			// 点面板右侧空白处关闭（不要点中间的奖励物品）
			oper: [[center, 1280, 720, 1000, 350, 1150, 480, 500]],
		},
		{ // 9 MYSTERY_EXIT: 神秘之屿-返回（不仿造/不转换）
			// 跨帧取点：214647-008 + 213834-512（左上「神秘之屿」标题）
			desc: [1280, 720, [
				[left, 161, 40, 0xd5dcdb],
				[left, 143, 59, 0xe2eae8],
				[left, 108, 59, 0xe5edec],
				[left, 189, 39, 0xcdd4d1],
				[left, 226, 61, 0xcfd7d4],
			]],
			// 左上返回箭头；不点右侧「仿造/转换」
			oper: [[left, 1280, 720, 10, 20, 55, 70, 400]],
		},
		{ // 10 QUENLIAN_EXIT: 淬炼之屿-离开（不赌）
			// 跨帧取点：左上「淬炼之屿」标题 + 右下「离开」白色门箭头图标（8 张已稳定淬炼帧验证）。
			// 必须同时匹配右下「离开」并加 retest：入场时左上标题先出、右侧面板从右向左滑入，
			// 只判标题会在滑入途中点到经过右下角的「以"德"服人」，触发淬炼战斗并被 002 误点确定。
			desc: [1280, 720, [
				[left, 135, 57, 0xdce3e1],
				[left, 162, 45, 0xb4b9b6],
				[left, 108, 34, 0xecf5f4],
				[left, 233, 49, 0xdce4e2],
				[left, 187, 58, 0xcad1ce],
				[right, 1198, 646, 0xf4e9d3],
				[right, 1211, 643, 0xf7efdc],
				[right, 1231, 655, 0xf3e2c8],
				[right, 1243, 652, 0x17130e],
				[right, 1242, 670, 0x251f16],
			]],
			// 严格收紧到「离开」门箭头中心，远离左侧「阵容」与「以"德"服人」
			oper: [[right, 1280, 720, 1196, 638, 1238, 680, 500]],
			retest: 250,
		},
		{ // 11 CHAOS_ELITE: 混沌之屿-精英选择
			// 跨帧取点：214454-162 + 214453-123（左上「混沌之屿」标题 +「精英·XX」竖排字）
			// 额外带精英竖排字的点：宝匣界面的「幸运宝匣」在这几个位置颜色完全不同，
			// 避免宝匣界面被当成精英、把宝匣本体点开。
			desc: [1280, 720, [
				[left, 126, 49, 0xcad0cd],
				[left, 197, 57, 0xd0d7d6],
				[left, 164, 59, 0xdde5e3],
				[left, 233, 49, 0xdce4e2],
				[left, 178, 39, 0x808481],
				[center, 633, 192, 0xffffff],
				[center, 651, 231, 0xffe3c7],
				[center, 650, 204, 0x725736],
				[center, 607, 336, 0x85794a],
			]],
			// 点精英立绘（如「精英·两面佛」），选中后由 pollBattleChallenge 快轮询点挑战
			oper: [[center, 1280, 720, 700, 270, 800, 400, 150]],
		},
		{ // 12 BATTLE_SELECT_MONSTER: 鏖战之屿-点右侧怪物
			// 跨帧取点：214521-082 + 214553-043（左上「鏖战之屿」标题）
			desc: [1280, 720, [
				[left, 153, 58, 0xdfe7e5],
				[left, 197, 57, 0xd2d9d7],
				[left, 177, 39, 0xcad1ce],
				[left, 232, 55, 0xb0b5b1],
				[left, 106, 49, 0xd2d8d5],
			]],
			// 点右侧怪物（如「普通·烟烟罗」）；选中后由 pollBattleChallenge 快轮询点挑战
			oper: [[center, 1280, 720, 740, 220, 900, 420, 150]],
		},
		{ // 13 BATTLE_CHALLENGE: 挑战
			// 跨帧取点：214521-082 + 215331-849（右下「挑战」按钮）
			desc: [1280, 720, [
				[right, 1206, 658, 0xc0c5af],
				[right, 1146, 613, 0x1b2b30],
				[right, 1171, 595, 0x223232],
				[right, 1198, 632, 0xf1df9a],
				[right, 1173, 621, 0x435250],
			]],
			oper: [[right, 1280, 720, 1100, 590, 1250, 690, 800]],
		},
		{ // 14 CARD_FIXED_PICK: 选卡界面-固定点第 4 张「万相之赐」的「选择」
			// 跨帧取点：214526-816 + 214151-223（最右卡片/选择区）
			desc: [1280, 720, [
				[right, 1099, 574, 0x4d4c4a],
				[right, 1066, 568, 0xb9b5a9],
				[right, 1149, 592, 0xcbcbaa],
				[right, 1031, 554, 0x9a9383],
				[right, 981, 521, 0x65645c],
				[right, 981, 558, 0x676762],
			]],
			// 第 4 张「万相之赐」的「选择」；不点刷新（右下 50/60 剩N次）
			oper: [[right, 1280, 720, 980, 545, 1140, 620, 300]],
		},
		{ // 15 BOSS_CHALLENGE: 首领挑战（圣觉法师 / 破魔伏诛界面）
			// 跨帧取点：214708-959 + 214246-510（左上「破魔伏诛」标题）
			desc: [1280, 720, [
				[left, 207, 58, 0xe1e9e7],
				[left, 152, 39, 0x4d4a44],
				[left, 190, 39, 0x52514b],
				[left, 135, 57, 0xd6dddb],
				[left, 226, 37, 0xb8bdb9],
			]],
			// 右下「挑战」
			oper: [[right, 1280, 720, 1120, 600, 1250, 700, 1500]],
		},
		{ // 16 BATTLE_FAIL_GIVEUP: 按需求不处理战斗失败（占位，不识别不点击）
		},
		{ // 17 BATTLE_FAIL_CONFIRM: 按需求不处理战斗失败（占位，不识别不点击）
		},
		{ // 18 SETTLE_DONE: 结算-点空白关闭
			// 跨帧取点：214732-821 + 214733-329 的**面板标题/卷轴边缘**（不要取物品图标，每次奖励不同）。
			desc: [1280, 720, [
				[center, 622, 188, 0xc6aa67],
				[center, 737, 188, 0x8c6b3f],
				[center, 540, 182, 0xc8ac68],
				[center, 594, 180, 0xe2c97a],
				[center, 671, 180, 0xc7ab67],
				[center, 711, 183, 0xdec477],
				[center, 653, 182, 0xc9ae69],
			]],
			// 点面板外/空白处关闭（与宁息面板一致）
			oper: [[center, 1280, 720, 1000, 560, 1160, 660, 300]],
		},
		{ // 19 CHAOS_CHEST: 混沌之屿-幸运宝匣（直接离开）
			// 只用静态 2D HUD 取点：左上「混沌之屿」标题 + 右下「离开」按钮。
			// 不再取宝匣模型/「幸运宝匣」3D 竖排字——宝匣开合状态、镜头角度、金字光效都会让
			// 3D 取点漂移（实测开箱帧有 1 点 L1=89），曾导致宝匣界面完全不识别、脚本卡死。
			// 与混沌精英区分：精英页右下是「挑战」，宝匣页是「离开」，两者不会互相命中。
			desc: [1280, 720, [
				[left, 126, 49, 0xcad0cd],
				[left, 197, 57, 0xd0d7d6],
				[left, 164, 59, 0xdde5e3],
				[left, 233, 49, 0xdce4e2],
				[left, 183, 40, 0x4e4e48],
				[right, 1194, 641, 0xf8edd7],
				[right, 1182, 640, 0xf7efdc],
				[right, 1168, 643, 0xf4e9d3],
				[right, 1212, 650, 0x17130e],
				[right, 1210, 669, 0x251f16],
			]],
			// 宝匣的「离开」比淬炼/商店偏左约 30px，收紧到门箭头中心
			oper: [[right, 1280, 720, 1165, 635, 1212, 700, 500]],
			retest: 200,
		},
		{ // 20 NINGXI_SHOP: 宁息之屿-商店（直接离开，不买不刷新）
			// 跨帧取点：adb_shop_20261127 + 215404-186（左上「宁息之屿」标题 + 右下「离开」图标）
			// 与宁息回血面板区分：回血面板标题是「获得奖励」，没有左上「宁息之屿」和右下「离开」。
			desc: [1280, 720, [
				[left, 161, 59, 0xdee6e4],
				[left, 189, 39, 0xcdd4d1],
				[left, 137, 59, 0xdbe3e0],
				[left, 226, 61, 0xd0d7d4],
				[left, 112, 32, 0x443e34],
				[right, 1206, 621, 0xf4e9d3],
				[right, 1232, 620, 0xf8edd8],
				[right, 1239, 631, 0xf3e2c8],
				[right, 1251, 688, 0x2d2a1f],
				[right, 1251, 676, 0x2c281f],
			]],
			// 收紧到商店右下「离开」门箭头中心（略高于淬炼约 22px）
			oper: [[right, 1280, 720, 1202, 620, 1244, 662, 500]],
			retest: 200,
		},
		{ // 21 STATS_CONTINUE: 通关统计界面-点击空白处继续
			// 跨帧取点：adb_stats_20261127 + 214735-373 + 214736-404（右下「分享」印章 + 左侧「击败普通妖怪」静态白字）
			// 避免只取底部深棕色背景导致在战斗入场地面误触发提前结算统计。
			desc: [1280, 720, [
				[right, 1225, 679, 0xfafaea],
				[right, 1209, 654, 0xe4dfd1],
				[right, 1180, 659, 0xe9e0d2],
				[right, 1237, 694, 0x2b2517],
				[right, 1237, 638, 0x262013],
				[left, 130, 388, 0xcfd0d3],
				[left, 205, 385, 0xcecfd2],
			]],
			// 点统计界面空白处（避开右下「分享」）
			oper: [[center, 1280, 720, 850, 550, 1000, 650, 300]],
		},
		{ // 22 MAP_TITLE: 主地图左上「净佛刹」标题（仅识别，用于判断当前在主地图）
			// 唤息按钮在万相铃不足时会变暗，用亮态 desc 会漏判；标题是静态的，始终能识别。
			// 跨帧取点：adb_s2 + adb_map + 214331。
			desc: [1280, 720, [
				[left, 180, 58, 0xecf5f4],
				[left, 110, 49, 0xe2eae8],
				[left, 198, 41, 0xeef7f6],
				[left, 147, 49, 0xe2eae8],
				[left, 54, 65, 0xd8cebc],
				[left, 55, 31, 0xefede3],
			]],
			notForCnt: true,
		},
		{ // 23 QUENLIAN_FIGHT_CANCEL: 淬炼之屿「以"德"服人」确认弹窗-点取消（兜底防线）
			// 若任何原因弹出「是否击败魔罗心魄无消耗进行淬炼？」，先于 002_退出结算 拦截并点「取消」，
			// 防止 002 把它当成通用确认框点「确定」进入战斗。与「是否离开淬炼之屿」弹窗区分（L1=448）。
			desc: [1280, 720, [
				[center, 793, 295, 0x3a2a19],
				[center, 431, 317, 0xc4b29d],
				[center, 591, 286, 0x513e27],
				[center, 432, 289, 0xa59282],
				[center, 521, 303, 0xb8a993],
				[center, 499, 427, 0xb86a60],
				[center, 524, 446, 0x750a00],
				[center, 549, 447, 0x9b543c],
			]],
			oper: [[center, 1280, 720, 460, 418, 595, 458, 500]],
			notForCnt: true,
		},
		{ // 24 BATTLE_LINEUP_UNLOCKED: 鏖战/混沌挑战页-阵容未锁定（点此处勾选锁定阵容）
			// 跨帧取点：未锁深棕菱形框 3 点 + 金色开锁体 2 点 + 右侧「阵」白字 2 点；
			// 与已锁态 L1 差 575~582，全量 451 张非未锁截图 0 误判。
			desc: [1280, 720, [
				[right, 972, 656, 0x2c1200],
				[right, 987, 672, 0x2c1600],
				[right, 958, 671, 0x241705],
				[right, 972, 658, 0xe4ca9a],
				[right, 973, 666, 0xc9b38d],
				[right, 1013, 670, 0xf8f5e5],
				[right, 1006, 663, 0xf1e6d1],
			]],
			oper: [[right, 1280, 720, 956, 650, 1020, 686, 500]],
			notForCnt: true,
		},
		{ // 25 BATTLE_LINEUP_LOCKED: 鏖战/混沌挑战页-阵容已锁定（仅识别，防误点解锁）
			// 跨帧取点：已锁亮紫白菱形边 + 亮金锁扣 + 右侧「阵」白字（与未锁态 L1 差 573~583）。
			desc: [1280, 720, [
				[right, 972, 656, 0xfae2a4],
				[right, 987, 669, 0xbdb2f2],
				[right, 960, 666, 0xb9aee6],
				[right, 973, 678, 0x160e06],
				[right, 1013, 670, 0xf8f5e5],
				[right, 1006, 663, 0xf1e6d1],
			]],
			notForCnt: true,
		},
		{ // 26 BOSS_BATTLE_HUD: 首领战斗中的左上按钮（只用于空闲诊断）
			// MuMu 多局战斗帧：退出、队伍、聊天按钮上的稳定色点。
			desc: [1280, 720, [
				[left, 39, 27, 0xaedcfc],
				[left, 31, 27, 0xadddfc],
				[left, 110, 18, 0x4c6e9f],
				[left, 113, 34, 0xb6e3f9],
				[left, 172, 20, 0x366892],
			]],
			notForCnt: true,
		},
		{ // 27 HUANXI_AVAILABLE: 「唤息」金色底纹，净佛刹实机取点。
			desc: [1280, 720, [
				[right, 1188, 619, 0x58452e],
				[right, 1156, 601, 0x69522e],
				[right, 1134, 606, 0x735b31],
				[right, 1149, 591, 0x59452d],
			]],
			oper: [[right, 1280, 720, 1125, 585, 1190, 643, 150]],
			notForCnt: true,
		},
		{ // 28 HUANXI_CONFIRM: 唤息专属确认弹窗的正文与确认按钮。
			desc: [1280, 720, [
				[center, 799, 268, 0xd9c5ae],
				[center, 467, 429, 0xda624a],
				[center, 700, 431, 0xe9b05e],
				[center, 641, 429, 0xd9c5ae],
				[center, 715, 319, 0x2e2a26],
				[center, 774, 325, 0x272420],
				[center, 800, 324, 0x272420],
				[center, 798, 310, 0x38342e],
			]],
			oper: [[center, 1280, 720, 704, 422, 806, 454, 150]],
			notForCnt: true,
		},
		{ // 29 HUANXI_GENERIC_DIALOG: 仅用于 OCR 兜底检测。
			desc: '退出结算_取消确认框',
			notForCnt: true,
		},
		{ // 30 BOSS_BATTLE_HUD_GOLD: 首领战斗中的左上按钮-经典暖金皮肤（只用于空闲诊断）
			// 跨 3 帧首领战截图零差异取点（d6ci_idle_1795873956686 / 1795803813971 / 1795803828525），459 张非战斗图 0 误判。
			desc: [1280, 720, [
				[left, 27, 24, 0xfee4ad],
				[left, 22, 28, 0x9b7f47],
				[left, 103, 28, 0xffeabe],
				[left, 98, 31, 0xac8543],
				[left, 182, 27, 0xffe9b1],
				[left, 177, 20, 0x9d7e47],
			]],
			notForCnt: true,
		},
		{ // 31 SETTLE_DONE_TALL: 结算-3排「获得奖励」弹窗（点空白关闭，抢在 002_退出结算 1s 等待前接管）
			// 跨 6 帧 3 排奖励截图零差异取点（213915 / 214310 / 215430），全量 453 张其它图 0 误判。
			desc: [1280, 720, [
				[center, 387, 328, 0xd9c5ae],
				[center, 504, 293, 0xe6ceae],
				[center, 687, 292, 0xddc5bd],
				[center, 893, 303, 0xd9c5ae],
				[center, 481, 167, 0x412e24],
				[center, 841, 166, 0x432f25],
				[center, 555, 155, 0xf1d984],
			]],
			oper: [[center, 1280, 720, 1000, 560, 1160, 660, 300]],
		},
		{ // 32 REWARD_SKIP: 战后通用「获得奖励」弹窗（顶部金色大字+深棕描边，兼容无「放弃奖励，恢复式神生命值」副标题的 150/100 万相铃奖励）
			// 跨 3 帧（stuck_reward_v19 + 214528-328 + 214128-334）稳定取点，全量 459 张本地截图 32/32 精准命中、0 误报。
			desc: [1280, 720, [
				[center, 573, 134, 0xfee78a],
				[center, 621, 136, 0xfee393],
				[center, 667, 137, 0xfbe393],
				[center, 729, 139, 0xf9e290],
				[center, 561, 138, 0x544025],
				[center, 744, 160, 0x5b4328],
				[center, 696, 141, 0x5a4225],
			]],
			// 点右侧空白处关闭（避开中间奖励图标）
			oper: [[center, 1280, 720, 1000, 350, 1150, 480, 400]],
		},
		{ // 33 NINGXI_ENTER_CONFIRM: 万相铃不足进入宁息之屿确认弹窗-点「进入」
			// 跨两局真帧零差异取点（d6ci_ningxi_confirm_1795889669815 / 1795890344638，9 点 0 像素偏差）：
			// 弹窗米黄底 + 红取消/黄进入按钮 +「大人的万相铃不足，是否仍要进入宁息之屿？」正文黑字与「进入」按钮字；
			// 全量 513 张负样本（含 4 张其它确认弹窗）0 误报（最近负样本 L1=258），抢在 002_退出结算 500ms 等待前秒点。
			desc: [1280, 720, [
				[center, 460, 268, 0xd4bfa5],
				[center, 799, 268, 0xd9c5ae],
				[center, 467, 429, 0xda624a],
				[center, 690, 431, 0xe9b05e],
				[center, 641, 429, 0xd9c5ae],
				[center, 526, 300, 0x272420],
				[center, 823, 305, 0x272420],
				[center, 470, 338, 0x272420],
				[center, 737, 427, 0x272420],
			]],
			oper: [[center, 1280, 720, 695, 420, 815, 456, 150]],
			notForCnt: true,
		},
		{ // 34 BLESSING_USE: 战后「使用万相赐福获得双倍掉落」
			desc: [1280, 720, [
				[center, 616, 336, 0x8b62a3],
				[center, 653, 336, 0x8d64a5],
				[center, 631, 349, 0x5a4273],
				[center, 662, 376, 0xf8e627],
				[center, 730, 444, 0xf3b25e],
			]],
			oper: [[center, 1280, 720, 674, 432, 786, 459, 300]],
			notForCnt: true,
		},
	];

	// ===================== 四、主流程 =====================
	operatorFunc(thisScript: Script, thisOperator: IFuncOperator[]): boolean {
		const g = thisScript.global;
		if (!g.d6ciWarmed) {
			g.d6ciWarmed = true;
			warmUpD6CIMap();
			let warmBmp: any = null;
			try {
				warmBmp = android.graphics.Bitmap.createBitmap(32, 32, android.graphics.Bitmap.Config.ARGB_8888);
				bitmapToImageData(warmBmp);
			} catch (e) {
				// 预热失败忽略
			} finally {
				try {
					if (warmBmp) warmBmp.recycle();
				} catch (e) {
					// 忽略回收异常
				}
			}
		}

		const thisConf = thisScript.scheme.config['324'] || {};
		const now = () => new Date().getTime();
		const log = (msg: string) => console.log(`[d6ci] ${msg}`);
		const isReady = (item?: IFuncOperator): item is IFuncOperator => !!(item && item.desc && item.desc.length);

		const getDebug = () => {
			if (!g.d6ciDebug) {
				g.d6ciDebug = {
					shotCount: 0,
					lastShotAt: 0,
					lastIdleAt: 0,
					nullStreak: 0,
					lastNullLogAt: 0,
					bossClicks: 0,
					lastBossAt: 0,
					unknownDiagLogged: false,
					startRepeatIgnored: false,
				};
			}
			return g.d6ciDebug;
		};

		const getMapRetry = () => g.d6ciMapRetry || {
			sig: '',
			attempt: 0,
			labelStreak: 0,
			lastClickAt: 0,
			huanxiUsedRow: false,
			huanxiDeferred: false,
		};

		const debugMode = isD6DebugMode();
		const perfLog = (name: string, ms: number, detail = '', alwaysFile = false) => {
			if (!debugMode) return;
			const line = `[d6ci-perf] ${name} ${ms}ms${detail ? ' ' + detail : ''}`;
			if (ms >= 120) console.log(line);
			if (alwaysFile || ms >= 120) perfLogLine(line);
		};

		const saveDebugShot = (reason: string, extra?: { [key: string]: string | number | boolean }): void => {
			if (!debugMode) return;
			const dbg = getDebug();
			const ts = now();
			if (dbg.shotCount >= D6I_DEBUG_SHOT_MAX_PER_RUN) return;
			if (dbg.lastShotAt > 0 && ts - dbg.lastShotAt < D6I_DEBUG_SHOT_COOLDOWN_MS) return;
			dbg.lastShotAt = ts;
			dbg.shotCount++;
			let bmp: any = null;
			let wrapped: any = null;
			let shot: any = null;
			try {
				const dir = context.getExternalFilesDir(null);
				if (!dir) return;
				const filename = `d6ci_${reason}_${ts}.png`;
				const shotPath = `${dir.getAbsolutePath()}/${filename}`;
				let saved = false;
				try {
					bmp = thisScript.helperBridge && thisScript.helperBridge.helper
						? thisScript.helperBridge.helper.GetBitmap()
						: null;
					if (bmp) {
						wrapped = com.stardust.autojs.core.image.ImageWrapper.ofBitmap(bmp);
						if (wrapped) {
							wrapped.saveTo(shotPath);
							saved = true;
						}
					}
				} catch (e) {
					// 回退至 images.captureScreen
				}
				if (!saved) {
					shot = images.captureScreen();
					if (shot) {
						images.save(shot, shotPath);
						saved = true;
					}
				}
				if (saved) {
					const payload: { [key: string]: string | number | boolean } = { reason, file: filename };
					if (extra) {
						for (const key in extra) {
							if (Object.prototype.hasOwnProperty.call(extra, key)) payload[key] = extra[key];
						}
					}
					d6AnalysisLog('ci.debug.shot', payload);
				}
			} catch (e) {
				// 调试抓图失败不影响主流程
			} finally {
				try {
					if (wrapped) wrapped.recycle();
				} catch (e) {
					// 忽略回收异常
				}
				try {
					if (bmp) bmp.recycle();
				} catch (e) {
					// 忽略回收异常
				}
				try {
					if (shot) shot.recycle();
				} catch (e) {
					// 忽略回收异常
				}
			}
		};

		const oper = (indexes: number[], name: string, retest = 0): boolean => {
			const operator = indexes.map(index => thisOperator[index]).filter(isReady);
			if (operator.length === 0) return false;
			const matched = !!thisScript.oper({ id: D6I_ID, name, operator }, retest);
			if (matched && indexes.some(idx => !D6I_MAP_PHASE_OPERATORS[idx])) {
				g.d6ciMapRetry = null;
				g.d6ciHuanxi = null;
				g.d6ciUnknownAt = 0;
				if (g.d6ciDebug) {
					g.d6ciDebug.nullStreak = 0;
					g.d6ciDebug.unknownDiagLogged = false;
				}
			}
			return matched;
		};

		const detect = (index: number, name: string, similar?: number): boolean => {
			const item = thisOperator[index];
			if (!isReady(item)) return false;
			return thisScript.desc({
				id: D6I_ID,
				name,
				operator: [item],
			}, similar === undefined ? thisScript.scheme.commonConfig : { ...thisScript.scheme.commonConfig, colorSimilar: similar });
		};

		const lastFuncStamp = thisScript.lastFuncDateTime ? thisScript.lastFuncDateTime.getTime() : 0;
		const loopStamp = thisScript.currentDate ? thisScript.currentDate.getTime() : 0;
		const lastProgressTime = Math.max(g.d6ciCurrentBegin, lastFuncStamp, loopStamp);
		if (g.d6ciCurrentBegin > 0 && lastProgressTime > 0 && now() - lastProgressTime > D6I_STUCK_TIMEOUT_MS) {
			const gap = now() - lastProgressTime;
			const msg = `本局超过${Math.round(D6I_STUCK_TIMEOUT_MS / 1000)}秒没有识别到任何进展，停止脚本`;
			log(msg);
			d6AnalysisLog('ci.stuck.timeout', { gap, own: gap });
			thisScript.myToast(msg);
			thisScript.rerun('__停止脚本__');
			return true;
		}

		// 记录“点击后正在回图”，供 handleMapNodes 按来源等待镜头停稳并限定标签校验窗口。
		const markMapReturn = (source: string): void => {
			g.d6ciMapReturnAt = now();
			g.d6ciMapReturnSource = source;
			g.d6ciMapVerifyUntil = 0;
		};

		const leaveIslandOverlay = (
			indexes: number[],
			name: string,
			logMsg: string,
			minElapsedMs = 0,
			returnSource = '',
		): boolean => {
			const t0 = now();
			if (!oper(indexes, name)) return false;
			if (returnSource) markMapReturn(returnSource);
			log(logMsg);
			const waitDeadline = t0 + Math.max(minElapsedMs, 900);
			thisScript.keepScreen();
			while (now() < waitDeadline) {
				const stillOpen = indexes.some(idx => detect(idx, `${name}_退场检查`));
				if (!stillOpen && now() - t0 >= minElapsedMs) break;
				sleep(80);
				thisScript.keepScreen();
			}
			return true;
		};

		const readMapState = (withLookahead = true, allowHuanxi = true): D6CIMapState | null => {
			const t0 = debugMode ? now() : 0;
			try {
				const helper = thisScript.helperBridge.helper;
				const region = D6CI_MINIMAP_DEV_REGION;
				const sr = helper.GetPoint(region.x0, region.y0, right);
				const er = helper.GetPoint(region.x1, region.y1, right);
				if (sr.x >= er.x || sr.y >= er.y) {
					log('小地图区域无效');
					return null;
				}
				const bitmap = helper.GetBitmap(sr.x, sr.y, er.x, er.y);
				if (!bitmap) {
					log('小地图截图失败');
					return null;
				}
				const t1 = debugMode ? now() : 0;
				try {
					const imgData = bitmapToImageData(bitmap);
					const t2 = debugMode ? now() : 0;
					const state = analyzeD6CIMap(imgData, withLookahead, allowHuanxi);
					const t3 = debugMode ? now() : 0;
					if (debugMode) {
						perfLog(
							'map.read',
							t3 - t0,
							`bitmap=${t1 - t0} pixels=${t2 - t1} analyze=${t3 - t2} nodes=${state ? state.nodes.length : 0}`,
							true,
						);
					}
					return state;
				} finally {
					try {
						bitmap.recycle();
					} catch (e) {
						// 忽略回收异常
					}
				}
			} catch (e) {
				log(`小地图识别异常: ${e}`);
				return null;
			}
		};

		const detectMapSource = (): string => {
			if (!detect(OP.HUANXI_BRIGHT, '六道茨木_主地图唤息')) return '';
			return detect(OP.MAP_TITLE, '六道茨木_主地图标题') ? 'title+huanxi' : 'huanxi';
		};

		const mapRowSignature = (state: D6CIMapState): string => state.reachable.map(node => node.type).join('/');

		const tryConfirmHuanxiDialog = (pending: NonNullable<typeof g.d6ciHuanxi>): { dialog: boolean; genericDialog: boolean; clicked: boolean } => {
			const time = now();
			const dialog = detect(OP.HUANXI_CONFIRM, '六道茨木_唤息正文', 96);
			const genericDialog = !dialog && detect(OP.HUANXI_GENERIC_DIALOG, '六道茨木_通用确认框');
			const canRetryClick = !pending.confirmAt || time - pending.confirmAt >= D6I_HUANXI_CONFIRM_RETRY_MS;
			if (dialog && time < pending.deadlineAt && canRetryClick) {
				const button = thisOperator[OP.HUANXI_CONFIRM].oper;
				if (button && button.length) {
					thisScript.regionClick(button);
					pending.confirmAt = now();
					d6AnalysisLog('ci.huanxi.confirm', { detection: 'color' });
					return { dialog, genericDialog, clicked: true };
				}
			}
			if (genericDialog && time < pending.deadlineAt && canRetryClick) {
				try {
					const helper = thisScript.helperBridge.helper;
					const start = helper.GetPoint(435, 286, center);
					const end = helper.GetPoint(848, 344, center);
					const text = thisScript.findText('宁息', 0, [start.x, start.y, end.x, end.y], '包含');
					if (text.some(item => /召[唤喚]\s*宁息|宁息之[屿嶼]/.test(item.label))) {
						const button = thisOperator[OP.HUANXI_CONFIRM].oper;
						if (button && button.length) {
							thisScript.regionClick(button);
							pending.confirmAt = now();
							d6AnalysisLog('ci.huanxi.confirm', { detection: 'ocr' });
							return { dialog, genericDialog, clicked: true };
						}
					}
				} catch (e) {
					log(`唤息确认文字识别失败: ${e}`);
				}
				sleep(250);
			}
			return { dialog, genericDialog, clicked: false };
		};

		const canTryHuanxi = (): boolean => {
			const retry = g.d6ciMapRetry;
			return g.d6ciCurrentBegin > 0
				&& !(retry && (retry.huanxiUsedRow || retry.labelStreak > 0))
				&& detect(OP.HUANXI_AVAILABLE, '六道茨木_唤息可用', 98)
				&& !detect(OP.HUANXI_DARK, '六道茨木_唤息不可用', 98);
		};

		const tryHuanxi = (state: D6CIMapState): boolean => {
			const deferNoUnlock = g.d6ciCurrentBegin > 0 && g.d6ciQuenlianCount === 1;
			const plan = planD6CIHuanxi(state, { deferNoUnlock });
			if (!plan) {
				if (deferNoUnlock) {
					const retry = getMapRetry();
					if (!retry.huanxiDeferred) {
						const basePlan = planD6CIHuanxi(state);
						if (basePlan) {
							retry.huanxiDeferred = true;
							g.d6ciMapRetry = retry;
							d6AnalysisLog('ci.huanxi.defer', {
								act: g.d6ciQuenlianCount + 1,
								before: mapRowSignature(state),
								next: basePlan.nextType || 'unknown',
							});
						}
					}
				}
				return false;
			}
			const button = thisOperator[OP.HUANXI_AVAILABLE].oper;
			if (!button || !button.length) return false;
			const retry = getMapRetry();
			retry.huanxiUsedRow = true;
			g.d6ciMapRetry = retry;

			const before = mapRowSignature(state);
			const startedAt = now();
			const externalStamp = thisScript.lastFunc && thisScript.lastFunc !== D6I_ID && thisScript.lastFuncDateTime
				? thisScript.lastFuncDateTime.getTime()
				: 0;
			const pending = {
				startedAt,
				confirmAt: 0,
				deadlineAt: startedAt + D6I_HUANXI_TIMEOUT_MS,
				lastExternalAt: externalStamp,
				before,
			};
			g.d6ciHuanxi = pending;
			thisScript.regionClick(button);
			d6AnalysisLog('ci.huanxi.click', {
				before,
				cost: 300,
				normalMs: plan.normalMs,
				huanxiMs: plan.huanxiMs,
				next: plan.nextType || 'unknown',
			});
			for (let attempt = 0; attempt < D6I_HUANXI_CONFIRM_POLL_TRIES && g.d6ciHuanxi; attempt++) {
				thisScript.keepScreen();
				const res = tryConfirmHuanxiDialog(pending);
				if (res.clicked) break;
				if (attempt < D6I_HUANXI_CONFIRM_POLL_TRIES - 1) sleep(D6I_HUANXI_CONFIRM_POLL_MS);
			}
			return true;
		};

		const clickMapLabelPoint = (
			labelType: string,
			labelPoint: { x: number; y: number },
			mapSource: string,
			scanMs: number,
			visibleTypes: string[],
			route: string,
		): boolean => {
			const { x, y } = labelPoint;
			const clickAfterSleep = labelType === '宁息' ? 80 : 260;
			thisScript.regionClick([[x - 3, y - 3, x + 3, y + 3, clickAfterSleep]]);
			const retry = getMapRetry();
			retry.labelStreak++;
			retry.lastClickAt = now();
			g.d6ciMapRetry = retry;
			if (g.d6ciDebug) g.d6ciDebug.nullStreak = 0;
			log(`点击节点名称 ${labelType}@${x},${y}`);
			d6AnalysisLog('ci.map.label_click', {
				type: labelType,
				x,
				y,
				streak: retry.labelStreak,
				source: mapSource,
				scanMs,
				labels: visibleTypes.join('/'),
				route,
			});
			if (labelType === '宁息') {
				for (let attempt = 0; attempt < D6I_NINGXI_ENTER_POLL_TRIES; attempt++) {
					if (attempt > 0) sleep(D6I_NINGXI_ENTER_POLL_MS);
					thisScript.keepScreen();
					if (oper([OP.NINGXI_ENTER_CONFIRM], '六道茨木_宁息余额不足-进入')) {
						d6AnalysisLog('ci.ningxi.enter_confirm', { via: 'label_poll', attempt: attempt + 1 });
						break;
					}
				}
			}
			return true;
		};

		const scanVisibleLabels = (scanOrder: string[]): {
			visibleTypes: string[];
			labelPoints: { [type: string]: { x: number; y: number } };
			labelType: string;
		} => {
			const visibleTypes: string[] = [];
			const labelPoints: { [type: string]: { x: number; y: number } } = {};
			let labelType = '';
			for (const type of scanOrder) {
				const key = `六道茨木_节点_${type}`;
				if (!thisScript.multiFindColors[key]) continue;
				const point = thisScript.findMultiColor(key, undefined, false, true);
				if (!point) continue;
				labelPoints[type] = point;
				if (!labelType) labelType = type;
				visibleTypes.push(type);
			}
			return { visibleTypes, labelPoints, labelType };
		};

		const applyRouteFromState = (
			curState: D6CIMapState,
			curVisible: string[],
			curLabelPoints: { [type: string]: { x: number; y: number } },
			cachedSingleMatches: { x: number; y: number }[] | null,
		): {
			counts: { [type: string]: number };
			visibleCovered: boolean;
			agree: boolean;
			pickedType: string;
			pickedPoint: { x: number; y: number };
			routeText: string;
		} => {
			const counts = curState.reachable.reduce((types, node) => {
				types[node.type] = (types[node.type] || 0) + 1;
				return types;
			}, {} as { [type: string]: number });
			const visibleCovered = curVisible.every(type => counts[type] > 0);
			const agree = curVisible.length === Object.keys(counts).length && visibleCovered;
			let pickedType = curVisible[0];
			let pickedPoint = curLabelPoints[pickedType];
			let routeText = '';
			if (agree && curState.lookahead) {
				const points = curVisible.reduce((result, type) => {
					const matches = counts[type] > 1
						? (cachedSingleMatches && curVisible.length === 1 ? cachedSingleMatches : thisScript.findMultiColorEx(`六道茨木_节点_${type}`))
						: [curLabelPoints[type]];
					for (const point of matches) result.push({ type, point });
					return result;
				}, [] as { type: string; point: { x: number; y: number } }[]).sort((a, b) => a.point.x - b.point.x);
				if (points.length === curState.reachable.length && points.every((match, i) => match.type === curState.reachable[i].type)) {
					const current = points.findIndex(match => match.type === pickedType && match.point.x === pickedPoint.x);
					const baseline = current >= 0 ? current : points.findIndex(match => match.type === pickedType);
					let target = pickD6CIRouteIndex(curState, baseline);
					if (g.d6ciCurrentBegin > 0) {
						const override = pickD6CIRouteOverride(curState, g.d6ciQuenlianCount || 0);
						if (override) target = override.targetIndex;
					}
					if (target !== baseline) {
						pickedType = points[target].type;
						pickedPoint = points[target].point;
					}
					routeText = curState.lookahead.map(next => next.join('/')).join('|');
				}
			}
			return { counts, visibleCovered, agree, pickedType, pickedPoint, routeText };
		};

		const verifyStableLabel = (
			scanOrder: string[],
			labelType: string,
			labelPoint: { x: number; y: number },
			state: D6CIMapState | null,
			labelsAgree: boolean,
			maySummon: boolean,
			routeText: string,
			visibleTypes: string[],
			mapSource: string,
			verifyStability: boolean,
		): { type: string; point: { x: number; y: number }; visibleTypes: string[]; route: string; mapSource: string } | null => {
			// 回图窗口外直接点击，恢复 v22 的快速路径；窗口内才做跨帧位置校验。
			if (!verifyStability) {
				return { type: labelType, point: labelPoint, visibleTypes, route: routeText, mapSource };
			}
			const key = `六道茨木_节点_${labelType}`;
			const uniqueByMap = !!(state && state.reachable.filter(n => n.type === labelType).length === 1);
			const previous = uniqueByMap ? null : thisScript.findMultiColorEx(key).slice().sort((a, b) => a.x - b.x);
			const targetIdx = previous
				? previous.findIndex(pt => Math.abs(pt.x - labelPoint.x) <= 2 && Math.abs(pt.y - labelPoint.y) <= 2)
				: -1;
			thisScript.keepScreen();
			let nextSource = detectMapSource();
			if (!nextSource) return null;

			const radius = D6I_MAP_LABEL_VERIFY_RADIUS;
			let refreshed: { x: number; y: number } | null = null;
			let prevUniquePt = labelPoint;
			let prevFramePoints: { x: number; y: number }[] | null = null;
			if (uniqueByMap) {
				const pt = thisScript.findMultiColor(key, undefined, false, true);
				if (pt && Math.abs(pt.x - prevUniquePt.x) <= radius && Math.abs(pt.y - prevUniquePt.y) <= radius) {
					refreshed = pt;
				} else if (pt) {
					prevUniquePt = pt;
				}
			} else {
				const current = thisScript.findMultiColorEx(key).slice().sort((a, b) => a.x - b.x);
				prevFramePoints = current;
				refreshed = current.find(pt => Math.abs(pt.x - labelPoint.x) <= radius && Math.abs(pt.y - labelPoint.y) <= radius) || null;
			}

			let settleTries = 0;
			for (let retry = 1; !refreshed && retry <= D6I_MAP_LABEL_SHIFT_RETRIES; retry++) {
				sleep(D6I_MAP_LABEL_SHIFT_POLL_MS);
				thisScript.keepScreen();
				nextSource = detectMapSource();
				if (!nextSource) return null;
				if (uniqueByMap) {
					const pt = thisScript.findMultiColor(key, undefined, false, true);
					if (pt && Math.abs(pt.x - prevUniquePt.x) <= radius && Math.abs(pt.y - prevUniquePt.y) <= radius) {
						refreshed = pt;
					} else if (pt) {
						prevUniquePt = pt;
					}
				} else {
					const nextPoints = thisScript.findMultiColorEx(key).slice().sort((a, b) => a.x - b.x);
					if (previous && prevFramePoints && targetIdx >= 0
						&& prevFramePoints.length === previous.length
						&& nextPoints.length === prevFramePoints.length) {
						const prevPt = prevFramePoints[targetIdx];
						const nextPt = nextPoints[targetIdx];
						if (Math.abs(nextPt.x - prevPt.x) <= radius && Math.abs(nextPt.y - prevPt.y) <= radius) {
							refreshed = nextPt;
						}
					} else if (prevFramePoints && prevFramePoints.length === 1 && nextPoints.length === 1) {
						if (Math.abs(nextPoints[0].x - prevFramePoints[0].x) <= radius
							&& Math.abs(nextPoints[0].y - prevFramePoints[0].y) <= radius) {
							refreshed = nextPoints[0];
						}
					}
					prevFramePoints = nextPoints;
				}
				if (refreshed) {
					settleTries = retry;
					d6AnalysisLog('ci.map.label_settle', { type: labelType, tries: retry, x: refreshed.x, y: refreshed.y });
				}
			}
			if (!refreshed) {
				d6AnalysisLog('ci.map.label_shift', { type: labelType, x: labelPoint.x, y: labelPoint.y });
				return null;
			}

			let finalType = labelType;
			let finalPoint = refreshed;
			let finalVisible = visibleTypes;
			let finalRoute = routeText;
			if (settleTries > 0 || (state && !labelsAgree)) {
				const rescan = scanVisibleLabels(scanOrder);
				if (rescan.labelType) {
					finalVisible = rescan.visibleTypes;
					finalType = rescan.labelType;
					finalPoint = rescan.labelPoints[finalType];
					finalRoute = '';
					const evalState = (state && rescan.visibleTypes.every(t => state.reachable.some(n => n.type === t)))
						? state : readMapState(true, maySummon);
					if (evalState && evalState.reachable.length > 0) {
						const reEval = applyRouteFromState(evalState, rescan.visibleTypes, rescan.labelPoints, null);
						if (reEval.agree) {
							finalType = reEval.pickedType;
							finalPoint = reEval.pickedPoint;
							finalRoute = reEval.routeText;
						}
					}
				}
			}
			return { type: finalType, point: finalPoint, visibleTypes: finalVisible, route: finalRoute, mapSource: nextSource };
		};

		const handleMapNodes = (mapSource: string, preReadState?: D6CIMapState | null): boolean => {
			const retry = getMapRetry();
			let fallbackState: D6CIMapState | null = preReadState || null;

			// 离岛/选卡/开局技能后：先按来源等到镜头停稳，期间预读小地图；随后只在校验窗口内验标签。
			if (!preReadState && g.d6ciMapReturnAt > 0) {
				const returnAt = g.d6ciMapReturnAt;
				const returnSource = g.d6ciMapReturnSource;
				const returnMinMs = D6I_MAP_RETURN_MIN_MS_BY_SOURCE[returnSource] || D6I_MAP_RETURN_CLICK_MIN_MS;
				const readMinMs = D6I_MAP_RETURN_READ_MIN_MS_BY_SOURCE[returnSource] || Math.max(0, returnMinMs - 250);
				const waitStart = now();
				const readSleep = Math.max(0, returnAt + readMinMs - waitStart);
				if (readSleep > 0) {
					sleep(readSleep);
					thisScript.keepScreen();
					mapSource = detectMapSource();
				}
				if (!mapSource) {
					if (now() - returnAt > returnMinMs + D6I_MAP_RETURN_NULL_GRACE_MS) {
						g.d6ciMapReturnAt = 0;
						g.d6ciMapReturnSource = '';
					}
					return false;
				}
				// 只在“还有镜头等待时间”时预读，避免晚回图时白读一张小地图。
				const preReadBeforeClick = Math.max(0, returnAt + returnMinMs - now());
				let preState: D6CIMapState | null = null;
				if (readSleep > 0 || preReadBeforeClick > 0) {
					preState = readMapState(true, true);
				}
				const clickSleep = Math.max(0, returnAt + returnMinMs - now());
				if (clickSleep > 0) sleep(clickSleep);
				thisScript.keepScreen();
				mapSource = detectMapSource();
				if (!mapSource) {
					if (now() - returnAt > returnMinMs + D6I_MAP_RETURN_NULL_GRACE_MS) {
						g.d6ciMapReturnAt = 0;
						g.d6ciMapReturnSource = '';
					}
					return false;
				}
				if (preState && preState.reachable.length > 0) fallbackState = preState;
				d6AnalysisLog('ci.map.return_wait', {
					from: returnSource,
					age: waitStart - returnAt,
					readSleep,
					clickSleep,
					source: mapSource,
				});
				g.d6ciMapReturnAt = 0;
				g.d6ciMapReturnSource = '';
				g.d6ciMapVerifyUntil = now() + D6I_MAP_LABEL_VERIFY_WINDOW_MS;
			}

			// 刚回图且已预读到新行时跳过点击冷却，避免冷却把标签校验窗口耗掉（v22 同策略）。
			if (!preReadState && !fallbackState
				&& retry.lastClickAt > 0 && now() - retry.lastClickAt < D6I_MAP_CLICK_COOLDOWN_MS) {
				return false;
			}
			const summonOnlyNingxi = retry.huanxiUsedRow;
			let fallbackReason = 'label_miss';

			if (retry.labelStreak >= D6I_LABEL_RETRY_BEFORE_FALLBACK) {
				log('标签连续点击未生效，改用小地图兜底');
				d6AnalysisLog('ci.map.label_fallback', { streak: retry.labelStreak, source: mapSource });
				fallbackReason = 'streak';
				retry.labelStreak = 0;
				g.d6ciMapRetry = retry;
			} else {
				const frameAScanAt = now();
				const scanOrder = summonOnlyNingxi ? ['宁息'] : D6I_MAP_ORDER;
				const { visibleTypes, labelPoints, labelType: initType } = scanVisibleLabels(scanOrder);
				if (initType) {
					let labelType = initType;
					let labelPoint = labelPoints[labelType];
					let route = '';
					const allBattleLabels = visibleTypes.length === 1 && labelType === '鏖战';
					const maySummon = !summonOnlyNingxi && !labelPoints.宁息 && canTryHuanxi();
					// 回图预读的小地图行若覆盖不了当前 3D 标签（镜头停稳前读到旧行），当场重读自愈。
					if (fallbackState && fallbackState.reachable.length > 0
						&& !visibleTypes.every(t => fallbackState.reachable.some(n => n.type === t))) {
						fallbackState = readMapState(true, maySummon);
					}
					const singleTypeMatches = !summonOnlyNingxi && !maySummon && !fallbackState && visibleTypes.length === 1
						? thisScript.findMultiColorEx(`六道茨木_节点_${labelType}`) : null;
					const state = summonOnlyNingxi
						? null
						: (fallbackState || (singleTypeMatches?.length === 1 ? null : readMapState(true, maySummon)));
					if (state) fallbackState = state;

					let labelsAgree = false;
					if (state && state.reachable.length > 0) {
						const routeEval = applyRouteFromState(state, visibleTypes, labelPoints, singleTypeMatches);
						labelsAgree = routeEval.agree;
						const huanxiAvailable = maySummon && state.reachable.length < 4 && (state.lookahead || allBattleLabels);
						if (huanxiAvailable && routeEval.visibleCovered && tryHuanxi(state)) return true;
						if (routeEval.agree) {
							labelType = routeEval.pickedType;
							labelPoint = routeEval.pickedPoint;
							route = routeEval.routeText;
						}
					}

					if (!summonOnlyNingxi || labelType === '宁息') {
						const verifyStability = g.d6ciMapVerifyUntil > now();
						const stable = verifyStableLabel(
							scanOrder, labelType, labelPoint, state, labelsAgree, maySummon, route, visibleTypes,
							mapSource, verifyStability,
						);
						if (!stable) return true;
						const scanMs = debugMode ? now() - frameAScanAt : 0;
						return clickMapLabelPoint(stable.type, stable.point, stable.mapSource, scanMs, stable.visibleTypes, stable.route);
					}
				}
			}

			const state = fallbackState || readMapState(!summonOnlyNingxi, !summonOnlyNingxi && canTryHuanxi());
			if (!state) {
				const dbg = getDebug();
				dbg.nullStreak++;
				const nullNow = now();
				if (nullNow - dbg.lastNullLogAt >= D6I_MAP_NULL_LOG_COOLDOWN_MS) {
					dbg.lastNullLogAt = nullNow;
					d6AnalysisLog('ci.map.null', { streak: dbg.nullStreak, source: mapSource, fallback: fallbackReason });
				}
				if (dbg.nullStreak >= 2) saveDebugShot('map_null', { streak: dbg.nullStreak, source: mapSource });
				return false;
			}
			const dbg = getDebug();
			dbg.nullStreak = 0;

			const unknownNodes = state.nodes.filter(n => n.type === 'unknown');
			if (unknownNodes.length > 0) {
				const unknownNow = now();
				const nodeLogText = state.nodes.map(n => `${d6MapColName(n.col)}${n.type}:${n.score.toFixed(2)}`).join('|');
				if (g.d6ciUnknownAt === 0) {
					g.d6ciUnknownAt = unknownNow;
					dbg.unknownDiagLogged = false;
				} else if (g.d6ciUnknownAt > 0) {
					const unknownDuration = unknownNow - g.d6ciUnknownAt;
					if (!dbg.unknownDiagLogged && unknownDuration >= D6I_UNKNOWN_DIAG_MS) {
						dbg.unknownDiagLogged = true;
						d6AnalysisLog('ci.map.unknown_seen', { duration: unknownDuration, nodes: nodeLogText });
						saveDebugShot('map_unknown', { duration: unknownDuration, nodes: nodeLogText });
					}
					if (unknownDuration >= D6I_UNKNOWN_NOTIFY_MS) {
						g.d6ciUnknownAt = -1;
						const nodeText = state.nodes.map(n => `${d6MapColName(n.col)}${n.type}(ncc${n.score.toFixed(2)})`).join(' | ');
						log(`出现未知岛屿，暂停点击主地图；持续${unknownDuration}ms 节点: ${nodeText}`);
						d6AnalysisLog('ci.map.unknown', { duration: unknownDuration, nodes: nodeLogText });
						thisScript.myToast('六道茨木：小地图出现未知岛屿，暂不点击主地图', 3000);
					}
				}
				return false;
			}
			g.d6ciUnknownAt = 0;
			dbg.unknownDiagLogged = false;

			if (state.reachable.length === 0) return false;
			if (!summonOnlyNingxi && canTryHuanxi() && tryHuanxi(state)) return true;

			const priorities = summonOnlyNingxi ? { ...D6I_MAP_PRIORITY, 宁息: D6I_MAP_ORDER.length + 1 } : D6I_MAP_PRIORITY;
			const baseChoice = pickD6CIMapChoice(state, priorities);
			if (!baseChoice) {
				log('小地图未能选择目标节点（pickD6CIMapChoice 返回 null）');
				return false;
			}
			let routedIndex = !summonOnlyNingxi && state.lookahead
				? pickD6CIRouteIndex(state, baseChoice.index)
				: baseChoice.index;
			if (!summonOnlyNingxi && state.lookahead && g.d6ciCurrentBegin > 0) {
				const override = pickD6CIRouteOverride(state, g.d6ciQuenlianCount || 0);
				if (override) routedIndex = override.targetIndex;
			}
			const choice = (routedIndex !== baseChoice.index && pickD6CIMapChoiceByIndex(state, routedIndex)) || baseChoice;

			const slotIndex = d6MapSlotIndex(choice.slot);
			const slotOp = thisOperator[OP.MAP_SLOTS];
			const slotOper = slotOp && slotOp.oper ? slotOp.oper[slotIndex] : null;

			const sig = `${choice.count}:${state.reachable.map(n => n.type).join('/')}:${choice.slot}`;
			if (sig !== retry.sig) {
				retry.sig = sig;
				retry.attempt = 0;
			}
			const candidates = D6I_SLOT_CANDIDATES[choice.slot];
			let clickOper: number[][];
			let clickSource = '';
			if (candidates && candidates.length > 0) {
				const idx = retry.attempt % candidates.length;
				const pt = candidates[idx];
				const screenPoint = thisScript.helperBridge.helper.GetPoint(pt[0], pt[1], center);
				clickOper = [[
					screenPoint.x - 2,
					screenPoint.y - 2,
					screenPoint.x + 2,
					screenPoint.y + 2,
					260,
				]];
				clickSource = `候选${idx + 1}/${candidates.length}(${pt[0]},${pt[1]})`;
			} else if (slotOper) {
				clickOper = [slotOper];
				clickSource = '固定槽位';
			} else {
				log(`主地图选择位 ${choice.slot}（下标${slotIndex}）未配置`);
				return false;
			}

			const nodesSummary = state.reachable.map(n => n.type).join('/');
			const scoresSummary = state.reachable.map(n => `${n.type}:${n.score.toFixed(2)}`).join('|');
			if (retry.attempt === 0) {
				saveDebugShot(fallbackReason === 'streak' ? 'label_fallback' : 'label_miss', {
					nodes: nodesSummary,
					target: choice.target.type,
					slot: choice.slot,
				});
			}

			thisScript.regionClick(clickOper);
			retry.attempt++;
			retry.labelStreak = 0;
			retry.lastClickAt = now();
			g.d6ciMapRetry = retry;
			log(`点击 ${choice.target.type}@${d6MapColName(choice.target.col)}，选择位=${choice.slot}(${choice.index + 1}/${choice.count})，方式=${clickSource}`);
			d6AnalysisLog('ci.map.click', {
				nodes: nodesSummary,
				scores: scoresSummary,
				target: choice.target.type,
				slot: choice.slot,
				clickSource,
				attempt: retry.attempt,
				fallback: fallbackReason,
				source: mapSource,
			});
			return true;
		};

		const handleHuanxiPending = (): boolean => {
			const pending = g.d6ciHuanxi;
			if (!pending) return false;
			const time = now();
			const externalFuncStamp = thisScript.lastFunc && thisScript.lastFunc !== D6I_ID && thisScript.lastFuncDateTime
				? thisScript.lastFuncDateTime.getTime()
				: 0;
			if (externalFuncStamp > pending.lastExternalAt) {
				pending.lastExternalAt = externalFuncStamp;
				const extended = Math.min(pending.startedAt + D6I_HUANXI_MAX_WAIT_MS, time + D6I_HUANXI_TIMEOUT_MS);
				if (extended > pending.deadlineAt) {
					pending.deadlineAt = extended;
					d6AnalysisLog('ci.huanxi.extend', {
						byFunc: thisScript.lastFunc,
						elapsed: time - pending.startedAt,
						deadlineIn: extended - time,
					});
				}
			}

			const { dialog, genericDialog, clicked } = tryConfirmHuanxiDialog(pending);
			if (clicked || dialog || genericDialog) return true;

			const mapSource = detectMapSource();
			if (!mapSource) {
				if (time < pending.deadlineAt) return false;
				g.d6ciHuanxi = null;
				thisScript.myToast('六道茨木：唤息后未回到地图，请检查当前界面');
				thisScript.rerun('__停止脚本__');
				return true;
			}

			const ningxiKey = '六道茨木_节点_宁息';
			if (pending.confirmAt > 0) {
				const unlockAt = pending.confirmAt + D6I_HUANXI_LABEL_MIN_CONFIRM_MS;
				if (time >= unlockAt - 300 && thisScript.multiFindColors[ningxiKey]) {
					let pt = thisScript.findMultiColor(ningxiKey, undefined, false, true);
					if (pt) {
						const waitMs = Math.max(D6I_HUANXI_LABEL_STABLE_MS, unlockAt - now());
						sleep(waitMs);
						thisScript.keepScreen();
						let stableSource = detectMapSource();
						if (!stableSource) return false;
						let pt2 = thisScript.findMultiColor(ningxiKey, undefined, false, true);
						if (pt2 && (Math.abs(pt2.x - pt.x) > D6I_HUANXI_LABEL_RADIUS || Math.abs(pt2.y - pt.y) > D6I_HUANXI_LABEL_RADIUS)) {
							pt = pt2;
							sleep(D6I_HUANXI_LABEL_STABLE_MS);
							thisScript.keepScreen();
							stableSource = detectMapSource();
							if (!stableSource) return false;
							pt2 = thisScript.findMultiColor(ningxiKey, undefined, false, true);
						}
						if (pt2 && now() >= unlockAt
							&& Math.abs(pt2.x - pt.x) <= D6I_HUANXI_LABEL_RADIUS
							&& Math.abs(pt2.y - pt.y) <= D6I_HUANXI_LABEL_RADIUS) {
							d6AnalysisLog('ci.huanxi.ready', {
								before: pending.before,
								after: 'label:宁息',
								elapsed: now() - pending.startedAt,
								via: 'label',
							});
							g.d6ciHuanxi = null;
							return clickMapLabelPoint('宁息', pt2, stableSource, 0, ['宁息'], '');
						}
					}
				}
				if (time - pending.startedAt >= D6I_HUANXI_MAP_FALLBACK_MS && time >= unlockAt) {
					const state = readMapState(false, false);
					const row = state && mapRowSignature(state);
					if (row && row !== pending.before && state.reachable.some(node => node.type === '宁息')) {
						sleep(D6I_HUANXI_STABLE_MS);
						thisScript.keepScreen();
						const confirmSource = detectMapSource();
						const confirmState = confirmSource ? readMapState(false, false) : null;
						const confirmRow = confirmState && mapRowSignature(confirmState);
						if (confirmRow && confirmRow === row && confirmState.reachable.some(node => node.type === '宁息')) {
							d6AnalysisLog('ci.huanxi.ready', { before: pending.before, after: confirmRow, elapsed: now() - pending.startedAt, via: 'map' });
							g.d6ciHuanxi = null;
							return handleMapNodes(confirmSource, confirmState);
						}
					}
				}
			}

			if (time < pending.deadlineAt) return true;
			d6AnalysisLog('ci.huanxi.timeout', { before: pending.before, confirmed: pending.confirmAt > 0, map: !!mapSource });
			g.d6ciHuanxi = null;
			return handleMapNodes(mapSource);
		};

		const startRun = () => {
			if (g.d6ciCurrentBegin > 0) {
				const dbg = getDebug();
				if (!dbg.startRepeatIgnored) {
					dbg.startRepeatIgnored = true;
					d6AnalysisLog('ci.start.repeat_ignore', { times: g.d6ciTimes });
				}
				return;
			}
			const t = now();
			g.d6ciCurrentBegin = t;
			if (!g.d6ciBegin) g.d6ciBegin = t;
			g.d6ciTimes = (g.d6ciTimes || 0) + 1;
			g.d6ciBossStartTime = 0;
			g.d6ciUnknownAt = 0;
			g.d6ciMapRetry = null;
			g.d6ciMapReturnAt = 0;
			g.d6ciMapReturnSource = '';
			g.d6ciMapVerifyUntil = 0;
			g.d6ciQuenlianCount = 0;
			g.d6ciLastQuenlianAt = 0;
			g.d6ciHuanxi = null;
			g.d6ciDebug = null;
			d6PruneArtifacts();
			d6AnalysisSetRun(t, D6CI_LOGIC_VERSION);
			d6AnalysisLog('ci.run.start', { ver: D6CI_LOGIC_VERSION, times: g.d6ciTimes });
			log(`本局开始（第${g.d6ciTimes}局）`);
		};

		const announceRunStats = () => {
			if (!g.d6ciCurrentBegin) return;
			const currentBegin = g.d6ciCurrentBegin;
			g.d6ciCurrentBegin = 0;
			thisConf.overTimes = Math.floor(Number(thisConf.overTimes) || 0);
			const time = now();
			const currentCost = Math.floor((time - currentBegin) / 1000);
			d6AnalysisLog('ci.run.end', { result: 'clear', seconds: currentCost });
			const cost = ((time - (g.d6ciBegin || time)) / 1000 / 60).toFixed(2);
			const costAvg = Math.floor((time - (g.d6ciBegin || time)) / 1000 / (g.d6ciTimes || 1));
			let toLog = `通关次数: ${g.d6ciTimes || 0}次, 本次通关时间: ${currentCost}秒, 平均通关时间: ${costAvg}秒, 总通关时间: ${cost}分`;
			if (thisConf.overTimes && g.d6ciTimes >= thisConf.overTimes) {
				toLog = `[${thisScript.schemeHistory.map(item => item.schemeName).join('、')}]已够次数，请查看。` + toLog;
			}
			thisScript.myToast(toLog);
			if (thisConf.pushResult) {
				thisScript.doPush(thisScript, {
					text: toLog,
					before() {
						thisScript.myToast('正在上传数据');
					},
				});
				sleep(2000);
			}
		};

		const checkOverTimesSwitch = (): boolean => {
			thisConf.overTimes = Math.floor(Number(thisConf.overTimes) || 0);
			if (thisConf.overTimes && g.d6ciTimes > 0 && g.d6ciTimes >= thisConf.overTimes) {
				thisScript.rerun(thisConf.next_scheme);
				sleep(3000);
				return true;
			}
			return false;
		};

		const pollAfterCardPick = (): void => {
			const t0 = now();
			let lastPickAt = t0;
			let picks = 1;
			while (now() - t0 < D6I_CARD_POLL_TIMEOUT_MS) {
				sleep(D6I_CARD_POLL_MS);
				thisScript.keepScreen();
				if (leaveIslandOverlay([OP.NINGXI_SKIP, OP.REWARD_SKIP], '六道茨木_选卡后_回血', '宁息：关闭获得奖励/回血面板', 750, 'ningxi')) {
					d6AnalysisLog('ci.ningxi', { via: 'card_poll' });
					return;
				}
				if (detectMapSource() || detect(OP.BOSS_CHALLENGE, '六道茨木_选卡后_首领检测')) {
					return;
				}
				if (picks >= 4 || now() - lastPickAt < D6I_CARD_POLL_MIN_GAP_MS) continue;
				if (!detect(OP.CARD_FIXED_PICK, '六道茨木_选卡后_下一轮检测')) continue;
				const cardOp = thisOperator[OP.CARD_FIXED_PICK];
				if (!cardOp || !cardOp.oper || !cardOp.oper.length) return;
				thisScript.regionClick(cardOp.oper as any);
				markMapReturn('card');
				lastPickAt = now();
				picks++;
				log(`选卡：补点第${picks}轮万相之赐`);
				d6AnalysisLog('ci.card.pick_next', { n: picks });
			}
		};

		const tryBattleChallenge = (via?: string): boolean => {
			if (!detect(OP.BATTLE_CHALLENGE, '六道茨木_挑战检测')) return false;
			for (let attempt = 1; attempt <= 2; attempt++) {
				const lineupUnlocked = detect(OP.BATTLE_LINEUP_UNLOCKED, '六道茨木_锁定阵容_未锁')
					&& !detect(OP.BATTLE_LINEUP_LOCKED, '六道茨木_锁定阵容_已锁');
				if (!lineupUnlocked) break;
				if (oper([OP.BATTLE_LINEUP_UNLOCKED], '六道茨木_勾选锁定阵容')) {
					log(`战斗前勾选锁定阵容（第${attempt}次）`);
					d6AnalysisLog('ci.battle.lock_lineup', { retry: attempt });
					sleep(300);
					thisScript.keepScreen();
				}
			}
			if (oper([OP.BATTLE_CHALLENGE], '六道茨木_挑战')) {
				d6AnalysisLog('ci.battle.challenge', via ? { via } : {});
				return true;
			}
			return false;
		};

		const pollBattleChallenge = (): void => {
			const t0 = now();
			for (let first = true; first || now() - t0 < D6I_SELECT_CHALLENGE_TIMEOUT_MS; first = false) {
				if (!first) sleep(D6I_SELECT_CHALLENGE_POLL_MS);
				thisScript.keepScreen();
				if (tryBattleChallenge('select_poll')) return;
			}
		};

		const pollStartNext = (opIndex: number, name: string, onMatched: () => void, timeout = D6I_START_CHAIN_TIMEOUT_MS, pollMs = D6I_START_CHAIN_POLL_MS): boolean => {
			const t0 = now();
			while (now() - t0 < timeout) {
				sleep(pollMs);
				thisScript.keepScreen();
				if (oper([opIndex], name)) {
					onMatched();
					return true;
				}
			}
			return false;
		};

		const runStartDeployChain = (): void => {
			pollStartNext(OP.WEAPON_PICK, '六道茨木_法器-金刚杵', () => {
				d6AnalysisLog('ci.start.weapon', { via: 'start_poll' });
				pollStartNext(OP.INIT_SKILL, '六道茨木_初始技能-大妖威势', () => {
					markMapReturn('start_skill');
					d6AnalysisLog('ci.start.skill', { via: 'start_poll' });
					sleep(300);
				});
			});
		};

		const runStartConfirmChain = (): void => {
			pollStartNext(OP.START_DEPLOY, '六道茨木_上阵开启', () => {
				startRun();
				d6AnalysisLog('ci.start.deploy', { times: g.d6ciTimes, via: 'start_poll' });
				runStartDeployChain();
			});
		};

		const runStartEntryChain = (): void => {
			pollStartNext(OP.CONFIRM_SHIKIGAMI, '六道茨木_确定试炼式神', () => {
				g.d6ciCurrentBegin = 0;
				d6AnalysisLog('ci.start.confirm_shikigami', { via: 'start_poll' });
				runStartConfirmChain();
			}, D6I_START_ENTRY_TIMEOUT_MS, D6I_START_CHAIN_POLL_MS);
		};

		const checkIdleDiagnostic = (): void => {
			if (!g.d6ciCurrentBegin || !debugMode) return;
			const dbg = getDebug();
			const idleNow = now();
			const idleGap = idleNow - lastProgressTime;
			if (idleGap >= 10000 && idleNow - dbg.lastIdleAt >= 10000) {
				dbg.lastIdleAt = idleNow;
				const inBossGrace = dbg.lastBossAt > 0 && idleNow - dbg.lastBossAt < D6I_BOSS_IDLE_GRACE_MS;
				const bossHud = inBossGrace
					&& (detect(OP.BOSS_BATTLE_HUD, '六道茨木_首领战斗中')
						|| detect(OP.BOSS_BATTLE_HUD_GOLD, '六道茨木_首领战斗中_经典皮肤'));
				if (!bossHud) {
					d6AnalysisLog('ci.idle', { gap: idleGap, boss: dbg.bossClicks });
					if (!inBossGrace) saveDebugShot('idle', { gap: idleGap });
				}
			}
		};

		const finishStatsContinue = (via?: string): boolean => {
			g.d6ciBossStartTime = 0;
			announceRunStats();
			log('通关统计：点击空白处继续');
			d6AnalysisLog('ci.stats.continue', via ? { via } : {});
			if (checkOverTimesSwitch()) return true;
			pollStartNext(OP.START, '六道茨木_入口开启', () => {
				g.d6ciCurrentBegin = 0;
				d6AnalysisLog('ci.start.entry', { via: 'settle_poll' });
				runStartEntryChain();
			}, D6I_SETTLE_START_TIMEOUT_MS, D6I_SETTLE_POLL_MS);
			return true;
		};

		const handleSettleDone = (via?: string): void => {
			g.d6ciBossStartTime = 0;
			d6AnalysisLog('ci.settle.done', via ? { via } : {});
			announceRunStats();
			let statsHandled = false;
			pollStartNext(OP.STATS_CONTINUE, '六道茨木_统计-点击空白继续', () => {
				statsHandled = true;
				finishStatsContinue('settle_poll');
			}, D6I_SETTLE_STATS_TIMEOUT_MS, D6I_SETTLE_POLL_MS);
			if (!statsHandled) {
				checkOverTimesSwitch();
			}
		};

		// ===================== 五、识别链 =====================

		if (g.d6ciHuanxi) return handleHuanxiPending();

		// ---- 开局：入口开启 → 确定 → 上阵开启 → 法器 → 初始技能 ----
		if (oper([OP.START_DEPLOY], '六道茨木_上阵开启')) {
			startRun();
			d6AnalysisLog('ci.start.deploy', { times: g.d6ciTimes });
			runStartDeployChain();
			return true;
		}
		if (oper([OP.START], '六道茨木_入口开启')) {
			g.d6ciCurrentBegin = 0;
			d6AnalysisLog('ci.start.entry', {});
			runStartEntryChain();
			return true;
		}
		if (oper([OP.CONFIRM_SHIKIGAMI], '六道茨木_确定试炼式神')) {
			g.d6ciCurrentBegin = 0;
			d6AnalysisLog('ci.start.confirm_shikigami', {});
			runStartConfirmChain();
			return true;
		}
		if (oper([OP.WEAPON_PICK], '六道茨木_法器-金刚杵')) {
			d6AnalysisLog('ci.start.weapon', {});
			pollStartNext(OP.INIT_SKILL, '六道茨木_初始技能-大妖威势', () => {
				markMapReturn('start_skill');
				d6AnalysisLog('ci.start.skill', { via: 'start_poll' });
				sleep(300);
			});
			return true;
		}
		if (oper([OP.INIT_SKILL], '六道茨木_初始技能-大妖威势')) {
			markMapReturn('start_skill');
			d6AnalysisLog('ci.start.skill', {});
			sleep(300);
			return true;
		}

		// ---- 弹窗兜底 ----
		if (oper([OP.QUENLIAN_FIGHT_CANCEL], '六道茨木_淬炼战斗弹窗-取消')) {
			log('淬炼战斗确认弹窗：点取消');
			d6AnalysisLog('ci.quenlian.fight_cancel', {});
			return true;
		}
		if (oper([OP.NINGXI_ENTER_CONFIRM], '六道茨木_宁息余额不足-进入')) {
			d6AnalysisLog('ci.ningxi.enter_confirm', {});
			return true;
		}

		// ---- 宁息商店 / 宁息回血 / 神秘 / 淬炼退场 ----
		if (leaveIslandOverlay([OP.NINGXI_SHOP], '六道茨木_宁息商店-离开', '宁息商店：直接离开', 750, 'ningxi_shop')) {
			d6AnalysisLog('ci.ningxi.shop_exit', {});
			return true;
		}
		if (leaveIslandOverlay([OP.NINGXI_SKIP, OP.REWARD_SKIP], '六道茨木_宁息-点空白关闭', '宁息：关闭获得奖励/回血面板', 750, 'ningxi')) {
			d6AnalysisLog('ci.ningxi', {});
			return true;
		}
		if (leaveIslandOverlay([OP.MYSTERY_EXIT], '六道茨木_神秘-返回', '神秘之屿：直接返回', 500, 'mystery')) {
			d6AnalysisLog('ci.mystery.exit', {});
			return true;
		}
		if (leaveIslandOverlay([OP.QUENLIAN_EXIT], '六道茨木_淬炼-离开', '淬炼之屿：直接离开', 750, 'quenlian')) {
			const qNow = now();
			if (qNow - (g.d6ciLastQuenlianAt || 0) >= 10000) {
				g.d6ciQuenlianCount = (g.d6ciQuenlianCount || 0) + 1;
				g.d6ciLastQuenlianAt = qNow;
			}
			d6AnalysisLog('ci.quenlian.exit', { count: g.d6ciQuenlianCount });
			return true;
		}

		// ---- 主地图 ----
		const mapSource = detectMapSource();
		if (mapSource) {
			return handleMapNodes(mapSource);
		}

		// ---- 首领挑战 ----
		if (detect(OP.BOSS_CHALLENGE, '六道茨木_首领挑战检测')) {
			const dbg = getDebug();
			if (!g.d6ciBossStartTime) {
				g.d6ciBossStartTime = now();
				dbg.bossClicks = 0;
				log('进入首领挑战');
				d6AnalysisLog('ci.boss.enter', {});
			}
			if (now() - g.d6ciBossStartTime > D6I_BOSS_TIMEOUT_MS) {
				const msg = `首领挑战界面超过${Math.round(D6I_BOSS_TIMEOUT_MS / 1000)}秒未进入战斗，停止脚本`;
				log(msg);
				d6AnalysisLog('ci.boss.timeout', { elapsed: now() - g.d6ciBossStartTime, clicks: dbg.bossClicks });
				g.d6ciBossStartTime = 0;
				thisScript.myToast(msg);
				thisScript.rerun('__停止脚本__');
				return true;
			}
			if (oper([OP.BOSS_CHALLENGE], '六道茨木_首领挑战')) {
				dbg.bossClicks++;
				dbg.lastBossAt = now();
				d6AnalysisLog('ci.boss.click', { n: dbg.bossClicks });
			}
			return true;
		}
		g.d6ciBossStartTime = 0;

		// ---- 挑战 / 混沌宝匣 / 混沌精英 / 鏖战选怪 ----
		if (tryBattleChallenge()) return true;
		if (leaveIslandOverlay([OP.CHAOS_CHEST], '六道茨木_混沌_幸运宝匣-离开', '混沌宝匣：直接离开', 750, 'chaos_chest')) {
			d6AnalysisLog('ci.chaos.chest_exit', {});
			return true;
		}
		if (oper([OP.CHAOS_ELITE], '六道茨木_混沌_精英')) {
			d6AnalysisLog('ci.chaos.elite', {});
			pollBattleChallenge();
			return true;
		}
		if (oper([OP.BATTLE_SELECT_MONSTER], '六道茨木_鏖战_选择怪物')) {
			d6AnalysisLog('ci.battle.select_monster', {});
			pollBattleChallenge();
			return true;
		}

		// ---- 选卡界面：固定点第 4 张「万相之赐」----
		if (oper([OP.CARD_FIXED_PICK], '六道茨木_选卡-万相之赐')) {
			markMapReturn('card');
			log('选卡：固定点第4张万相之赐');
			d6AnalysisLog('ci.card.pick', {});
			pollAfterCardPick();
			return true;
		}

		// ---- 战斗失败 ----
		const recordBattleFail = (stage: string) => {
			if (!g.d6ciCurrentBegin) return;
			const seconds = Math.floor((now() - g.d6ciCurrentBegin) / 1000);
			g.d6ciBossStartTime = 0;
			g.d6ciCurrentBegin = 0;
			d6AnalysisLog('ci.battle.fail', { stage });
			d6AnalysisLog('ci.run.end', { result: 'boss_fail', stage, seconds });
			const msg = '首领战失败，脚本停止';
			log(msg);
			thisScript.myToast(msg);
			sleep(1500);
			thisScript.rerun('__停止脚本__');
		};
		if (oper([OP.BATTLE_FAIL_GIVEUP], '六道茨木_战斗失败_放弃前行')) {
			recordBattleFail('giveup');
			return true;
		}
		if (oper([OP.BATTLE_FAIL_CONFIRM], '六道茨木_战斗失败_确定放弃')) {
			recordBattleFail('confirm');
			return true;
		}

		// ---- 结算双倍掉落 / 获得奖励 / 通关统计 ----
		if (detect(OP.BLESSING_USE, '六道茨木_万相赐福_双倍掉落', D6_BLESSING_COLOR_SIMILAR)) {
			const blessing = thisOperator[OP.BLESSING_USE];
			if (blessing && blessing.oper && blessing.oper.length) {
				thisScript.regionClick(blessing.oper as any);
				log('战后双倍掉落弹窗命中，点击使用万相赐福');
				d6AnalysisLog('ci.blessing.double_use', {});
				const t0 = now();
				while (now() - t0 < D6I_BLESSING_SETTLE_TIMEOUT_MS) {
					sleep(D6I_SETTLE_POLL_MS);
					thisScript.keepScreen();
					if (oper([OP.SETTLE_DONE, OP.SETTLE_DONE_TALL], '六道茨木_结算_完成')) {
						handleSettleDone('blessing_poll');
						break;
					}
				}
				return true;
			}
		}

		if (oper([OP.SETTLE_DONE, OP.SETTLE_DONE_TALL], '六道茨木_结算_完成')) {
			handleSettleDone();
			return true;
		}

		if (oper([OP.STATS_CONTINUE], '六道茨木_统计-点击空白继续')) {
			return finishStatsContinue();
		}

		checkIdleDiagnostic();
		return false;
	}
}

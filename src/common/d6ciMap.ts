/**
 * 六道茨木地图识别（净佛刹）
 * ============================================================================
 * 六道茨木与 323_六道觉（孔雀国）**不是同一张地图**，但小地图的节点图标/绘制规则
 * 属于同一套六道之门 UI，因此这里复用 d6jueMap 的检测与模板，只把识别区域换成
 * 净佛刹的小地图区域（analyzeD6Map 已支持传入 region）。
 *
 * 区域来源：1280x720 实机截图（tools/d6ciLocal/images）与 adb 实时截图，
 * 小地图方框约 x1105~1265 / y15~225。
 *
 * 已知差异：
 * - 净佛刹只有 鏖战 / 混沌 / 宁息 / 神秘 / 淬炼 五类，没有「绽放」；
 *   d6jueMap 的模板里没有「淬炼」，该类型目前会判为 unknown（优先级按 0 处理）。
 * - 节点位置/行结构与孔雀国不同，但检测算法（金色像素聚类 + 亮/暗 + 顶部亮行 + NCC）
 *   是通用的；先用实机验证，若不匹配再补净佛刹自己的模板。
 *
 * TODO：
 *   1. 用实机截图验证 4 类模板在净佛刹的 NCC 分数；必要时截取净佛刹模板；
 *   2. 补「淬炼」图标模板；
 *   3. 若顶部亮行策略不适用（例如净佛刹会同时亮多行），改成按定位针取最近一行。
 * ============================================================================
 */

import {
	analyzeD6Map,
	pickD6MapChoice,
	warmUpD6Map,
	D6MapState,
	D6MapImageData,
	readD6MapIcons,
} from '@/common/d6jueMap';

/**
 * 主地图选择位。
 * 顺序与 324 的 OP.MAP_SLOTS 一一对应（沿用 323 的槽位命名）。
 */
export const D6CI_MAP_SLOTS = [
	'single',
	'two-left',
	'two-right',
	'three-left',
	'three-center',
	'three-right',
	'four-1',
	'four-2',
	'four-3',
	'four-4',
] as const;

export type D6CIMapSlot = typeof D6CI_MAP_SLOTS[number];

/** 小地图节点（可进入行） */
export interface D6CIMapNode {
	/** 节点类型名（需与 324 的优先级表/流程分支一致） */
	type: string;
	/** 行内序号：0=左，1=中，2=右 */
	col: number;
	/** 开发坐标下的图标中心 */
	x: number;
	y: number;
	/** 模板匹配相似度 */
	score: number;
	/** 是否亮色（可进入） */
	bright: boolean;
}

/** 一帧小地图的解析结果 */
export interface D6CIMapState {
	/** 当前行所有已识别节点 */
	nodes: D6CIMapNode[];
	/** 当前行可进入的亮色节点（从左到右） */
	reachable: D6CIMapNode[];
	/** 下一行的 y（用于行结构/指纹） */
	nextRowY: number;
	/** 定位针位置；未识别为 null */
	pin: { x: number; y: number } | null;
	/** 从左到右各亮节点的下一层可达类型。 */
	lookahead: string[][] | null;
	/** 下一层识别到的全部类型，包括普通分支无法到达的节点。 */
	nextRowTypes: string[] | null;
}

/** 主地图点击决策 */
export interface D6CIMapChoice {
	target: D6CIMapNode;
	/** 目标在 reachable 中的下标 */
	index: number;
	/** 本行可达节点数 */
	count: number;
	/** 对应的主地图固定选择位 */
	slot: D6CIMapSlot;
}

/**
 * 净佛刹小地图区域（1280x720 开发坐标，含边界）。
 * 依据实机截图：面板约 x1072~1268 / y14~226；左侧 2 节点行的左节点中心在 x≈1087，
 * 区域必须把 x≈1072 包进来，否则会漏掉左侧节点（曾用 1105 导致只识别到右边一个）。
 */
export const D6CI_MINIMAP_DEV_REGION = { x0: 1072, y0: 14, x1: 1268, y1: 226 } as const;

/**
 * 净佛刹的亮/暗阈值。
 * 孔雀国默认 150 会把净佛刹的淬炼节点（实测平均亮度约 145）当成暗节点滤掉，
 * 导致「只有单个淬炼节点」的行识别为 null、完全不点击。
 */
const D6CI_BRIGHT_MEAN_DEFAULT = 135;
const D6CI_BRIGHT_MEAN_MIN = 125;
const D6CI_BRIGHT_MEAN_MAX = 148;

/**
 * 解析一帧小地图。
 * 复用 d6jueMap 的金色像素聚类 + 亮/暗判定 + 顶部亮行 + NCC 模板分类。
 */
export function analyzeD6CIMap(image: D6MapImageData, withLookahead = false): D6CIMapState | null {
	const state = analyzeD6Map(image, {
		region: D6CI_MINIMAP_DEV_REGION,
		brightMeanDefault: D6CI_BRIGHT_MEAN_DEFAULT,
		brightMeanMin: D6CI_BRIGHT_MEAN_MIN,
		brightMeanMax: D6CI_BRIGHT_MEAN_MAX,
	});
	if (!state) return null;
	// 净佛刹没有「绽放」，d6jueMap 形状补判有时会把低分过渡帧/首领图标误判为绽放，这里统一转回 unknown。
	// 同时过滤极低分的 unknown 噪点（score < 0.25），避免把描边/光效/首领图标算成一个节点导致槽位错位。
	const normalized = state.nodes.map(n => (n.type === '绽放' ? { ...n, type: 'unknown' } : n));
	const kept = normalized.filter(n => !(n.type === 'unknown' && n.score < 0.25));
	if (kept.length === 0) return null;
	const nextRowY = Math.round(kept.reduce((sum, n) => sum + n.y, 0) / kept.length);
	const ahead = withLookahead ? analyzeD6CILookahead(image, kept) : null;
	return {
		nodes: kept,
		reachable: kept.slice(),
		nextRowY,
		pin: state.pin,
		lookahead: ahead ? ahead.routes : null,
		nextRowTypes: ahead ? ahead.nextRowTypes : null,
	};
}

/**
 * 选择本行要点击的目标并映射到主地图槽位。
 * 优先级未定义的类型按 0 处理；净佛刹的「淬炼」当前多为 unknown。
 */
export function pickD6CIMapChoice(
	state: D6CIMapState,
	priority: { [key: string]: number },
): D6CIMapChoice | null {
	const choice = pickD6MapChoice(state as unknown as D6MapState, priority);
	if (!choice) return null;
	return {
		target: choice.target as D6CIMapNode,
		index: choice.index,
		count: choice.count,
		slot: choice.slot as D6CIMapSlot,
	};
}

// v6/v8 实测从选岛到回图的典型耗时，混沌按宝匣和精英的样本比例估算。
export const D6CI_ISLAND_COST_MS: { [type: string]: number } = {
	神秘: 2900,
	宁息: 3800,
	淬炼: 4200,
	混沌: 6900,
	鏖战: 11400,
};

const D6CI_LOOKAHEAD_X = [1091, 1168, 1244];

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

/** 分别读取下一层节点和普通分支的连线。 */
function analyzeD6CILookahead(image: D6MapImageData, nodes: D6CIMapNode[]): {
	routes: string[][] | null;
	nextRowTypes: string[] | null;
} | null {
	if (nodes.length === 0 || nodes.length > 3) return null;
	const columnOf = (x: number) => D6CI_LOOKAHEAD_X.findIndex(col => Math.abs(col - x) <= 8);
	const columns = nodes.map(n => columnOf(n.x));
	if (columns.some((col, i) => col < 0 || (i > 0 && col <= columns[i - 1]))
		|| nodes.some(n => Math.abs(n.y - 138) > 7 || !D6CI_ISLAND_COST_MS[n.type] || n.score < 0.72)) return null;

	const links: number[][] = [];
	for (const col of columns) {
		const next: number[] = [];
		for (let j = 0; j < D6CI_LOOKAHEAD_X.length; j++) {
			const coverage = d6ciLineCoverage(image, D6CI_LOOKAHEAD_X[col], D6CI_LOOKAHEAD_X[j]);
			if (coverage >= 0.8) next.push(j);
			else if (coverage >= 0.35) return null;
		}
		if (next.length === 0) return null;
		links.push(next);
	}
	const icons = readD6MapIcons(image, D6CI_MINIMAP_DEV_REGION, D6CI_LOOKAHEAD_X.map(x => ({ x, y: 64 })));
	const types = icons.map(icon => icon.score >= 0.72 && D6CI_ISLAND_COST_MS[icon.type] ? icon.type : '');
	const nextRowTypes = types.filter(type => type);
	const routes = links.map(next => next.map(col => types[col] || ''));
	return {
		routes: routes.some(route => route.some(type => !type)) ? null : routes,
		nextRowTypes: nextRowTypes.length ? nextRowTypes : null,
	};
}

const D6CI_ROUTE_MIN_SAVING_MS = 1000;
// 净佛刹换图待实测，暂按六道觉约 2.5~3s 的上界估算。
const D6CI_HUANXI_REFRESH_MS = 3000;

function getD6CIRouteCosts(state: D6CIMapState): number[] | null {
	const { lookahead, reachable } = state;
	if (!lookahead || !reachable.length || lookahead.length !== reachable.length) return null;
	return reachable.map((node, i) => {
		const next = lookahead[i];
		return D6CI_ISLAND_COST_MS[node.type] + Math.min(...next.map(type => D6CI_ISLAND_COST_MS[type]));
	});
}

/** 两步路线至少省 1 秒才覆盖单步选择。 */
export function pickD6CIRouteIndex(state: D6CIMapState, currentIndex: number): number {
	const costs = getD6CIRouteCosts(state);
	if (!costs || currentIndex < 0 || currentIndex >= costs.length) return currentIndex;
	const best = costs.indexOf(Math.min(...costs));
	return costs[currentIndex] - costs[best] >= D6CI_ROUTE_MIN_SAVING_MS ? best : currentIndex;
}

/** 唤息宁息可接下一层任意节点。无法比较两步时，只在全鏖战行按单步估算。 */
export function planD6CIHuanxi(state: D6CIMapState): { normalMs: number; huanxiMs: number; nextType: string } | null {
	const { reachable, nextRowTypes } = state;
	// 召唤会追加一个节点。已有宁息时保留原路线，避免与召唤出的宁息混淆。
	if (!reachable.length || reachable.length >= 4
		|| reachable.some(node => node.type === '宁息' || !D6CI_ISLAND_COST_MS[node.type] || node.score < 0.72)) return null;

	const routeCosts = getD6CIRouteCosts(state);
	let normalMs = D6CI_ISLAND_COST_MS.鏖战;
	let huanxiMs = D6CI_HUANXI_REFRESH_MS + D6CI_ISLAND_COST_MS.宁息;
	let nextType = '';
	if (routeCosts && nextRowTypes && nextRowTypes.length) {
		nextType = nextRowTypes.reduce((best, type) => D6CI_ISLAND_COST_MS[type] < D6CI_ISLAND_COST_MS[best] ? type : best);
		normalMs = Math.min(...routeCosts);
		huanxiMs += D6CI_ISLAND_COST_MS[nextType];
	} else if (reachable.some(node => node.type !== '鏖战')) {
		return null;
	}
	return normalMs - huanxiMs >= D6CI_ROUTE_MIN_SAVING_MS ? { normalMs, huanxiMs, nextType } : null;
}

const D6CI_SLOTS_BY_COUNT: { [count: number]: readonly D6CIMapSlot[] } = {
	1: ['single'],
	2: ['two-left', 'two-right'],
	3: ['three-left', 'three-center', 'three-right'],
	4: ['four-1', 'four-2', 'four-3', 'four-4'],
};

/** 按指定下标构造主地图点击决策（用于两步选路或同类型多节点行精确映射槽位）。 */
export function pickD6CIMapChoiceByIndex(
	state: D6CIMapState,
	index: number,
): D6CIMapChoice | null {
	const count = state.reachable.length;
	const slots = D6CI_SLOTS_BY_COUNT[count];
	if (!slots || index < 0 || index >= count) return null;
	return {
		target: state.reachable[index],
		index,
		count,
		slot: slots[index],
	};
}

/** 槽位名 → 324 OP.MAP_SLOTS 的 oper 下标；-1 表示无对应点击区 */
export function d6ciMapSlotIndex(slot: D6CIMapSlot): number {
	return D6CI_MAP_SLOTS.indexOf(slot);
}

/** 日志用：行内序号名 */
export function d6ciMapColName(col: number): string {
	return ['左', '中', '右'][col] || `第${col + 1}位`;
}

/**
 * 预热地图识别。
 * 复用 d6jueMap 的合成图预热，把 NCC/聚类等函数的首次编译成本提前。
 */
export function warmUpD6CIMap(): void {
	warmUpD6Map();
}

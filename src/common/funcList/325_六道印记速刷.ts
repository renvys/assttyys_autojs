import { IFuncOrigin, IFuncOperatorOrigin, IFuncOperator } from '@/interface/IFunc';
import { Script } from '@/system/script';
import {
	analyzeD6Map,
	warmUpD6Map,
	bitmapToImageData,
	D6MapState,
	D6MinimapOptions,
	ImageDataLike,
} from '@/common/d6Tools';
import { d6AnalysisLog, d6AnalysisSetRun, isD6DebugMode } from '@/common/d6Debug';

// const normal = -1; //定义常量
const left = 0;
const center = 1;
const right = 2;
const D6_BLESSING_COLOR_SIMILAR = 88;

/**
 * 六道印记速刷（325）
 * ============================================================================
 * 目标：反复「开局 → 看第一层小地图 → 有可跳过事件就进一个 → 放弃挑战 → 重开」。
 *
 * 当前支持地图：
 * - 六道茨木（净佛刹）
 * - 六道觉（孔雀国）
 * - 香行域
 *
 * 第一层判定：
 * - 直接读右上小地图，`analyzeD6Map` 只返回“最上面一排亮色节点”，也就是当前可走的第一层；
 * - 只把「神秘 / 混沌」当作可跳过目标：
 *     · 神秘：仿造 / 转换面板，左上返回即可；
 *     · 混沌：宝匣右下「离开」；如果进去是「精英」则按需求直接放弃本局。
 * - 宁息 / 淬炼 / 绽放不作为目标：宁息/淬炼需要万相铃，本流程不消费货币；
 *   如后续确认它们也值得刷，在 D6M_TARGET_PRIORITY 里补类型即可。
 * - 第一层没有目标（全是鏖战或读不出节点）→ 直接放弃本局，重复循环。
 *
 * 与 323/324 的关系：
 * - 本功能独立完成开局链、主地图点选、事件跳过和放弃挑战，不需要把 323/324 放进同一方案；
 * - 只支持 1280x720 开发坐标；其它分辨率由 helperBridge 自动换算。
 *
 * 放弃挑战：
 * - 主地图左上返回 → 弹出「暂离 / 放弃挑战」；
 * - 点击菜单右侧「放弃试炼」图标；香行域先比色确认菜单已打开。
 *
 * 建议方案顺序：
 *   [690, 509, 510, 0, 1, 325, 2, 3, 24, 29, 503]
 * 本功能应排在 [2退出结算] 前。
 * ============================================================================
 */

// ===================== 一、可标定参数 =====================
const D6M_ID = 325;
const D6M_LOGIC_VERSION = 'mark-v20-round-pace';
// 三张图的常规流程约 12～13 次主要操作，均摊约 11 秒。失败补点沿用原等待。
const D6M_STEP_EXTRA_MS = 900;

// 小地图区域与亮/暗阈值：沿用 324 在净佛刹标定的值；实测孔雀国/香行域同一区域同样可用。
const D6M_MINIMAP_DEV_REGION = { x0: 1072, y0: 14, x1: 1268, y1: 226 } as const;
const D6M_BRIGHT_DEFAULT = 135;
const D6M_BRIGHT_MIN = 125;
const D6M_BRIGHT_MAX = 148;
const D6M_ANALYZE_OPTIONS: D6MinimapOptions = {
	region: D6M_MINIMAP_DEV_REGION,
	brightMeanDefault: D6M_BRIGHT_DEFAULT,
	brightMeanMin: D6M_BRIGHT_MIN,
	brightMeanMax: D6M_BRIGHT_MAX,
	minRefineScore: 0.45,
};

// 只认这两个类型为可跳过目标（优先级大者优先）。补类型即可扩展。
const D6M_TARGET_PRIORITY: { [type: string]: number } = {
	神秘: 3,
	混沌: 2,
};
// NCC 低于该分数不当作目标，避免把描边/光效误认成事件岛。
const D6M_MIN_TARGET_SCORE = 0.72;

// 点岛屿名称后等镜头进入事件岛的时间；超过后才允许补点/判定失败。
const D6M_NODE_ENTER_WAIT_MS = 2400;
// 点完节点后小地图行已变化（点击生效）时，给事件岛界面留的识别宽限；
// 宽限内出现神秘/混沌等界面就正常跳过，只有一直停在主地图才放弃。
const D6M_ROW_CHANGE_QUIT_GRACE_MS = 2000;
// 香行域试炼/上阵界面首次出现后，等动画播完再点，避免第一下点空要连点两次。
const D6M_ENTRY_SETTLE_MS = 1500;
// 同一节点最多点几次（每次换下一个候选点）。
const D6M_NODE_MAX_ATTEMPTS = 4;
// 小地图连续读不出节点多久后放弃本局。
const D6M_MAP_NULL_TIMEOUT_MS = 3000;
// 第一层行签名连续稳定多久才做决策，过滤开局/转场残帧。
const D6M_MAP_STABLE_MS = 260;
// 第一层有 unknown 且没有目标时，再多等一会重读（给 NCC 一次机会）。
const D6M_UNKNOWN_GRACE_MS = 2200;
// 点了节点后，既不在主地图也不认识任何事件岛，持续多久就用左上返回兜底。
const D6M_ISLAND_UNKNOWN_TIMEOUT_MS = 6000;
// 混沌标题比右下按钮先出现，等按钮渲染后再判定是不是精英。
const D6M_CHAOS_TITLE_GRACE_MS = 1600;
const D6M_CHEST_SIMILAR = 88;
const D6M_CHEST_RETRY_MS = 1100;
const D6M_CHEST_EXIT_TIMEOUT_MS = 6000;

// 放弃挑战流程（净佛刹/孔雀国/香行域共用同一套退出 UI，坐标已用 大号-1 实机标定）
// 主地图左上返回 → 「暂时离开 / 放弃试炼」→ 「是否放弃前行」确定
// → 「是否消耗万相赐福双倍掉落」使用 → 「获得奖励」点空白 → 「获得经验」点空白跳过
// → 「御神」返回 → 「六道之门」大厅点当前门 → 回到具体入口的「开启」。
const D6M_QUIT_MENU_SETTLE_MS = 500;
// 退出菜单从点左上返回到完全展开的动画宽限。
const D6M_QUIT_MENU_GRACE_MS = 1800;
const D6M_QUIT_CONFIRM_RETRY_MS = 3000;
// 放弃试炼最多点 3 次（首次 + 2 次补点）；再不出确认框就停止，避免在入口/大厅盲点到 9 次。
const D6M_QUIT_CONFIRM_MAX = 3;
// 未识别到弹窗不点；弹窗经识别持续可见时，按此间隔有限重试。
const D6M_QUIT_DOUBLE_RETRY_MS = 700;
const D6M_QUIT_DOUBLE_MAX = 2;
const D6M_QUIT_TIMEOUT_MS = 30000;
const D6M_OPENING_PICK_WINDOW_MS = 10000;
const D6M_DIALOG_DEV_ROI = { x0: 410, y0: 230, x1: 870, y1: 560 } as const;

// 同一段连续点击统计（结算面板若识别不到，至少不会无限点）
const D6M_SETTLE_CLICK_RESET_MS = 5000;
const D6M_SETTLE_CLICK_MAX = 8;

// 无有效进展看门狗
const D6M_STUCK_TIMEOUT_MS = 120000;

// 调试抓图节流（仅 DebugPlayer 生效）
const D6M_DEBUG_SHOT_COOLDOWN_MS = 6000;
const D6M_DEBUG_SHOT_MAX_PER_RUN = 8;

// ===================== 二、operator 状态索引 =====================
const OP = {
	HUANXI_GOLD: 0,
	HUANXI_GRAY: 1,
	TITLE_CI: 2,
	TITLE_JUE: 3,
	START_CI: 4,
	START_JUE: 5,
	CONFIRM_CI: 6,
	CONFIRM_JUE: 7,
	DEPLOY_CI: 8,
	DEPLOY_JUE: 9,
	WEAPON_CI: 10,
	DANCE_JUE: 11,
	SKILL_CI: 12,
	SKILL_JUE: 13,
	MYSTERY_CI: 14,
	MYSTERY_CONVERT_JUE: 15,
	MYSTERY_FORGE_JUE: 16,
	CHEST_CI: 17,
	CHEST_JUE: 18,
	ELITE_CI: 19,
	ELITE_JUE: 20,
	NingxiSkip: 21,
	NingxiShopCI: 22,
	NingxiShopJUE: 23,
	QuenlianExit: 24,
	BloomLeaveJUE: 25,
	BattleCI: 26,
	BattleJUE: 27,
	SETTLE_CI: 28,
	REWARD_JUE: 29,
	STATS_CI: 30,
	SETTLE_JUE: 31,
	DIALOG: 32,
	BACK: 33,
	ABANDON_REWARD: 34,
	ABANDON_EXP: 35,
	GOD: 36,
	HALL: 37,
	QUIT_OPTION: 38,
	PURCHASE_DIALOG: 39,
	TITLE_XIANG: 40,
	START_XIANG: 41,
	XIANG_ENTRY: 42,
	SKILL_XIANG: 43,
	MAP_XIANG: 44,
	STATS_XIANG: 45,
	QUIT_MENU: 46,
	CHEST_XIANG: 47,
	BLESSING_CI: 48,
	BLESSING_JUE: 49,
	BLESSING_XIANG: 50,
} as const;

// ===================== 三、槽位与点击点 =====================
const D6M_SLOT_NAMES = [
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
];

// 净佛刹主地图节点竖排名称候选点（与 324 的 D6I_SLOT_CANDIDATES 一致）。
const D6M_CI_SLOT_CANDIDATES: { [key: string]: number[][] } = {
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

// 孔雀国主地图固定选择位（与 323 的 D6_MAP_SLOT_DEV_RECTS 一致）。
const D6M_JUE_SLOT_RECTS: number[][] = [
	[645, 340, 695, 500], // single
	[384, 320, 424, 490], // two-left
	[885, 350, 940, 510], // two-right
	[265, 310, 320, 460], // three-left
	[710, 340, 765, 500], // three-center
	[1005, 320, 1065, 480], // three-right
	[190, 330, 240, 480], // four-1
	[450, 450, 505, 600], // four-2
	[870, 460, 925, 610], // four-3
	[1000, 360, 1060, 510], // four-4
];

interface D6MClickDist {
	cx: number;
	cy: number;
	sx: number;
	sy: number;
	xMin: number;
	xMax: number;
	yMin: number;
	yMax: number;
}

// 孔雀国主地图点击分布（与 323 的 D6_MAP_CLICK_DIST 一致）；null 的槽位用固定窄条。
const D6M_JUE_CLICK_DIST: Array<D6MClickDist | null> = [
	{ cx: 668, cy: 440, sx: 6, sy: 14, xMin: 645, xMax: 690, yMin: 410, yMax: 470 },
	{ cx: 392, cy: 447, sx: 5, sy: 16, xMin: 378, xMax: 410, yMin: 415, yMax: 475 },
	{ cx: 923, cy: 468, sx: 6, sy: 14, xMin: 908, xMax: 938, yMin: 426, yMax: 505 },
	{ cx: 293, cy: 328, sx: 5, sy: 18, xMin: 278, xMax: 312, yMin: 300, yMax: 360 },
	{ cx: 730, cy: 411, sx: 5, sy: 18, xMin: 715, xMax: 748, yMin: 385, yMax: 450 },
	{ cx: 1056, cy: 353, sx: 5, sy: 18, xMin: 1045, xMax: 1065, yMin: 320, yMax: 388 },
	null, // four-1
	{ cx: 476, cy: 473, sx: 6, sy: 18, xMin: 460, xMax: 495, yMin: 448, yMax: 518 },
	null, // four-3
	null, // four-4
];

// 开局两次三选一的三个点击区（随机选一个）。茨木法器/觉舞技、两张图的初始技能布局不同。
const D6M_OPENING_CARD_RECTS: { [kind: string]: number[][] } = {
	weapon: [
		[205, 600, 310, 645], // 左：金刚杵
		[575, 600, 680, 645], // 中：破邪弓
		[945, 600, 1050, 645], // 右：伏魔剑
	],
	dance: [
		[225, 610, 355, 638], // 左：力量强化
		[585, 610, 715, 638], // 中：技巧强化
		[945, 610, 1075, 638], // 右：魅力强化
	],
	skill: [
		[255, 548, 365, 598], // 左
		[575, 548, 685, 598], // 中
		[895, 548, 1010, 600], // 右
	],
};

function normalRandom(): number {
	let u = 0;
	let v = 0;
	while (u === 0) u = Math.random();
	while (v === 0) v = Math.random();
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function clamp(value: number, min: number, max: number): number {
	return value < min ? min : (value > max ? max : value);
}

interface D6MConfirmDialogInfo {
	cancelRect: [number, number, number, number];
	confirmRect: [number, number, number, number];
	checkboxState: 'unchecked' | 'checked' | 'none';
	checkboxCenter: [number, number] | null;
}

const isDialogBeige = (r: number, g: number, b: number): boolean => (
	r >= 180 && g >= 160 && b >= 135 && Math.abs(r - b) <= 60
);

const isDialogDarkCircle = (r: number, g: number, b: number): boolean => (
	r < 110 && g < 100 && b < 90 && Math.abs(r - b) <= 35
);

const isDialogTickLight = (r: number, g: number, b: number): boolean => (
	r >= 175 && g >= 160 && b >= 140
);

/**
 * 在标准/加高米色确认框内动态定位红色「取消」、金色「确定」按钮与上方「不再提醒」圆框，
 * 兼容常规高度（y≈411..465）及偏高的开局付费购买弹窗（y≈466..545）。
 */
export function analyzeConfirmDialogPixels(
	image: ImageDataLike,
	devRoi: { x0: number; y0: number; x1: number; y1: number } = D6M_DIALOG_DEV_ROI,
): D6MConfirmDialogInfo | null {
	const spanX = devRoi.x1 - devRoi.x0;
	const spanY = devRoi.y1 - devRoi.y0;
	if (!image || !image.width || !image.height || spanX <= 0 || spanY <= 0) return null;

	const pxDev = (devX: number, devY: number): [number, number, number] => {
		const bx = clamp(Math.round((devX - devRoi.x0) * image.width / spanX), 0, image.width - 1);
		const by = clamp(Math.round((devY - devRoi.y0) * image.height / spanY), 0, image.height - 1);
		const idx = (by * image.width + bx) * 4;
		return [image.data[idx], image.data[idx + 1], image.data[idx + 2]];
	};

	const rowHits: Array<{ y: number; rx1: number; rx2: number; gx1: number; gx2: number }> = [];
	for (let y = 405; y <= 545; y += 2) {
		let redCount = 0;
		let goldCount = 0;
		let rx1 = 9999;
		let rx2 = 0;
		let gx1 = 9999;
		let gx2 = 0;
		for (let x = 420; x <= 615; x += 4) {
			const [r, g, b] = pxDev(x, y);
			if (r >= 195 && g >= 70 && g <= 135 && b <= 115 && r - b >= 90) {
				redCount++;
				if (x < rx1) rx1 = x;
				if (x > rx2) rx2 = x;
			}
		}
		for (let x = 665; x <= 865; x += 4) {
			const [r, g, b] = pxDev(x, y);
			if (r >= 210 && g >= 145 && g <= 210 && b <= 125 && r - b >= 100 && g - b >= 45) {
				goldCount++;
				if (x < gx1) gx1 = x;
				if (x > gx2) gx2 = x;
			}
		}
		if (redCount >= 25 && goldCount >= 25 && isDialogBeige(...pxDev(640, y))) {
			rowHits.push({ y, rx1, rx2, gx1, gx2 });
		}
	}
	if (!rowHits.length) return null;

	let bestBand = [rowHits[0]];
	let curBand = [rowHits[0]];
	for (let i = 1; i < rowHits.length; i++) {
		if (rowHits[i].y - rowHits[i - 1].y <= 18) {
			curBand.push(rowHits[i]);
		} else {
			if (curBand.length > bestBand.length) bestBand = curBand;
			curBand = [rowHits[i]];
		}
	}
	if (curBand.length > bestBand.length) bestBand = curBand;
	if (bestBand.length < 10 || bestBand[bestBand.length - 1].y - bestBand[0].y < 20) return null;

	const btnY1 = bestBand[0].y;
	const btnY2 = bestBand[bestBand.length - 1].y;
	let beigeAbove = 0;
	for (const [bx, by] of [[460, btnY1 - 150], [799, btnY1 - 150], [520, btnY1 - 80], [760, btnY1 - 80]]) {
		if (by > devRoi.y0 + 5 && isDialogBeige(...pxDev(bx, by))) beigeAbove++;
	}
	if (beigeAbove < 3) return null;

	let rx1 = 9999;
	let rx2 = 0;
	let gx1 = 9999;
	let gx2 = 0;
	for (const row of bestBand) {
		if (row.rx1 < rx1) rx1 = row.rx1;
		if (row.rx2 > rx2) rx2 = row.rx2;
		if (row.gx1 < gx1) gx1 = row.gx1;
		if (row.gx2 > gx2) gx2 = row.gx2;
	}

	let bestUnchecked: { score: number; cx: number; cy: number } | null = null;
	let bestChecked: { score: number; cx: number; cy: number } | null = null;
	const cyMin = Math.max(devRoi.y0 + 20, btnY1 - 80);
	const cyMax = btnY1 - 22;
	for (let cy = cyMin; cy <= cyMax; cy += 2) {
		for (let cx = 418; cx <= 620; cx += 2) {
			if (!isDialogBeige(...pxDev(cx, cy - 18)) || !isDialogBeige(...pxDev(cx - 18, cy))) continue;
			let outerBeige = 0;
			let ring9 = 0;
			for (let a = 0; a < 24; a++) {
				const rad = a * Math.PI / 12;
				if (isDialogBeige(...pxDev(Math.round(cx + 18 * Math.cos(rad)), Math.round(cy + 18 * Math.sin(rad))))) outerBeige++;
				if (isDialogDarkCircle(...pxDev(Math.round(cx + 9 * Math.cos(rad)), Math.round(cy + 9 * Math.sin(rad))))) ring9++;
			}
			if (outerBeige < 20) continue;

			let innerDark = 0;
			let innerTick = 0;
			for (let dy = -3; dy <= 3; dy++) {
				for (let dx = -3; dx <= 3; dx++) {
					const [r, g, b] = pxDev(cx + dx, cy + dy);
					if (isDialogDarkCircle(r, g, b)) innerDark++;
					else if (isDialogTickLight(r, g, b)) innerTick++;
				}
			}
			if (innerDark >= 40 && ring9 >= 18) {
				const score = innerDark + ring9 + outerBeige;
				if (!bestUnchecked || score > bestUnchecked.score) bestUnchecked = { score, cx, cy };
				continue;
			}
			if (innerTick >= 15 && innerDark <= 12) {
				let annDark = 0;
				let topDark = 0;
				let botDark = 0;
				for (let dy = -13; dy <= 13; dy += 2) {
					for (let dx = -13; dx <= 13; dx += 2) {
						const d2 = dx * dx + dy * dy;
						if (d2 >= 25 && d2 <= 169 && isDialogDarkCircle(...pxDev(cx + dx, cy + dy))) {
							annDark++;
							if (dy <= -6) topDark++;
							if (dy >= 6) botDark++;
						}
					}
				}
				if (annDark >= 18 && topDark >= 7 && botDark >= 7) {
					const score = annDark + innerTick + outerBeige;
					if (!bestChecked || score > bestChecked.score) bestChecked = { score, cx, cy };
				}
			}
		}
	}

	const checkboxState: D6MConfirmDialogInfo['checkboxState'] = bestUnchecked
		? 'unchecked'
		: (bestChecked ? 'checked' : 'none');
	const checkboxCenter: [number, number] | null = bestUnchecked
		? [bestUnchecked.cx, bestUnchecked.cy]
		: (bestChecked ? [bestChecked.cx, bestChecked.cy] : null);
	return {
		cancelRect: [rx1 + 12, btnY1 + 6, rx2 - 12, btnY2 - 6],
		confirmRect: [gx1 + 12, btnY1 + 6, gx2 - 12, btnY2 - 6],
		checkboxState,
		checkboxCenter,
	};
}

// 运行期状态已收敛至 GlobalStore（thisScript.global.d6m*），确保停止重启时自动清空。

export class Func325 implements IFuncOrigin {
	id = D6M_ID;
	name = '六道印记速刷';
	desc = '六道之门·印记速刷（茨木/觉/香行域）；只进第一层神秘/混沌，无目标直接放弃挑战并重开；应排在[2退出结算]前';
	config = [{
		desc: '配置',
		config: [{
			name: 'overTimes',
			desc: '速刷局数，完成后自动切换方案，0表示一直刷',
			type: 'integer',
			default: '0',
		}, {
			name: 'next_scheme',
			desc: '下一个方案',
			type: 'scheme',
			default: '返回庭院',
		}],
	}];

	// ===================== 五、operator =====================
	operator: IFuncOperatorOrigin[] = [
		{ // 0 主地图「唤息」金色（只在主地图出现；净佛刹/孔雀国共用）
			desc: [1280, 720, [
				[right, 1188, 619, 0x58452e],
				[right, 1156, 601, 0x69522e],
				[right, 1134, 606, 0x735b31],
				[right, 1149, 591, 0x59452d],
			]],
			notForCnt: true,
		},
		{ // 1 主地图「唤息」灰色（万相铃不足时）
			desc: [1280, 720, [
				[right, 1188, 619, 0x484848],
				[right, 1156, 601, 0x555555],
				[right, 1134, 606, 0x5d5d5d],
				[right, 1149, 591, 0x484848],
			]],
			notForCnt: true,
		},
		{ // 2 净佛刹标题（324 取点，主地图/入口都稳定）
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
		{ // 3 孔雀国标题（多帧标定：地图/入口一致，且与净佛刹不互串）
			desc: [1280, 720, [
				[left, 107, 38, 0xcac8bf],
				[left, 148, 38, 0xcac8bf],
				[left, 108, 29, 0xc4c2b9],
				[left, 104, 44, 0xc9c8bf],
				[left, 141, 43, 0xc7c5bb],
				[left, 154, 50, 0xc1c0b6],
			]],
			notForCnt: true,
		},
		{ // 4 入口「开启」-净佛刹（324 OP.START）
			desc: [1280, 720, [
				[right, 1176, 659, 0x19282c],
				[right, 1148, 611, 0x2e3c37],
				[right, 1185, 614, 0xcac497],
				[right, 1196, 638, 0x415047],
				[right, 1206, 666, 0x97a796],
				[right, 1210, 588, 0x72623a],
			]],
			oper: [[right, 1280, 720, 1122, 578, 1235, 668, 700]],
		},
		{ // 5 入口「开启」-孔雀国（323 OP.START）
			desc: [1280, 720, [
				[right, 1100, 51, 0xf7e52c],
				[right, 1157, 605, 0x272727],
				[right, 1174, 646, 0xc2dee7],
				[right, 916, 650, 0xd2fbff],
				[left, 91, 631, 0xfb91b1],
			]],
			oper: [[right, 1280, 720, 1120, 600, 1210, 680, 800]],
		},
		{ // 6 试炼式神「确定」-净佛刹
			desc: [1280, 720, [
				[right, 1165, 608, 0x081c24],
				[right, 1225, 661, 0xd1d2c0],
				[right, 1135, 625, 0xcdd0bd],
				[right, 1182, 634, 0xa2bda3],
				[right, 1210, 636, 0xffe8a3],
				[right, 1147, 588, 0x989465],
			]],
			oper: [[right, 1280, 720, 1128, 590, 1240, 665, 500]],
		},
		{ // 7 试炼式神「确定」-孔雀国
			desc: [1280, 720, [
				[right, 1128, 577, 0x2c2c2c],
				[right, 1186, 477, 0xceffff],
				[right, 1170, 647, 0xc3dce6],
				[right, 1126, 644, 0x376a92],
				[right, 1233, 643, 0x425d82],
			]],
			oper: [[right, 1280, 720, 1130, 590, 1210, 660, 700]],
		},
		{ // 8 上阵页「开启」-净佛刹
			desc: [1280, 720, [
				[right, 1174, 636, 0xb0b8b0],
				[right, 1145, 618, 0xaaaaaa],
				[right, 1200, 635, 0x5c6655],
				[right, 1189, 611, 0xaea982],
				[right, 1209, 663, 0xbccdb3],
				[right, 1180, 663, 0x898989],
			]],
			oper: [[right, 1280, 720, 1125, 575, 1245, 665, 800]],
		},
		{ // 9 上阵页「开启」-孔雀国
			desc: [1280, 720, [
				[right, 1158, 576, 0x242424],
				[right, 1185, 478, 0xceffff],
				[right, 1184, 636, 0xc6e3eb],
				[right, 1240, 635, 0x476893],
				[right, 1156, 619, 0xcee4ec],
			]],
			oper: [[right, 1280, 720, 1140, 590, 1220, 660, 600]],
		},
		{ // 10 法器三选一-净佛刹（固定最左金刚杵）
			desc: [1280, 720, [
				[left, 280, 624, 0x514b3e],
				[left, 251, 624, 0x4f4731],
				[left, 208, 618, 0xb5a375],
				[left, 308, 599, 0x82765c],
				[left, 310, 639, 0x262221],
			]],
			oper: [[left, 1280, 720, 205, 600, 310, 645, 500]],
		},
		{ // 11 舞技三选一-孔雀国（固定最右）
			desc: [1280, 720, [
				[right, 1044, 378, 0x762a05],
				[right, 1051, 559, 0x246aa0],
				[right, 1011, 619, 0x173d6b],
				[right, 1123, 619, 0x85b3b7],
			]],
			oper: [[right, 1280, 720, 1000, 610, 1090, 635, 400]],
		},
		{ // 12 初始技能-净佛刹（固定最右大妖威势）
			desc: [1280, 720, [
				[center, 973, 575, 0xd6d2c2],
				[center, 947, 567, 0xf7f2df],
				[center, 935, 594, 0xd4cdad],
				[center, 1018, 592, 0xbcbc9e],
				[center, 991, 594, 0xfdf5db],
			]],
			oper: [[center, 1280, 720, 922, 556, 1035, 608, 500]],
		},
		{ // 13 初始技能-孔雀国（固定最右）
			desc: [1280, 720, [
				[left, 312, 186, 0xe0b8c1],
				[right, 645, 199, 0x317bde],
				[right, 960, 198, 0xba382d],
				[left, 184, 672, 0x204157],
			]],
			oper: [[center, 1280, 720, 900, 555, 1010, 590, 500]],
		},
		{ // 14 神秘之屿-净佛刹（左上返回）
			desc: [1280, 720, [
				[left, 161, 40, 0xd5dcdb],
				[left, 143, 59, 0xe2eae8],
				[left, 108, 59, 0xe5edec],
				[left, 189, 39, 0xcdd4d1],
				[left, 226, 61, 0xcfd7d4],
			]],
			oper: [[left, 1280, 720, 10, 20, 55, 70, 400]],
		},
		{ // 15 神秘之屿-孔雀国「技能转换」（左上返回）
			desc: [1280, 720, [
				[left, 122, 36, 0xf8f3e0],
				[left, 139, 35, 0xf8f3e0],
				[left, 122, 45, 0xf8f3e0],
				[left, 182, 671, 0x234862],
			]],
			oper: [[center, 1280, 720, 10, 20, 50, 65, 350]],
		},
		{ // 16 神秘之屿-孔雀国「背包仿造」（左上返回）
			desc: [1280, 720, [
				[right, 1185, 622, 0x958858],
				[right, 1221, 655, 0x968552],
				[right, 1221, 631, 0x2b2920],
				[right, 1171, 679, 0x1c1b1a],
				[right, 1148, 657, 0x101011],
			]],
			oper: [[center, 1280, 720, 10, 20, 50, 65, 350]],
		},
		{ // 17 混沌之屿-幸运宝匣-净佛刹（右下离开）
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
			oper: [[right, 1280, 720, 1165, 635, 1212, 700, 500]],
			retest: 200,
		},
		{ // 18 混沌之屿-幸运秘宝-孔雀国（右下离开）
			desc: [1280, 720, [
				[left, 128, 52, 0xf8f3e0],
				[left, 159, 51, 0xf8f3e0],
				[left, 184, 49, 0xf8f3e0],
				[left, 203, 43, 0xf8f3e0],
				[right, 1168, 633, 0x090704],
				[right, 1185, 675, 0xdbbf92],
				[right, 1200, 658, 0xead5b4],
			]],
			oper: [[center, 1280, 720, 1160, 635, 1200, 685, 1000]],
		},
		{ // 19 混沌之屿-精英-净佛刹（只识别，用于直接放弃本局）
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
			notForCnt: true,
		},
		{ // 20 混沌之屿-精英-孔雀国（只识别；宝匣会先被 18 拦掉）
			desc: [1280, 720, [
				[left, 148, 29, 0xf8f3e0],
				[left, 159, 51, 0xf8f3e0],
				[left, 186, 50, 0xf8f3e0],
				[left, 211, 38, 0xf7f2df],
				[left, 128, 52, 0xf8f3e0],
			]],
			notForCnt: true,
		},
		{ // 21 宁息回血面板-净佛刹（误点时点空白关闭）
			desc: [1280, 720, [
				[center, 513, 249, 0xdededd],
				[center, 756, 231, 0x3b3733],
				[center, 549, 238, 0xc6c4c2],
				[center, 649, 248, 0x4a433d],
				[center, 800, 248, 0xb4b4b2],
				[center, 487, 248, 0xdbdad9],
			]],
			oper: [[center, 1280, 720, 1000, 350, 1150, 480, 500]],
		},
		{ // 22 宁息商店-净佛刹（误点时右下离开）
			desc: [1280, 720, [
				[left, 161, 59, 0xdee6e4],
				[left, 189, 39, 0xcdd4d1],
				[left, 137, 59, 0xdbe3e0],
				[left, 226, 61, 0xd0d7d4],
				[left, 112, 32, 0x443e34],
				[right, 1206, 621, 0xf4e9d3],
				[right, 1232, 620, 0xf8edd8],
				[right, 1239, 631, 0xf3e2c8],
				[right, 1251, 676, 0x2c281f],
				[right, 1251, 688, 0x2d2a1f],
			]],
			oper: [[right, 1280, 720, 1202, 620, 1244, 662, 500]],
			retest: 200,
		},
		{ // 23 宁息商店-孔雀国（只用于误点后离开，不购买）
			desc: [1280, 720, [
				[right, 1227, 154, 0xc6dfd4],
				[right, 1227, 637, 0xe9d3b1],
				[right, 1227, 286, 0x2e4550],
				[left, 111, 45, 0x57616e],
				[right, 1228, 335, 0x3c5265],
			]],
			oper: [[right, 1280, 720, 1200, 610, 1245, 660, 500]],
		},
		{ // 24 淬炼之屿-净佛刹（误点时右下离开）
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
			oper: [[right, 1280, 720, 1196, 638, 1238, 680, 500]],
			retest: 250,
		},
		{ // 25 绽放之屿-孔雀国（误点时右下离开）
			desc: [1280, 720, [
				[right, 1201, 657, 0xecdaba],
				[right, 1180, 658, 0xe9d4b1],
				[right, 1183, 629, 0x0e0b08],
				[right, 1182, 688, 0x282016],
				[right, 1073, 693, 0x7f99b7],
			]],
			oper: [[center, 1280, 720, 1160, 635, 1205, 680, 1000]],
		},
		{ // 26 鏖战之屿-净佛刹（只识别，误入就返回地图）
			desc: [1280, 720, [
				[left, 153, 58, 0xdfe7e5],
				[left, 197, 57, 0xd2d9d7],
				[left, 177, 39, 0xcad1ce],
				[left, 232, 55, 0xb0b5b1],
				[left, 106, 49, 0xd2d8d5],
			]],
			notForCnt: true,
		},
		{ // 27 鏖战之屿-孔雀国（只识别，误入就返回地图）
			desc: [1280, 720, [
				[left, 120, 40, 0xf7f2df],
				[left, 116, 48, 0xf8f3e0],
				[left, 138, 41, 0xf8f3e0],
				[left, 150, 35, 0xf7f2df],
				[center, 440, 264, 0x355080],
				[right, 738, 415, 0x6976a0],
				[left, 250, 40, 0x573514],
			]],
			notForCnt: true,
		},
		{ // 28 获得奖励-净佛刹（点空白关闭）
			desc: [1280, 720, [
				[center, 622, 188, 0xc6aa67],
				[center, 737, 188, 0x8c6b3f],
				[center, 540, 182, 0xc8ac68],
				[center, 594, 180, 0xe2c97a],
				[center, 671, 180, 0xc7ab67],
				[center, 711, 183, 0xdec477],
				[center, 653, 182, 0xc9ae69],
			]],
			oper: [[center, 1280, 720, 1000, 560, 1160, 660, 500]],
		},
		{ // 29 获得奖励-孔雀国（点下方继续）
			desc: [1280, 720, [
				[center, 571, 165, 0xfce7a1],
				[center, 622, 146, 0xfbe392],
				[right, 672, 168, 0xffe8a6],
				[right, 720, 155, 0xfbe598],
				[right, 751, 159, 0xfbe69e],
			]],
			oper: [[center, 1280, 720, 388, 552, 897, 704, 500]],
		},
		{ // 30 通关统计-净佛刹（点空白继续）
			desc: [1280, 720, [
				[right, 1225, 679, 0xfafaea],
				[right, 1209, 654, 0xe4dfd1],
				[right, 1180, 659, 0xe9e0d2],
				[right, 1237, 694, 0x2b2517],
				[right, 1237, 638, 0x262013],
				[left, 130, 388, 0xcfd0d3],
				[left, 205, 385, 0xcecfd2],
			]],
			oper: [[center, 1280, 720, 850, 550, 1000, 650, 500]],
		},
		{ // 31 结算-孔雀国（323 OP28；点下方继续）
			desc: [1280, 720, [
				[right, 1195, 639, 0xd3c5ab],
				[right, 1208, 631, 0x2d2c2b],
				[right, 1183, 684, 0x928a7a],
				[right, 1190, 670, 0x3e3b31],
				[right, 1160, 667, 0x646159],
			]],
			oper: [[center, 1280, 720, 394, 617, 903, 699, 500]],
		},
		{ // 32 通用米色确认框（取消/确定）：只识别，按场景点左或右
			desc: '退出结算_取消确认框',
			notForCnt: true,
		},
		{ // 33 左上返回箭头（主地图放弃挑战 / 事件岛回地图共用）
			oper: [[left, 1280, 720, 8, 16, 72, 78, 550]],
		},
		{ // 34 放弃结算-「获得奖励」4件奖励面板（点面板外空白关闭，实机 大号-1 标定）
			desc: [1280, 720, [
				[center, 536, 216, 0xf1d984],
				[center, 597, 217, 0xf1d984],
				[center, 660, 217, 0xf1d984],
				[center, 724, 219, 0xf1d984],
			]],
			oper: [[center, 1280, 720, 980, 590, 1060, 680, 500]],
		},
		{ // 35 放弃结算-「获得经验 / 御神升级」页：点空白跳过，不进入御神详情
			desc: [1280, 720, [
				[center, 582, 116, 0xffeb9b],
				[center, 613, 130, 0xfeeda8],
				[center, 630, 114, 0xffee99],
				[center, 679, 122, 0xfeeda9],
				[center, 719, 118, 0xffeda8],
			]],
			// 点屏幕右上空白（避开「获得奖励」面板右上角，避免点到面板内容）
			oper: [[center, 1280, 720, 980, 120, 1080, 210, 500]],
		},
		{ // 36 「御神」详情页：金色灯笼返回按钮（点左上返回大厅）
			desc: [1280, 720, [
				[left, 40, 35, 0xffeebb],
				[left, 50, 40, 0xf5e5a6],
				[left, 60, 30, 0xe7cb89],
				[left, 30, 60, 0xc7a67a],
				[left, 50, 65, 0xb49266],
			]],
			oper: [[left, 1280, 720, 8, 16, 72, 78, 500]],
		},
		{ // 37 「六道之门」选择大厅：点当前门（孔雀国/净佛刹的竖幅）进入具体入口
			desc: [1280, 720, [
				[left, 110, 34, 0xf8f3e0],
				[left, 115, 31, 0xf8f3e0],
				[left, 145, 31, 0xf8f3e0],
				[left, 145, 43, 0xf8f3e0],
				[left, 180, 49, 0xf8f3e0],
				[left, 190, 49, 0xf8f3e0],
			]],
			oper: [[left, 1280, 720, 335, 130, 400, 350, 700]],
		},
		{ // 38 退出弹窗右侧「放弃试炼」图标（实机 大号-1：(733,345)，点图标比点文字稳）
			oper: [[center, 1280, 720, 705, 315, 760, 385, 700]],
		},
		{ // 39 保留槽位（维持 40~50 索引稳定）；开局购买弹窗改由 analyzeConfirmDialogPixels 动态定位按钮与勾选框
			desc: [1280, 720, [
				[center, 600, 470, 0xd9c5ae],
				[center, 700, 470, 0xd9c5ae],
				[center, 640, 500, 0xd9c5ae],
			]],
			notForCnt: true,
		},
		{ // 40 香行域标题（入口/主地图通用）
			desc: [1280, 720, [
				[left, 115, 28, 0xf8f3e0],
				[left, 155, 28, 0xf8f3e0],
				[left, 110, 34, 0xf8f3e0],
				[left, 170, 34, 0xf8f3e0],
				[left, 175, 49, 0xf8f3e0],
				[left, 190, 52, 0xf8f3e0],
			]],
			notForCnt: true,
		},
		{ // 41 香行域入口右下「开启」
			desc: [1280, 720, [
				[right, 1160, 595, 0xf3e0ab],
				[right, 1160, 610, 0xf9e5af],
				[right, 1145, 610, 0xf7e3ae],
				[right, 1175, 640, 0xefe0b1],
				[right, 1160, 625, 0xfbe7b1],
			]],
			oper: [[right, 1280, 720, 1122, 578, 1235, 668, 700]],
		},
		{ // 42 香行域 试炼「确定」/ 上阵「开启」共用右下按钮
			desc: [1280, 720, [
				[right, 1125, 640, 0xe1c488],
				[right, 1185, 612, 0x2a3c4b],
				[right, 1185, 672, 0x566976],
				[right, 1135, 660, 0xe3c98c],
			]],
			oper: [[right, 1280, 720, 1128, 595, 1245, 675, 600]],
		},
		{ // 43 香行域 初始三选一（暴风之主/崇天高云/风卷残云）
			desc: [1280, 720, [
				[center, 640, 100, 0x3c3e3c],
				[left, 120, 300, 0x373a38],
				[right, 1200, 620, 0x2e3431],
				[left, 310, 572, 0xf8f3e0],
			]],
			notForCnt: true,
		},
		{ // 44 香行域主地图（右下唤息图标/文字，仅识别）
			desc: [1280, 720, [
				[right, 1190, 623, 0xefefef],
				[right, 1225, 663, 0xf2eedb],
				[right, 1210, 690, 0xa9a598],
			]],
			notForCnt: true,
		},
		{ // 45 香行域结算统计（绿色分享印章 + 左侧击败统计白字）
			desc: [1280, 720, [
				[left, 130, 388, 0xcfd0d3],
				[left, 205, 385, 0xcecfd2],
				[right, 1160, 670, 0x80a098],
				[right, 1200, 660, 0xc8b7a1],
				[center, 600, 682, 0xa09a8c],
			]],
			oper: [[center, 1280, 720, 850, 550, 1000, 650, 500]],
		},
		{ // 46 香行域「暂时离开 / 放弃试炼」退出菜单（只识别，防止在非菜单界面盲点放弃试炼）
			// Script.desc 只比对超过三个的色点；用两枚居中图标的内部取色，避开文字边缘。
			desc: [1280, 720, [
				[center, 536, 348, 0xd3c09e],
				[center, 544, 340, 0x3f525f],
				[center, 729, 336, 0xdccfb5],
				[center, 747, 330, 0xded1b6],
				[center, 718, 328, 0x374b58],
			]],
			notForCnt: true,
		},
		{ // 47 香行域幸运宝匣：混沌标题 + 右下「离开」图标，避开宝箱动画
			desc: [1280, 720, [
				[left, 128, 52, 0xf8f3e0],
				[left, 159, 51, 0xf8f3e0],
				[left, 184, 49, 0xf8f3e0],
				[right, 1194, 603, 0x28323e],
				[right, 1178, 616, 0xeedeba],
				[right, 1180, 650, 0xcab68a],
				[right, 1215, 634, 0xdcccaa],
			]],
			oper: [[right, 1280, 720, 1175, 615, 1215, 655, 700]],
		}, { // 48 万相赐福双倍掉落弹窗（茨木/居中布局）
			desc: [1280, 720, [
				[center, 616, 336, 0x8b62a3],
				[center, 653, 336, 0x8d64a5],
				[center, 631, 349, 0x5a4273],
				[center, 662, 376, 0xf8e627],
				[center, 730, 444, 0xf3b25e],
			]],
			oper: [[center, 1280, 720, 674, 432, 786, 459, 700]],
			notForCnt: true,
		}, { // 49 万相赐福双倍掉落弹窗（觉/居中布局）
			desc: [1280, 720, [
				[center, 616, 336, 0x8b62a3],
				[center, 653, 336, 0x8d64a5],
				[center, 631, 349, 0x5a4273],
				[center, 662, 376, 0xf8e627],
				[center, 730, 444, 0xf3b25e],
			]],
			oper: [[center, 1280, 720, 674, 432, 786, 459, 700]],
			notForCnt: true,
		}, { // 50 万相赐福双倍掉落弹窗（香行域右偏布局）
			desc: [1280, 720, [
				[center, 621, 324, 0x8b62a3],
				[center, 658, 324, 0x8d64a5],
				[center, 636, 337, 0x5a4273],
				[center, 667, 364, 0xf8e627],
				[center, 737, 444, 0xf3b25e],
			]],
			oper: [[center, 1280, 720, 681, 432, 793, 459, 700]],
			notForCnt: true,
		},
	];
	// ===================== 六、主流程 =====================
	operatorFunc(thisScript: Script, thisOperator: IFuncOperator[]): boolean {
		const g = thisScript.global;
		if (!g.d6mWarmed) {
			g.d6mWarmed = true;
			warmUpD6Map(D6M_ANALYZE_OPTIONS);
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

		const now = () => new Date().getTime();
		const log = (msg: string) => console.log(`[d6mark] ${msg}`);
		const conf = thisScript.scheme.config['325'] || {};
		const debugMode = isD6DebugMode();
		const helper = thisScript.helperBridge.helper;

		const createRun = (entered = false) => ({
			beginAt: now(),
			lastActiveAt: now(),
			enteredTarget: entered,
			handledTarget: false,
			pendingQuit: false,
			abortReason: '',
			lastMapSig: '',
			openingPickAt: 0,
			nodeClick: null,
			rowChangedAt: 0,
			islandWaitSince: 0,
			chaosTitleSeenAt: 0,
			chestLeave: null,
			mapNullSince: 0,
			noTargetSince: 0,
			shotCount: 0,
			lastShotAt: 0,
			mapKindLogged: false,
			xiangFallbackLogged: false,
		});

		const ensureRun = (): NonNullable<typeof g.d6mRun> => {
			if (!g.d6mRun) {
				g.d6mRun = createRun();
				log('接管当前进行中的一局');
			}
			return g.d6mRun;
		};

		const touchActive = () => {
			if (g.d6mRun) g.d6mRun.lastActiveAt = now();
		};

		const saveDebugShot = (reason: string, extra?: { [key: string]: string | number | boolean }): void => {
			if (!debugMode) return;
			const run = ensureRun();
			const ts = now();
			if (run.shotCount >= D6M_DEBUG_SHOT_MAX_PER_RUN) return;
			if (run.lastShotAt > 0 && ts - run.lastShotAt < D6M_DEBUG_SHOT_COOLDOWN_MS) return;
			run.lastShotAt = ts;
			run.shotCount++;
			let shot: any = null;
			try {
				shot = images.captureScreen();
				const dir = context.getExternalFilesDir(null);
				if (shot && dir) {
					const filename = `d6mark_${reason}_${ts}.png`;
					images.save(shot, `${dir.getAbsolutePath()}/${filename}`);
					const payload: { [key: string]: string | number | boolean } = { reason, file: filename };
					if (extra) {
						for (const key in extra) {
							if (Object.prototype.hasOwnProperty.call(extra, key)) payload[key] = extra[key];
						}
					}
					d6AnalysisLog('mark.debug.shot', payload);
				}
			} catch (e) {
				// 调试抓图失败不影响主流程
			} finally {
				try {
					if (shot) shot.recycle();
				} catch (e) {
					// 忽略回收异常
				}
			}
		};

		const isReady = (item?: IFuncOperator): item is IFuncOperator => !!(item && item.desc && item.desc.length);

		const oper = (indexes: number[], name: string): boolean => {
			const operator = indexes.map(index => thisOperator[index]).filter(isReady);
			if (operator.length === 0) return false;
			const matched = !!thisScript.oper({ id: D6M_ID, name, operator }, 0);
			if (matched) {
				sleep(D6M_STEP_EXTRA_MS);
				touchActive();
			}
			return matched;
		};

		const detect = (index: number, name: string, similar?: number): boolean => {
			const item = thisOperator[index];
			if (!isReady(item)) return false;
			const config = thisScript.scheme.commonConfig;
			return thisScript.desc({ id: D6M_ID, name, operator: [item] }, similar === undefined ? config : { ...config, colorSimilar: similar });
		};

		const clickOperator = (index: number, paced = false): boolean => {
			const item = thisOperator[index];
			if (!item || !item.oper || !item.oper.length) return false;
			thisScript.regionClick(item.oper as any);
			if (paced) sleep(D6M_STEP_EXTRA_MS);
			touchActive();
			return true;
		};

		const clickDevRect = (x1: number, y1: number, x2: number, y2: number, afterSleep = 400): void => {
			const s = helper.GetPoint(x1, y1, center);
			const e = helper.GetPoint(x2, y2, center);
			thisScript.regionClick([[s.x, s.y, e.x, e.y, afterSleep]]);
			touchActive();
		};

		const clickBack = (paced = false): void => {
			clickOperator(OP.BACK, paced);
		};

		const clickDialogConfirm = (paced = false): void => {
			clickDevRect(680, 410, 840, 470, 300 + (paced ? D6M_STEP_EXTRA_MS : 0));
		};

		const detectDoubleBlessing = (): number => {
			const indexes = [OP.BLESSING_CI, OP.BLESSING_JUE, OP.BLESSING_XIANG];
			for (const index of indexes) {
				if (detect(index, '六道印记_双倍掉落弹窗', D6_BLESSING_COLOR_SIMILAR)) return index;
			}
			return -1;
		};

		const clickRandomOpeningCard = (kind: string): boolean => {
			const rects = D6M_OPENING_CARD_RECTS[kind];
			if (!rects || !rects.length) return false;
			const index = Math.floor(Math.random() * rects.length);
			const rect = rects[index];
			clickDevRect(rect[0], rect[1], rect[2], rect[3], 500 + D6M_STEP_EXTRA_MS);
			ensureRun().openingPickAt = now();
			log(`开局${kind}随机选第${index + 1}个`);
			d6AnalysisLog('mark.opening.pick', { kind, index: index + 1 });
			return true;
		};

		const waitEntrySettled = (opIndex: number, name: string): boolean => {
			const end = now() + D6M_ENTRY_SETTLE_MS;
			while (now() < end) {
				sleep(300);
				thisScript.keepScreen();
				if (!detect(opIndex, name)) return false;
			}
			return true;
		};

		const beginRun = () => {
			if (g.d6mRun) return g.d6mRun;
			const run = createRun();
			g.d6mRun = run;
			g.d6mQuit = null;
			g.d6mTimes = (g.d6mTimes || 0) + 1;
			if (!g.d6mBegin) g.d6mBegin = now();
			d6AnalysisSetRun(g.d6mTimes, D6M_LOGIC_VERSION);
			d6AnalysisLog('mark.run.start', { ver: D6M_LOGIC_VERSION, times: g.d6mTimes, map: g.d6mMapKind });
			log(`本局开始（第${g.d6mTimes}局）`);
			return run;
		};

		const completeRun = (reason: string): void => {
			const run = g.d6mRun;
			if (!run) return;
			const seconds = Math.floor((now() - run.beginAt) / 1000);
			d6AnalysisLog('mark.run.end', {
				result: run.handledTarget ? 'target' : 'abort',
				reason,
				seconds,
				times: g.d6mTimes,
				map: g.d6mMapKind,
				entered: run.enteredTarget,
			});
			log(`第${g.d6mTimes}局结束：${reason}，用时${seconds}秒${run.handledTarget ? '，已跳过事件岛' : ''}`);
			if (g.d6mTimes > 0 && g.d6mTimes % 10 === 0) {
				thisScript.myToast(`六道印记速刷：已完成${g.d6mTimes}局`);
			}
			g.d6mRun = null;
			g.d6mQuit = null;
		};

		// ---- 无有效进展看门狗 ----
		const lastFuncStamp = thisScript.lastFuncDateTime ? thisScript.lastFuncDateTime.getTime() : 0;
		const lastProgressTime = Math.max(g.d6mRun ? g.d6mRun.lastActiveAt : 0, lastFuncStamp);
		if (g.d6mRun && !g.d6mQuit && lastProgressTime > 0 && now() - lastProgressTime > D6M_STUCK_TIMEOUT_MS) {
			const msg = `本局超过${Math.round(D6M_STUCK_TIMEOUT_MS / 1000)}秒没有识别到任何进展，停止脚本`;
			log(msg);
			d6AnalysisLog('mark.stuck.timeout', { gap: now() - lastProgressTime });
			thisScript.myToast(msg);
			thisScript.rerun('__停止脚本__');
			return true;
		}

		// ---- 小地图读取 ----
		const readMapState = (): D6MapState | null => {
			try {
				const region = D6M_MINIMAP_DEV_REGION;
				const s = helper.GetPoint(region.x0, region.y0, right);
				const e = helper.GetPoint(region.x1, region.y1, right);
				if (s.x >= e.x || s.y >= e.y) return null;
				const bmp = helper.GetBitmap(s.x, s.y, e.x, e.y);
				if (!bmp) return null;
				try {
					return analyzeD6Map(bitmapToImageData(bmp), D6M_ANALYZE_OPTIONS);
				} finally {
					try {
						bmp.recycle();
					} catch (e) {
						// 忽略回收异常
					}
				}
			} catch (e) {
				log(`小地图识别异常: ${e}`);
				return null;
			}
		};

		const inspectConfirmDialog = (): D6MConfirmDialogInfo | null => {
			try {
				const s = helper.GetPoint(D6M_DIALOG_DEV_ROI.x0, D6M_DIALOG_DEV_ROI.y0, center);
				const e = helper.GetPoint(D6M_DIALOG_DEV_ROI.x1, D6M_DIALOG_DEV_ROI.y1, center);
				if (s.x >= e.x || s.y >= e.y) return null;
				const bmp = helper.GetBitmap(s.x, s.y, e.x, e.y);
				if (!bmp) return null;
				try {
					return analyzeConfirmDialogPixels(bitmapToImageData(bmp), D6M_DIALOG_DEV_ROI);
				} finally {
					try {
						bmp.recycle();
					} catch (e) {
						// 忽略回收异常
					}
				}
			} catch (e) {
				return null;
			}
		};

		const classifyOpeningDialogByOcr = (): '' | 'purchase' | 'non_purchase' => {
			try {
				if (!thisScript.getOcrDetector || !thisScript.getOcrDetector()) return '';
				const s = helper.GetPoint(420, 240, center);
				const e = helper.GetPoint(860, 540, center);
				const hits = thisScript.findText('.+', 0, [s.x, s.y, e.x, e.y], '包含') || [];
				const joined = hits.map(item => item.label || '').join('');
				if (!joined) return '';
				if (/购买|花费|不再|万相赐福|勾玉/.test(joined)) return 'purchase';
				if (/御魂|装配|放弃前行|重新挑战|战斗失败|离开/.test(joined)) return 'non_purchase';
			} catch (e) {
				// OCR 不可用时回退纯像素判定
			}
			return '';
		};

		const rowSig = (state: D6MapState): string => state.reachable.map(node => node.type).join('/');

		const detectMapKind = (): '' | 'ci' | 'jue' | 'xiang' => {
			if (detect(OP.TITLE_CI, '六道印记_净佛刹标题')) {
				g.d6mMapKind = 'ci';
			} else if (detect(OP.TITLE_JUE, '六道印记_孔雀国标题')) {
				g.d6mMapKind = 'jue';
			} else if (detect(OP.TITLE_XIANG, '六道印记_香行域标题')) {
				g.d6mMapKind = 'xiang';
			}
			if (!g.d6mMapKind && g.d6mRun && !g.d6mRun.mapKindLogged) {
				g.d6mRun.mapKindLogged = true;
				log('暂未识别到净佛刹/孔雀国/香行域标题，主地图点击先按净佛刹处理');
			}
			return g.d6mMapKind;
		};

		const pickSlotIndex = (count: number, index: number): number => {
			if (count === 1) return 0;
			if (count === 2) return 1 + index;
			if (count === 3) return 3 + index;
			if (count === 4) return 6 + index;
			return -1;
		};

		const pickJueDevPoint = (slotIndex: number): { x: number; y: number } => {
			const dist = D6M_JUE_CLICK_DIST[slotIndex];
			if (dist) {
				return {
					x: Math.round(clamp(dist.cx + normalRandom() * dist.sx, dist.xMin, dist.xMax)),
					y: Math.round(clamp(dist.cy + normalRandom() * dist.sy, dist.yMin, dist.yMax)),
				};
			}
			const rect = D6M_JUE_SLOT_RECTS[slotIndex] || [640, 400, 700, 500];
			const cx = (rect[0] + rect[2]) / 2;
			const cy = (rect[1] + rect[3]) / 2;
			return {
				x: Math.round(clamp(cx + normalRandom() * 6, rect[0] + 2, rect[2] - 2)),
				y: Math.round(clamp(cy + normalRandom() * 18, rect[1] + 2, rect[3] - 2)),
			};
		};

		const clickMapSlot = (slotIndex: number, attempt: number): { x: number; y: number } | null => {
			let dev: { x: number; y: number } | null = null;
			if (g.d6mMapKind === 'jue') {
				dev = pickJueDevPoint(slotIndex);
			} else {
				const name = D6M_SLOT_NAMES[slotIndex];
				const candidates = D6M_CI_SLOT_CANDIDATES[name];
				if (candidates && candidates.length) {
					const pt = candidates[attempt % candidates.length];
					dev = { x: pt[0], y: pt[1] };
				}
			}
			if (!dev) return null;
			const point = helper.GetPoint(dev.x, dev.y, center);
			thisScript.regionClick([[point.x - 2, point.y - 2, point.x + 2, point.y + 2, 300 + (attempt === 0 ? D6M_STEP_EXTRA_MS : 0)]]);
			touchActive();
			return dev;
		};

		const chooseTarget = (state: D6MapState): { index: number; type: string; score: number } | null => {
			if (!state.reachable.length || state.reachable.length > 4) return null;
			let best: { index: number; type: string; score: number; priority: number } | null = null;
			for (let i = 0; i < state.reachable.length; i++) {
				const node = state.reachable[i];
				const priority = D6M_TARGET_PRIORITY[node.type] || 0;
				if (!priority || node.score < D6M_MIN_TARGET_SCORE) continue;
				if (!best || priority > best.priority) {
					best = { index: i, type: node.type, score: node.score, priority };
				}
			}
			return best ? { index: best.index, type: best.type, score: best.score } : null;
		};

		const startQuit = (reason: string, menuOpen = false): boolean => {
			if (g.d6mQuit) return true;
			const run = ensureRun();
			run.pendingQuit = true;
			run.nodeClick = null;
			run.islandWaitSince = 0;
			run.rowChangedAt = 0;
			run.abortReason = run.abortReason || reason;
			g.d6mQuit = {
				stage: 'menu',
				stageAt: now(),
				optionClicked: false,
				optionClicks: 0,
				doubleAt: 0,
				doubleClicks: 0,
				lastDoubleAt: 0,
				settleClicks: 0,
				lastSettleAt: 0,
			};
			d6AnalysisLog('mark.quit.start', {
				reason: run.abortReason,
				row: run.lastMapSig,
				entered: run.enteredTarget,
				handled: run.handledTarget,
			});
			log(`放弃本局（${run.abortReason}）`);
			if (!menuOpen) clickBack(true);
			return true;
		};

		const markTargetHandled = (type: string, via: string): void => {
			const run = ensureRun();
			run.handledTarget = true;
			run.pendingQuit = true;
			run.abortReason = 'target_' + via;
			run.nodeClick = null;
			run.islandWaitSince = 0;
			run.rowChangedAt = 0;
			d6AnalysisLog('mark.island.skip', { type, via, row: run.lastMapSig });
			log(`跳过${type}（${via}），准备放弃本局`);
		};

		// ---- 主地图 ----
		const handleMap = (): boolean => {
			const run = ensureRun();
			const t = now();
			if (run.pendingQuit) return startQuit(run.abortReason || 'pending');

			if (run.rowChangedAt > 0) {
				if (t - run.rowChangedAt < D6M_ROW_CHANGE_QUIT_GRACE_MS) return true;
				run.rowChangedAt = 0;
				run.enteredTarget = true;
				return startQuit('row_changed');
			}

			if (run.nodeClick) {
				const gap = t - run.nodeClick.at;
				if (gap < D6M_NODE_ENTER_WAIT_MS) return true;
				const state = readMapState();
				if (state) {
					const sig = rowSig(state);
					if (sig !== run.nodeClick.rowSig) {
						const fromSig = run.nodeClick.rowSig;
						run.enteredTarget = true;
						run.nodeClick = null;
						run.islandWaitSince = 0;
						run.rowChangedAt = now();
						d6AnalysisLog('mark.map.row_changed', { from: fromSig, to: sig });
						log(`点击后地图行变化 ${fromSig} → ${sig}，等待事件岛界面`);
						return true;
					}
				}
				if (run.nodeClick.attempts >= D6M_NODE_MAX_ATTEMPTS) {
					run.nodeClick = null;
					run.rowChangedAt = 0;
					saveDebugShot('click_timeout', { retries: D6M_NODE_MAX_ATTEMPTS });
					return startQuit('click_timeout');
				}
				const dev = clickMapSlot(run.nodeClick.slotIndex, run.nodeClick.attempts);
				run.nodeClick.attempts++;
				run.nodeClick.at = now();
				log(`补点${run.nodeClick.type}（第${run.nodeClick.attempts}次）${dev ? `@${dev.x},${dev.y}` : ''}`);
				d6AnalysisLog('mark.map.retry', {
					type: run.nodeClick.type,
					attempt: run.nodeClick.attempts,
					dev: dev ? `${dev.x},${dev.y}` : '',
				});
				return true;
			}

			let state = readMapState();
			if (!state) {
				if (!run.mapNullSince) run.mapNullSince = now();
				if (t - run.mapNullSince >= D6M_MAP_NULL_TIMEOUT_MS) {
					run.mapNullSince = 0;
					saveDebugShot('map_unreadable');
					return startQuit('map_unreadable');
				}
				return true;
			}
			run.mapNullSince = 0;

			// 原地跨帧确认首行签名停稳，过滤开局/转场残帧。
			const sig = rowSig(state);
			sleep(D6M_MAP_STABLE_MS);
			thisScript.keepScreen();
			const state2 = readMapState();
			if (!state2 || rowSig(state2) !== sig) {
				return true;
			}
			state = state2;
			run.lastMapSig = sig;

			const target = chooseTarget(state);
			if (!target) {
				const hasUnknown = state.reachable.some(node => node.type === 'unknown');
				if (hasUnknown) {
					if (!run.noTargetSince) run.noTargetSince = now();
					if (now() - run.noTargetSince < D6M_UNKNOWN_GRACE_MS) return true;
				}
				d6AnalysisLog('mark.map.no_target', {
					row: sig,
					nodes: state.reachable.map(node => `${node.type}:${node.score.toFixed(2)}`).join('|'),
				});
				log(`第一层 ${sig || '(空)'} 没有可跳过节点，放弃本局`);
				return startQuit('no_target');
			}
			run.noTargetSince = 0;

			const slotIndex = pickSlotIndex(state.reachable.length, target.index);
			if (slotIndex < 0) return startQuit('slot_invalid');
			const dev = clickMapSlot(slotIndex, 0);
			if (!dev) return startQuit('slot_unmapped');

			run.enteredTarget = true;
			run.nodeClick = { at: now(), rowSig: sig, slotIndex, type: target.type, attempts: 1 };
			d6AnalysisLog('mark.map.click', {
				row: sig,
				type: target.type,
				score: Number(target.score.toFixed(3)),
				slot: D6M_SLOT_NAMES[slotIndex],
				dev: `${dev.x},${dev.y}`,
			});
			log(`第一层 ${sig} → 点${target.type}（${D6M_SLOT_NAMES[slotIndex]}）@${dev.x},${dev.y}`);
			return true;
		};

		// ---- 事件岛 ----
		const handleChest = (): boolean => {
			const chest = detect(OP.CHEST_XIANG, '六道印记_混沌宝匣_香行域', D6M_CHEST_SIMILAR) ? { index: OP.CHEST_XIANG, via: 'xiang' }
				: detect(OP.CHEST_CI, '六道印记_混沌宝匣_茨木', D6M_CHEST_SIMILAR) ? { index: OP.CHEST_CI, via: 'ci' }
					: detect(OP.CHEST_JUE, '六道印记_混沌秘宝_觉', D6M_CHEST_SIMILAR) ? { index: OP.CHEST_JUE, via: 'jue' }
						: null;
			if (!chest) return false;
			const run = ensureRun();
			if (!run.chestLeave) run.chestLeave = { via: chest.via, at: now(), attempts: 0 };
			if (run.chestLeave.attempts === 0 || (run.chestLeave.attempts === 1 && now() - run.chestLeave.at >= D6M_CHEST_RETRY_MS)) {
				if (clickOperator(chest.index, run.chestLeave.attempts === 0)) {
					run.chestLeave.attempts++;
					d6AnalysisLog('mark.chest.leave', { via: run.chestLeave.via, attempt: run.chestLeave.attempts, row: run.lastMapSig });
				}
			}
			return true;
		};

		const handleIsland = (): boolean => {
			const run = ensureRun();
			if (detect(OP.MYSTERY_CI, '六道印记_神秘_茨木')) {
				clickOperator(OP.MYSTERY_CI, !run.handledTarget);
				markTargetHandled('神秘', 'ci');
				return true;
			}
			if (detect(OP.MYSTERY_CONVERT_JUE, '六道印记_神秘转换_觉')) {
				clickOperator(OP.MYSTERY_CONVERT_JUE, !run.handledTarget);
				markTargetHandled('神秘', 'jue_convert');
				return true;
			}
			if (detect(OP.MYSTERY_FORGE_JUE, '六道印记_神秘仿造_觉')) {
				clickOperator(OP.MYSTERY_FORGE_JUE, !run.handledTarget);
				markTargetHandled('神秘', 'jue_forge');
				return true;
			}

			const eliteCi = detect(OP.ELITE_CI, '六道印记_混沌精英_茨木');
			if (eliteCi || detect(OP.ELITE_JUE, '六道印记_混沌之屿标题')) {
				if (!eliteCi) {
					if (!run.chaosTitleSeenAt) run.chaosTitleSeenAt = now();
					if (now() - run.chaosTitleSeenAt < D6M_CHAOS_TITLE_GRACE_MS) return true;
				}
				d6AnalysisLog('mark.island.elite', { row: run.lastMapSig });
				log('混沌是精英，直接放弃本局');
				saveDebugShot('chaos_elite');
				return startQuit('chaos_elite');
			}
			run.chaosTitleSeenAt = 0;

			if (detect(OP.NingxiSkip, '六道印记_宁息回血_茨木')) {
				clickOperator(OP.NingxiSkip);
				markTargetHandled('宁息', 'skip');
				return true;
			}
			if (detect(OP.NingxiShopCI, '六道印记_宁息商店_茨木')) {
				clickOperator(OP.NingxiShopCI);
				markTargetHandled('宁息', 'shop_ci');
				return true;
			}
			if (detect(OP.NingxiShopJUE, '六道印记_宁息商店_觉')) {
				clickOperator(OP.NingxiShopJUE);
				markTargetHandled('宁息', 'shop_jue');
				return true;
			}
			if (detect(OP.QuenlianExit, '六道印记_淬炼_茨木')) {
				clickOperator(OP.QuenlianExit);
				markTargetHandled('淬炼', 'leave');
				return true;
			}
			if (detect(OP.BloomLeaveJUE, '六道印记_绽放_觉')) {
				clickOperator(OP.BloomLeaveJUE);
				markTargetHandled('绽放', 'leave');
				return true;
			}
			if (detect(OP.BattleCI, '六道印记_鏖战_茨木') || detect(OP.BattleJUE, '六道印记_鏖战_觉')) {
				d6AnalysisLog('mark.island.battle', { row: run.lastMapSig });
				log('误入鏖战，直接放弃本局');
				return startQuit('battle_misclick');
			}
			return false;
		};

		// ---- 放弃挑战 ----
		const failQuit = (reason: string): boolean => {
			const quit = g.d6mQuit;
			const msg = `六道印记速刷：${reason}，脚本停止（请补退出界面取点）`;
			log(msg);
			d6AnalysisLog('mark.quit.fail', {
				reason,
				stage: quit ? quit.stage : '',
				optionClicks: quit ? quit.optionClicks : 0,
				doubleClicks: quit ? quit.doubleClicks : 0,
			});
			g.d6mQuit = null;
			saveDebugShot('quit_fail', { reason });
			thisScript.myToast(msg, 5000);
			thisScript.rerun('__停止脚本__');
			return true;
		};

		const handleQuit = (): boolean => {
			const quit = g.d6mQuit;
			if (!quit) return false;
			const run = ensureRun();
			const t = now();

			const lobbyCi = detect(OP.START_CI, '六道印记_大厅_茨木');
			const lobbyJue = lobbyCi ? false : detect(OP.START_JUE, '六道印记_大厅_觉');
			const lobbyXiang = lobbyCi || lobbyJue ? false : detect(OP.START_XIANG, '六道印记_大厅_香行域');
			if (lobbyCi || lobbyJue || lobbyXiang) {
				completeRun('quit_ok');
				return true;
			}
			const lobbyByTitle = quit.stage !== 'menu' && (detect(OP.TITLE_CI, '六道印记_净佛刹标题')
				|| detect(OP.TITLE_JUE, '六道印记_孔雀国标题')
				|| detect(OP.TITLE_XIANG, '六道印记_香行域标题'))
				&& !readMapState();
			if (lobbyByTitle) {
				completeRun('quit_ok');
				return true;
			}

			if (detect(OP.HALL, '六道印记_六道之门大厅')) {
				clickOperator(OP.HALL, true);
				log('六道之门大厅：点当前门回入口');
				d6AnalysisLog('mark.quit.hall', { map: g.d6mMapKind });
				quit.stageAt = t;
				return true;
			}
			if (detect(OP.GOD, '六道印记_御神页')) {
				clickBack(true);
				log('御神页：返回大厅');
				d6AnalysisLog('mark.quit.god', {});
				return true;
			}
			if (detect(OP.ABANDON_EXP, '六道印记_获得经验')) {
				clickOperator(OP.ABANDON_EXP, true);
				log('获得经验：点空白跳过');
				d6AnalysisLog('mark.quit.exp', {});
				return true;
			}
			if (detect(OP.ABANDON_REWARD, '六道印记_获得奖励4件')) {
				clickOperator(OP.ABANDON_REWARD, true);
				log('获得奖励：点空白关闭');
				d6AnalysisLog('mark.quit.reward', {});
				return true;
			}

			if (t - quit.lastSettleAt > D6M_SETTLE_CLICK_RESET_MS) quit.settleClicks = 0;
			if (oper([OP.SETTLE_CI, OP.REWARD_JUE, OP.STATS_CI, OP.SETTLE_JUE, OP.STATS_XIANG], '六道印记_结算面板')) {
				quit.settleClicks++;
				quit.lastSettleAt = now();
				if (quit.settleClicks > D6M_SETTLE_CLICK_MAX) {
					return failQuit('结算面板连续点击未退出');
				}
				return true;
			}

			const doubleDialogIndex = detectDoubleBlessing();
			if (doubleDialogIndex >= 0 && quit.doubleClicks < D6M_QUIT_DOUBLE_MAX
				&& (quit.doubleClicks === 0 || t - quit.lastDoubleAt >= D6M_QUIT_DOUBLE_RETRY_MS)) {
				quit.stage = 'confirm';
				if (clickOperator(doubleDialogIndex, true)) {
					const clickAt = now();
					quit.doubleClicks++;
					quit.lastDoubleAt = clickAt;
					quit.stageAt = clickAt;
					log(`使用双倍掉落（第${quit.doubleClicks}次）`);
					d6AnalysisLog('mark.quit.double_use', { n: quit.doubleClicks, map: g.d6mMapKind });
					return true;
				}
			}

			if (quit.stage === 'menu') {
				if (t - quit.stageAt < D6M_QUIT_MENU_SETTLE_MS) return true;
				const requiresMenu = g.d6mMapKind === 'xiang' || run.abortReason === 'resume_quit_menu';
				if (!quit.optionClicked && requiresMenu) {
					if (!detect(OP.QUIT_MENU, '六道印记_香行域退出菜单')) {
						if (t - quit.stageAt < D6M_QUIT_MENU_GRACE_MS) return true;
						if (detect(OP.MAP_XIANG, '六道印记_香行域主地图')) {
							quit.optionClicked = false;
							quit.stageAt = t;
							clickBack();
							log('退出菜单已消失，重新点左上返回打开菜单');
							return true;
						}
						return failQuit('退出菜单未出现');
					}
				}
				if (!quit.optionClicked) {
					clickOperator(OP.QUIT_OPTION, true);
					quit.optionClicked = true;
					quit.optionClicks++;
					quit.stageAt = t;
					log(`点击放弃试炼（第${quit.optionClicks}次）`);
					d6AnalysisLog('mark.quit.option', { n: quit.optionClicks });
					return true;
				}
				if (detect(OP.DIALOG, '六道印记_放弃前行确认框')) {
					clickDialogConfirm(true);
					quit.stage = 'confirm';
					quit.stageAt = t;
					log('确认放弃前行');
					d6AnalysisLog('mark.quit.confirm', {});
					return true;
				}
				if (t - quit.stageAt >= D6M_QUIT_CONFIRM_RETRY_MS && quit.optionClicks < D6M_QUIT_CONFIRM_MAX
					&& (!requiresMenu || detect(OP.QUIT_MENU, '六道印记_退出菜单'))) {
					clickOperator(OP.QUIT_OPTION);
					quit.optionClicks++;
					quit.stageAt = t;
					log(`未见放弃前行确认框，再点放弃试炼（第${quit.optionClicks}次）`);
					return true;
				}
				if (t - quit.stageAt > D6M_QUIT_TIMEOUT_MS) {
					return failQuit('未出现放弃前行确认框');
				}
				return true;
			}

			if (quit.doubleClicks === 0 && detect(OP.DIALOG, '六道印记_放弃前行确认框')) {
				clickDialogConfirm();
				quit.stageAt = t;
				log('再次确认放弃前行');
				return true;
			}

			if (t - quit.stageAt > D6M_QUIT_TIMEOUT_MS) {
				return failQuit('放弃结算流程超时');
			}
			return true;
		};

		// ===================== 七、识别链 =====================
		if (g.d6mQuit) return handleQuit();
		if (detectDoubleBlessing() >= 0) {
			startQuit('resume_double_blessing', true);
			if (g.d6mQuit) g.d6mQuit.stage = 'confirm';
			return handleQuit();
		}
		if (!g.d6mRun && detect(OP.QUIT_MENU, '六道印记_退出菜单')) {
			ensureRun();
			return startQuit('resume_quit_menu', true);
		}

		const curRun = g.d6mRun;
		const inOpeningPickWindow = !!(curRun && curRun.openingPickAt > 0 && now() - curRun.openingPickAt < D6M_OPENING_PICK_WINDOW_MS);
		const standardDialog = detect(OP.DIALOG, '六道印记_标准确认框');
		if (standardDialog || inOpeningPickWindow) {
			const dialog = inspectConfirmDialog();
			if (dialog || standardDialog) {
				const ocrKind = inOpeningPickWindow && dialog && dialog.checkboxState === 'none'
					? classifyOpeningDialogByOcr()
					: '';
				if (inOpeningPickWindow && ocrKind !== 'non_purchase') {
					if (dialog && dialog.checkboxState === 'unchecked' && dialog.checkboxCenter) {
						const [cx, cy] = dialog.checkboxCenter;
						clickDevRect(cx - 6, cy - 6, cx + 6, cy + 6, 260);
					}
					const cancelRect = dialog ? dialog.cancelRect : [455, 418, 600, 462];
					clickDevRect(cancelRect[0], cancelRect[1], cancelRect[2], cancelRect[3], 420);
					log(dialog && dialog.checkboxState === 'unchecked' ? '开局购买弹窗：勾选不再提醒并取消' : '开局购买弹窗：取消购买');
					d6AnalysisLog('mark.opening.purchase_cancel', {
						box: dialog ? dialog.checkboxState : 'fallback',
						btnY: dialog ? dialog.cancelRect[1] : 418,
					});
					return true;
				}
				if (standardDialog || dialog) {
					if (curRun) curRun.openingPickAt = 0;
					if (dialog) {
						const [x1, y1, x2, y2] = dialog.confirmRect;
						clickDevRect(x1, y1, x2, y2, 300);
					} else {
						clickDialogConfirm();
					}
					log('标准确认框：点确定继续');
					d6AnalysisLog('mark.dialog.confirm', {});
					return true;
				}
			}
		}

		detectMapKind();

		const lobbyCi = detect(OP.START_CI, '六道印记_大厅_茨木');
		const lobbyJue = lobbyCi ? false : detect(OP.START_JUE, '六道印记_大厅_觉');
		const lobbyXiang = lobbyCi || lobbyJue ? false : detect(OP.START_XIANG, '六道印记_大厅_香行域');
		if (lobbyCi || lobbyJue || lobbyXiang) {
			if (g.d6mRun && g.d6mRun.pendingQuit) completeRun('quit_ok');
			const run = g.d6mRun;
			if (run && !run.enteredTarget && now() - run.beginAt > 30000) {
				const msg = '点开启后30秒仍未进入试炼选择，停止脚本';
				log(msg);
				d6AnalysisLog('mark.start.timeout', { gap: now() - run.beginAt });
				thisScript.myToast(msg, 4000);
				thisScript.rerun('__停止脚本__');
				return true;
			}
			const overTimes = Math.floor(Number(conf.overTimes) || 0);
			if (overTimes > 0 && g.d6mTimes > 0 && g.d6mTimes >= overTimes) {
				log(`已达到${overTimes}局，切换方案 ${conf.next_scheme || '返回庭院'}`);
				d6AnalysisLog('mark.run.over_times', { times: g.d6mTimes, overTimes });
				g.d6mRun = null;
				thisScript.rerun(conf.next_scheme || '返回庭院');
				sleep(1000);
				return true;
			}
			const firstStartClick = !g.d6mRun;
			beginRun();
			clickOperator(lobbyCi ? OP.START_CI : (lobbyJue ? OP.START_JUE : OP.START_XIANG), firstStartClick);
			d6AnalysisLog('mark.start.click', { times: g.d6mTimes, map: g.d6mMapKind });
			return true;
		}

		if (detect(OP.XIANG_ENTRY, '六道印记_香行域_确定或上阵开启')) {
			beginRun();
			if (!waitEntrySettled(OP.XIANG_ENTRY, '六道印记_香行域_确定或上阵开启')) return true;
			clickOperator(OP.XIANG_ENTRY, true);
			d6AnalysisLog('mark.opening.entry_click', { wait: D6M_ENTRY_SETTLE_MS });
			return true;
		}
		if (oper([OP.DEPLOY_CI, OP.DEPLOY_JUE], '六道印记_上阵开启')) {
			beginRun();
			return true;
		}
		if (oper([OP.CONFIRM_CI, OP.CONFIRM_JUE], '六道印记_确定试炼式神')) {
			beginRun();
			return true;
		}
		if (detect(OP.WEAPON_CI, '六道印记_法器')) {
			beginRun();
			clickRandomOpeningCard('weapon');
			return true;
		}
		if (detect(OP.DANCE_JUE, '六道印记_舞技')) {
			beginRun();
			clickRandomOpeningCard('dance');
			return true;
		}
		if (detect(OP.SKILL_CI, '六道印记_初始技能_茨木')
			|| detect(OP.SKILL_JUE, '六道印记_初始技能_觉')
			|| detect(OP.SKILL_XIANG, '六道印记_初始技能_香行域')) {
			beginRun();
			if (g.d6mMapKind === 'xiang' && !waitEntrySettled(OP.SKILL_XIANG, '六道印记_初始技能_香行域')) return true;
			clickRandomOpeningCard('skill');
			return true;
		}

		if (oper([OP.SETTLE_CI, OP.REWARD_JUE, OP.STATS_CI, OP.SETTLE_JUE, OP.STATS_XIANG], '六道印记_结算残留')) {
			return true;
		}

		const run = g.d6mRun;
		if (run && run.chestLeave && now() - run.chestLeave.at >= D6M_CHEST_EXIT_TIMEOUT_MS) {
			const msg = '六道印记速刷：点击宝匣离开后未回到主地图，脚本停止';
			d6AnalysisLog('mark.chest.leave_timeout', { via: run.chestLeave.via, attempts: run.chestLeave.attempts });
			saveDebugShot('chest_leave_timeout');
			thisScript.myToast(msg, 5000);
			thisScript.rerun('__停止脚本__');
			return true;
		}
		if (handleChest()) return true;

		let onMap = detect(OP.HUANXI_GOLD, '六道印记_主地图唤息_亮')
			|| detect(OP.HUANXI_GRAY, '六道印记_主地图唤息_暗')
			|| detect(OP.MAP_XIANG, '六道印记_香行域主地图');
		if (!onMap && detect(OP.TITLE_XIANG, '六道印记_香行域标题') && readMapState()) {
			onMap = true;
			const curRun = ensureRun();
			if (!curRun.xiangFallbackLogged) {
				curRun.xiangFallbackLogged = true;
				log('香行域主地图：唤息取点未命中，已改用小地图识别');
				d6AnalysisLog('mark.map.xiang_fallback', {});
			}
		}
		if (onMap) {
			const curRun = ensureRun();
			curRun.openingPickAt = 0;
			curRun.chaosTitleSeenAt = 0;
			if (curRun.chestLeave) {
				const via = curRun.chestLeave.via;
				curRun.chestLeave = null;
				markTargetHandled('混沌宝匣', via);
			}
			return handleMap();
		}
		if (g.d6mRun && g.d6mRun.chestLeave) return true;

		if (handleIsland()) return true;

		if (g.d6mRun && (g.d6mRun.nodeClick || g.d6mRun.rowChangedAt > 0)) {
			const curRun = g.d6mRun;
			if (!curRun.islandWaitSince) curRun.islandWaitSince = now();
			if (now() - curRun.islandWaitSince >= D6M_ISLAND_UNKNOWN_TIMEOUT_MS) {
				log('进入未知事件岛，直接放弃本局');
				d6AnalysisLog('mark.island.unknown', { row: curRun.lastMapSig, wait: now() - curRun.islandWaitSince });
				saveDebugShot('island_unknown', { row: curRun.lastMapSig });
				return startQuit('island_unknown');
			}
			return true;
		}

		return false;
	}
}

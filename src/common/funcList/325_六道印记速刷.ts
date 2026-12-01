import { IFuncOrigin, IFuncOperatorOrigin, IFuncOperator } from '@/interface/IFunc';
import { Script } from '@/system/script';
import { analyzeD6Map, warmUpD6Map, D6MapState, D6MinimapOptions } from '@/common/d6Map';
import { bitmapToImageData } from '@/common/autoSelectBitmap';
import { d6jueAnalysisLog } from '@/common/d6jueAnalysisLog';
import { isD6DebugMode } from '@/common/d6jueVersion';
import { createD6BlessingOperator, D6_BLESSING_COLOR_SIMILAR } from '@/common/d6Blessing';

// const normal = -1; //定义常量
const left = 0;
const center = 1;
const right = 2;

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
const D6M_QUIT_DOUBLE_DELAY_MS = 600;
// 未识别到弹窗不点；确认框经识别持续可见时，按此间隔有限重试。
const D6M_QUIT_DOUBLE_RETRY_MS = 700;
const D6M_QUIT_DOUBLE_MAX = 2;
const D6M_QUIT_TIMEOUT_MS = 30000;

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

let normalSpare: number | null = null;
function normalRandom(): number {
	if (normalSpare !== null) {
		const v = normalSpare;
		normalSpare = null;
		return v;
	}
	let u = 0;
	let v = 0;
	while (u === 0) u = Math.random();
	while (v === 0) v = Math.random();
	const r = Math.sqrt(-2 * Math.log(u));
	const a = 2 * Math.PI * v;
	normalSpare = r * Math.sin(a);
	return r * Math.cos(a);
}

function clamp(value: number, min: number, max: number): number {
	return value < min ? min : (value > max ? max : value);
}

// ===================== 四、运行期状态 =====================
interface D6MNodeClick {
	at: number;
	rowSig: string;
	slotIndex: number;
	type: string;
	attempts: number;
}

let mapWarmedUp = false;
let lastScriptRunDate = 0;
let lastActiveAt = 0;
let lastDebugShotAt = 0;
let debugShotCount = 0;

let mapKind: '' | 'ci' | 'jue' | 'xiang' = '';
let mapKindLogged = false;
let xiangMapFallbackLogged = false;

let runActive = false;
let runBeginAt = 0;
let times = 0;
let beginTime = 0;
let runEnteredTarget = false;
let runHandledTarget = false;
let abortReason = '';

let pendingQuit = false;
let quitStage: '' | 'menu' | 'confirm' | 'reward' = '';
let quitStageAt = 0;
let quitOptionClicked = false;
let quitOptionClicks = 0;
let quitDoubleAt = 0;
let quitDoubleClicks = 0;
let lastDoubleUseAt = 0;
let lastSettleClickAt = 0;
let settleClickCount = 0;

let nodeClick: D6MNodeClick | null = null;
let islandWaitSince = 0;
// 点击后小地图行已变化（说明点击生效），等待事件岛界面的起始时间；0 表示没有。
let rowChangedAt = 0;
let chaosTitleSeenAt = 0;
let chestLeave: { via: string; at: number; attempts: number } | null = null;
let mapNullSince = 0;
let mapStableSig = '';
let mapStableAt = 0;
let noTargetSince = 0;
let lastMapSig = '';
// 开局三选一点击后的时间窗：只有这个窗口内才把标准米色框当作“花费50购买”。
let openingPickAt = 0;
// 香行域试炼/上阵/初始技能界面首次出现时间：先等动画稳定再点。
let xiangEntrySeenAt = 0;
let xiangEntryLastSeenAt = 0;
let xiangSkillSeenAt = 0;
let xiangSkillLastSeenAt = 0;

/** 停止后重新启动 / 切换方案时，模块级变量不会自动清空，必须整体重置。 */
function resetSessionState(): void {
	lastActiveAt = 0;
	lastDebugShotAt = 0;
	debugShotCount = 0;
	mapKind = '';
	mapKindLogged = false;
	xiangMapFallbackLogged = false;
	runActive = false;
	runBeginAt = 0;
	times = 0;
	beginTime = 0;
	runEnteredTarget = false;
	runHandledTarget = false;
	abortReason = '';
	pendingQuit = false;
	quitStage = '';
	quitStageAt = 0;
	quitOptionClicked = false;
	quitOptionClicks = 0;
	quitDoubleAt = 0;
	quitDoubleClicks = 0;
	lastDoubleUseAt = 0;
	lastSettleClickAt = 0;
	settleClickCount = 0;
	nodeClick = null;
	islandWaitSince = 0;
	rowChangedAt = 0;
	chaosTitleSeenAt = 0;
	chestLeave = null;
	mapNullSince = 0;
	mapStableSig = '';
	mapStableAt = 0;
	noTargetSince = 0;
	lastMapSig = '';
	openingPickAt = 0;
	xiangEntrySeenAt = 0;
	xiangEntryLastSeenAt = 0;
	xiangSkillSeenAt = 0;
	xiangSkillLastSeenAt = 0;
	normalSpare = null;
}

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
		{ // 39 舞技/技能选择后的「是否花费50购买…」米色弹窗（含“不再提醒功能操作”）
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
		}, {
			...createD6BlessingOperator('center'),
		}, {
			...createD6BlessingOperator('xiang'),
		}, {
			...createD6BlessingOperator('center'),
		},
	];

	// ===================== 六、主流程 =====================
	operatorFunc(thisScript: Script, thisOperator: IFuncOperator[]): boolean {
		if (!mapWarmedUp) {
			mapWarmedUp = true;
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

		// 会话切换（停止后重开 / 方案切换）整体重置。
		const sessionStamp = thisScript.runDate ? thisScript.runDate.getTime() : 0;
		if (sessionStamp && sessionStamp !== lastScriptRunDate) {
			const prevTimes = times;
			lastScriptRunDate = sessionStamp;
			resetSessionState();
			if (prevTimes > 0) {
				log(`会话切换，已重置状态（上一会话 ${prevTimes} 局）`);
			}
		}

		const debugMode = isD6DebugMode();
		const helper = thisScript.helperBridge.helper;

		const saveDebugShot = (reason: string, extra?: { [key: string]: string | number | boolean }): void => {
			if (!debugMode) return;
			const ts = now();
			if (debugShotCount >= D6M_DEBUG_SHOT_MAX_PER_RUN) return;
			if (lastDebugShotAt > 0 && ts - lastDebugShotAt < D6M_DEBUG_SHOT_COOLDOWN_MS) return;
			lastDebugShotAt = ts;
			debugShotCount++;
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
					d6jueAnalysisLog('mark.debug.shot', payload);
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

		// ---- 基础工具 ----
		const isReady = (item?: IFuncOperator): item is IFuncOperator => !!(item && item.desc && item.desc.length);

		const oper = (indexes: number[], name: string): boolean => {
			const operator = indexes.map(index => thisOperator[index]).filter(isReady);
			if (operator.length === 0) return false;
			const matched = !!thisScript.oper({ id: D6M_ID, name, operator }, 0);
			if (matched) {
				sleep(D6M_STEP_EXTRA_MS);
				lastActiveAt = now();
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
			lastActiveAt = now();
			return true;
		};

		const clickDevRect = (x1: number, y1: number, x2: number, y2: number, afterSleep = 400): void => {
			const s = helper.GetPoint(x1, y1, center);
			const e = helper.GetPoint(x2, y2, center);
			thisScript.regionClick([[s.x, s.y, e.x, e.y, afterSleep]]);
			lastActiveAt = now();
		};

		const clickBack = (paced = false): void => {
			clickOperator(OP.BACK, paced);
		};

		const clickDialogConfirm = (paced = false): void => {
			clickDevRect(680, 410, 840, 470, 300 + (paced ? D6M_STEP_EXTRA_MS : 0));
		};

		// 依次匹配三种岛屿模板；不依赖弹窗遮挡时可能读不到的地图标题。
		const detectDoubleBlessing = (): number => {
			const indexes = [OP.BLESSING_CI, OP.BLESSING_JUE, OP.BLESSING_XIANG];
			for (const index of indexes) {
				if (detect(index, '六道印记_双倍掉落弹窗', D6_BLESSING_COLOR_SIMILAR)) return index;
			}
			return -1;
		};

		const clickDoubleUse = (index: number): boolean => {
			return clickOperator(index, true);
		};

		// 开局三选一随机点一个（茨木法器/觉舞技/三张图的初始技能）
		const clickRandomOpeningCard = (kind: string): boolean => {
			const rects = D6M_OPENING_CARD_RECTS[kind];
			if (!rects || !rects.length) return false;
			const index = Math.floor(Math.random() * rects.length);
			const rect = rects[index];
			clickDevRect(rect[0], rect[1], rect[2], rect[3], 500 + D6M_STEP_EXTRA_MS);
			openingPickAt = now();
			log(`开局${kind}随机选第${index + 1}个`);
			d6jueAnalysisLog('mark.opening.pick', { kind, index: index + 1 });
			return true;
		};

		const ensureRunActive = (): void => {
			if (runActive) return;
			runActive = true;
			runBeginAt = now();
			lastActiveAt = now();
			log('接管当前进行中的一局');
		};

		const beginRun = (): void => {
			if (runActive) return;
			runActive = true;
			runBeginAt = now();
			lastActiveAt = now();
			times = (times || 0) + 1;
			if (!beginTime) beginTime = now();
			runEnteredTarget = false;
			runHandledTarget = false;
			abortReason = '';
			pendingQuit = false;
			quitStage = '';
			quitStageAt = 0;
			quitOptionClicked = false;
			quitOptionClicks = 0;
			quitDoubleAt = 0;
			quitDoubleClicks = 0;
			lastDoubleUseAt = 0;
			settleClickCount = 0;
			nodeClick = null;
			islandWaitSince = 0;
			rowChangedAt = 0;
			chaosTitleSeenAt = 0;
			chestLeave = null;
			mapNullSince = 0;
			mapStableSig = '';
			mapStableAt = 0;
			noTargetSince = 0;
			lastMapSig = '';
			openingPickAt = 0;
			xiangEntrySeenAt = 0;
			xiangEntryLastSeenAt = 0;
			xiangSkillSeenAt = 0;
			xiangSkillLastSeenAt = 0;
			debugShotCount = 0;
			lastDebugShotAt = 0;
			d6jueAnalysisLog('mark.run.start', { ver: D6M_LOGIC_VERSION, times, map: mapKind });
			log(`本局开始（第${times}局）`);
		};

		const completeRun = (reason: string): void => {
			if (!runActive) return;
			runActive = false;
			const seconds = Math.floor((now() - (runBeginAt || now())) / 1000);
			d6jueAnalysisLog('mark.run.end', {
				result: runHandledTarget ? 'target' : 'abort',
				reason,
				seconds,
				times,
				map: mapKind,
				entered: runEnteredTarget,
			});
			log(`第${times}局结束：${reason}，用时${seconds}秒${runHandledTarget ? '，已跳过事件岛' : ''}`);
			if (times > 0 && times % 10 === 0) {
				thisScript.myToast(`六道印记速刷：已完成${times}局`);
			}
			runEnteredTarget = false;
			runHandledTarget = false;
			abortReason = '';
			nodeClick = null;
			islandWaitSince = 0;
			rowChangedAt = 0;
			pendingQuit = false;
			quitStage = '';
		};

		// ---- 无有效进展看门狗 ----
		const lastFuncStamp = thisScript.lastFuncDateTime ? thisScript.lastFuncDateTime.getTime() : 0;
		const lastProgressTime = Math.max(lastActiveAt || 0, lastFuncStamp);
		if (runActive && !quitStage && lastProgressTime > 0 && now() - lastProgressTime > D6M_STUCK_TIMEOUT_MS) {
			const msg = `本局超过${Math.round(D6M_STUCK_TIMEOUT_MS / 1000)}秒没有识别到任何进展，停止脚本`;
			log(msg);
			d6jueAnalysisLog('mark.stuck.timeout', { gap: now() - lastProgressTime });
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
					const img = bitmapToImageData(bmp);
					return analyzeD6Map(img, D6M_ANALYZE_OPTIONS);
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

		const rowSig = (state: D6MapState): string => state.reachable.map(node => node.type).join('/');

		// ---- 地图类型（决定主地图点击点）----
		const detectMapKind = (): '' | 'ci' | 'jue' | 'xiang' => {
			if (detect(OP.TITLE_CI, '六道印记_净佛刹标题')) {
				mapKind = 'ci';
			} else if (detect(OP.TITLE_JUE, '六道印记_孔雀国标题')) {
				mapKind = 'jue';
			} else if (detect(OP.TITLE_XIANG, '六道印记_香行域标题')) {
				mapKind = 'xiang';
			}
			if (!mapKind && !mapKindLogged) {
				mapKindLogged = true;
				log('暂未识别到净佛刹/孔雀国/香行域标题，主地图点击先按净佛刹处理');
			}
			return mapKind;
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
			if (mapKind === 'jue') {
				dev = pickJueDevPoint(slotIndex);
			} else {
				// 净佛刹 / 香行域：香行域暂复用净佛刹候选点（2 节点已实机验证：左 390,430 可进神秘）。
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
			lastActiveAt = now();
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
			if (quitStage) return true;
			pendingQuit = true;
			quitStage = 'menu';
			quitStageAt = now();
			quitOptionClicked = false;
			quitOptionClicks = 0;
			quitDoubleAt = 0;
			quitDoubleClicks = 0;
			lastDoubleUseAt = 0;
			settleClickCount = 0;
			lastSettleClickAt = 0;
			mapStableSig = '';
			nodeClick = null;
			islandWaitSince = 0;
			rowChangedAt = 0;
			abortReason = abortReason || reason;
			d6jueAnalysisLog('mark.quit.start', {
				reason: abortReason,
				row: lastMapSig,
				entered: runEnteredTarget,
				handled: runHandledTarget,
			});
			log(`放弃本局（${abortReason}）`);
			if (!menuOpen) clickBack(true);
			return true;
		};

		const markTargetHandled = (type: string, via: string): void => {
			runHandledTarget = true;
			pendingQuit = true;
			abortReason = 'target_' + via;
			nodeClick = null;
			islandWaitSince = 0;
			rowChangedAt = 0;
			d6jueAnalysisLog('mark.island.skip', { type, via, row: lastMapSig });
			log(`跳过${type}（${via}），准备放弃本局`);
		};

		// ---- 主地图：读第一层并点一个目标 ----
		const handleMap = (): boolean => {
			const t = now();
			if (pendingQuit) return startQuit(abortReason || 'pending');

			// 点击后行已变化 = 点击生效。先别放弃，给事件岛界面留宽限：
			// 神秘/混沌等界面会在这段时间出现并接管；一直停在主地图才收尾。
			if (rowChangedAt > 0) {
				if (t - rowChangedAt < D6M_ROW_CHANGE_QUIT_GRACE_MS) return true;
				rowChangedAt = 0;
				runEnteredTarget = true;
				pendingQuit = true;
				abortReason = 'row_changed';
				d6jueAnalysisLog('mark.map.row_changed_quit', {});
				return startQuit('row_changed');
			}

			if (nodeClick) {
				const gap = t - nodeClick.at;
				if (gap < D6M_NODE_ENTER_WAIT_MS) return true;
				const state = readMapState();
				if (state) {
					const sig = rowSig(state);
					if (sig !== nodeClick.rowSig) {
						// 行已经变了：点击已生效，转成“等事件岛”，不再立即放弃本局。
						const fromSig = nodeClick.rowSig;
						runEnteredTarget = true;
						nodeClick = null;
						islandWaitSince = 0;
						rowChangedAt = now();
						d6jueAnalysisLog('mark.map.row_changed', { from: fromSig, to: sig });
						log(`点击后地图行变化 ${fromSig} → ${sig}，等待事件岛界面`);
						return true;
					}
				}
				if (nodeClick.attempts >= D6M_NODE_MAX_ATTEMPTS) {
					nodeClick = null;
					rowChangedAt = 0;
					pendingQuit = true;
					abortReason = 'click_timeout';
					saveDebugShot('click_timeout', { retries: D6M_NODE_MAX_ATTEMPTS });
					return startQuit('click_timeout');
				}
				const dev = clickMapSlot(nodeClick.slotIndex, nodeClick.attempts);
				nodeClick.attempts++;
				nodeClick.at = now();
				log(`补点${nodeClick.type}（第${nodeClick.attempts}次）${dev ? `@${dev.x},${dev.y}` : ''}`);
				d6jueAnalysisLog('mark.map.retry', {
					type: nodeClick.type,
					attempt: nodeClick.attempts,
					dev: dev ? `${dev.x},${dev.y}` : '',
				});
				return true;
			}

			const state = readMapState();
			if (!state) {
				if (!mapNullSince) mapNullSince = now();
				if (t - mapNullSince >= D6M_MAP_NULL_TIMEOUT_MS) {
					mapNullSince = 0;
					pendingQuit = true;
					abortReason = 'map_unreadable';
					saveDebugShot('map_unreadable');
					return startQuit('map_unreadable');
				}
				return true;
			}
			mapNullSince = 0;

			const sig = rowSig(state);
			if (sig !== mapStableSig) {
				mapStableSig = sig;
				mapStableAt = t;
				return true;
			}
			if (t - mapStableAt < D6M_MAP_STABLE_MS) return true;
			lastMapSig = sig;

			const target = chooseTarget(state);
			if (!target) {
				const hasUnknown = state.reachable.some(node => node.type === 'unknown');
				if (hasUnknown) {
					if (!noTargetSince) noTargetSince = t;
					if (t - noTargetSince < D6M_UNKNOWN_GRACE_MS) return true;
				}
				pendingQuit = true;
				abortReason = 'no_target';
				d6jueAnalysisLog('mark.map.no_target', {
					row: sig,
					nodes: state.reachable.map(node => `${node.type}:${node.score.toFixed(2)}`).join('|'),
				});
				log(`第一层 ${sig || '(空)'} 没有可跳过节点，放弃本局`);
				return startQuit('no_target');
			}
			noTargetSince = 0;

			const slotIndex = pickSlotIndex(state.reachable.length, target.index);
			if (slotIndex < 0) {
				pendingQuit = true;
				abortReason = 'slot_invalid';
				return startQuit('slot_invalid');
			}
			const dev = clickMapSlot(slotIndex, 0);
			if (!dev) {
				pendingQuit = true;
				abortReason = 'slot_unmapped';
				return startQuit('slot_unmapped');
			}
			runEnteredTarget = true;
			nodeClick = { at: now(), rowSig: sig, slotIndex, type: target.type, attempts: 1 };
			d6jueAnalysisLog('mark.map.click', {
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
			ensureRunActive();
			if (!chestLeave) chestLeave = { via: chest.via, at: now(), attempts: 0 };
			if (chestLeave.attempts === 0 || (chestLeave.attempts === 1 && now() - chestLeave.at >= D6M_CHEST_RETRY_MS)) {
				if (clickOperator(chest.index, chestLeave.attempts === 0)) {
					chestLeave.attempts++;
					d6jueAnalysisLog('mark.chest.leave', { via: chestLeave.via, attempt: chestLeave.attempts, row: lastMapSig });
				}
			}
			return true;
		};

		const handleIsland = (): boolean => {

			// 神秘：两个地图、两个变体
			if (detect(OP.MYSTERY_CI, '六道印记_神秘_茨木')) {
				ensureRunActive();
				clickOperator(OP.MYSTERY_CI, !runHandledTarget);
				markTargetHandled('神秘', 'ci');
				return true;
			}
			if (detect(OP.MYSTERY_CONVERT_JUE, '六道印记_神秘转换_觉')) {
				ensureRunActive();
				clickOperator(OP.MYSTERY_CONVERT_JUE, !runHandledTarget);
				markTargetHandled('神秘', 'jue_convert');
				return true;
			}
			if (detect(OP.MYSTERY_FORGE_JUE, '六道印记_神秘仿造_觉')) {
				ensureRunActive();
				clickOperator(OP.MYSTERY_FORGE_JUE, !runHandledTarget);
				markTargetHandled('神秘', 'jue_forge');
				return true;
			}

			// 孔雀国/香行域共用混沌标题，给宝匣「离开」按钮留入场时间。
			const eliteCi = detect(OP.ELITE_CI, '六道印记_混沌精英_茨木');
			if (eliteCi || detect(OP.ELITE_JUE, '六道印记_混沌之屿标题')) {
				if (!eliteCi) {
					if (!chaosTitleSeenAt) chaosTitleSeenAt = now();
					if (now() - chaosTitleSeenAt < D6M_CHAOS_TITLE_GRACE_MS) return true;
				}
				ensureRunActive();
				pendingQuit = true;
				abortReason = 'chaos_elite';
				nodeClick = null;
				islandWaitSince = 0;
				d6jueAnalysisLog('mark.island.elite', { row: lastMapSig });
				log('混沌是精英，直接放弃本局');
				saveDebugShot('chaos_elite');
				// 事件岛左上返回直接弹「暂时离开/放弃试炼」，必须进入退出流程，
				// 不能只点返回后干等主地图（否则会卡在菜单上）。
				return startQuit('chaos_elite');
			}
			chaosTitleSeenAt = 0;

			// 以下都是误点兜底：先离开事件岛，再放弃本局。
			if (detect(OP.NingxiSkip, '六道印记_宁息回血_茨木')) {
				ensureRunActive();
				clickOperator(OP.NingxiSkip);
				markTargetHandled('宁息', 'skip');
				return true;
			}
			if (detect(OP.NingxiShopCI, '六道印记_宁息商店_茨木')) {
				ensureRunActive();
				clickOperator(OP.NingxiShopCI);
				markTargetHandled('宁息', 'shop_ci');
				return true;
			}
			if (detect(OP.NingxiShopJUE, '六道印记_宁息商店_觉')) {
				ensureRunActive();
				clickOperator(OP.NingxiShopJUE);
				markTargetHandled('宁息', 'shop_jue');
				return true;
			}
			if (detect(OP.QuenlianExit, '六道印记_淬炼_茨木')) {
				ensureRunActive();
				clickOperator(OP.QuenlianExit);
				markTargetHandled('淬炼', 'leave');
				return true;
			}
			if (detect(OP.BloomLeaveJUE, '六道印记_绽放_觉')) {
				ensureRunActive();
				clickOperator(OP.BloomLeaveJUE);
				markTargetHandled('绽放', 'leave');
				return true;
			}
			if (detect(OP.BattleCI, '六道印记_鏖战_茨木') || detect(OP.BattleJUE, '六道印记_鏖战_觉')) {
				ensureRunActive();
				pendingQuit = true;
				abortReason = 'battle_misclick';
				nodeClick = null;
				islandWaitSince = 0;
				d6jueAnalysisLog('mark.island.battle', { row: lastMapSig });
				log('误入鏖战，直接放弃本局');
				return startQuit('battle_misclick');
			}
			return false;
		};

		// ---- 放弃挑战：固定坐标走完整退出链（大号-1 实机标定） ----
		const failQuit = (reason: string): boolean => {
			const msg = `六道印记速刷：${reason}，脚本停止（请补退出界面取点）`;
			log(msg);
			d6jueAnalysisLog('mark.quit.fail', { reason, stage: quitStage, optionClicks: quitOptionClicks, doubleClicks: quitDoubleClicks });
			quitStage = '';
			pendingQuit = false;
			saveDebugShot('quit_fail', { reason });
			thisScript.myToast(msg, 5000);
			thisScript.rerun('__停止脚本__');
			return true;
		};

		const handleQuit = (): boolean => {
			const t = now();

			// 1. 已回到具体入口（净佛刹/孔雀国/香行域「开启」）：本局彻底结束。
			const lobbyCi = detect(OP.START_CI, '六道印记_大厅_茨木');
			const lobbyJue = lobbyCi ? false : detect(OP.START_JUE, '六道印记_大厅_觉');
			const lobbyXiang = lobbyCi || lobbyJue ? false : detect(OP.START_XIANG, '六道印记_大厅_香行域');
			if (lobbyCi || lobbyJue || lobbyXiang) {
				completeRun('quit_ok');
				return true;
			}
			// 只在确认放弃后用标题和小地图兜底，避免菜单遮罩导致小地图读空而提前报成功。
			const lobbyByTitle = quitStage !== 'menu' && (detect(OP.TITLE_CI, '六道印记_净佛刹标题')
				|| detect(OP.TITLE_JUE, '六道印记_孔雀国标题')
				|| detect(OP.TITLE_XIANG, '六道印记_香行域标题'))
				&& !readMapState();
			if (lobbyByTitle) {
				completeRun('quit_ok');
				return true;
			}

			// 2. 六道之门选择大厅：点当前门的竖幅回到具体入口。
			if (detect(OP.HALL, '六道印记_六道之门大厅')) {
				clickOperator(OP.HALL, true);
				log('六道之门大厅：点当前门回入口');
				d6jueAnalysisLog('mark.quit.hall', { map: mapKind });
				quitStageAt = t;
				return true;
			}

			// 3. 御神详情页：左上返回大厅。
			if (detect(OP.GOD, '六道印记_御神页')) {
				clickBack(true);
				log('御神页：返回大厅');
				d6jueAnalysisLog('mark.quit.god', {});
				return true;
			}

			// 4. 获得经验 / 御神升级页：点空白跳过，不进入御神详情。
			if (detect(OP.ABANDON_EXP, '六道印记_获得经验')) {
				clickOperator(OP.ABANDON_EXP, true);
				log('获得经验：点空白跳过');
				d6jueAnalysisLog('mark.quit.exp', {});
				return true;
			}

			// 5. 获得奖励 4 件面板：点面板外空白关闭。
			if (detect(OP.ABANDON_REWARD, '六道印记_获得奖励4件')) {
				clickOperator(OP.ABANDON_REWARD, true);
				log('获得奖励：点空白关闭');
				d6jueAnalysisLog('mark.quit.reward', {});
				return true;
			}

			// 6. 旧版/常规结算面板兜底（323/324 取点）。
			const settleNow = now();
			if (settleNow - lastSettleClickAt > D6M_SETTLE_CLICK_RESET_MS) settleClickCount = 0;
			if (oper([OP.SETTLE_CI, OP.REWARD_JUE, OP.STATS_CI, OP.SETTLE_JUE, OP.STATS_XIANG], '六道印记_结算面板')) {
				settleClickCount++;
				lastSettleClickAt = now();
				if (settleClickCount > D6M_SETTLE_CLICK_MAX) {
					return failQuit('结算面板连续点击未退出');
				}
				return true;
			}

			if (quitStage === 'menu') {
				// 先等返回键/菜单动画起动，避免菜单还没渲染出来就误判「退出菜单未出现」。
				if (t - quitStageAt < D6M_QUIT_MENU_SETTLE_MS) return true;
				const requiresMenu = mapKind === 'xiang' || abortReason === 'resume_quit_menu';
				// 香行域退出菜单取点用于防盲点：菜单已经不在时不要再点「放弃试炼」。
				// 注意：点过选项之后菜单本来就会关闭，此时不能再做“菜单不在”判断，否则会抢在确认框之前失败。
				if (!quitOptionClicked && requiresMenu) {
					const menuVisible = detect(OP.QUIT_MENU, '六道印记_香行域退出菜单');
					if (!menuVisible) {
						// 菜单动画还没结束，再等一段宽限。
						if (t - quitStageAt < D6M_QUIT_MENU_GRACE_MS) return true;
						if (detect(OP.MAP_XIANG, '六道印记_香行域主地图')) {
							quitOptionClicked = false;
							quitStageAt = t;
							clickBack();
							log('退出菜单已消失，重新点左上返回打开菜单');
							return true;
						}
						return failQuit('退出菜单未出现');
					}
				}
				if (!quitOptionClicked) {
					clickOperator(OP.QUIT_OPTION, true);
					quitOptionClicked = true;
					quitOptionClicks++;
					quitStageAt = t;
					log(`点击放弃试炼（第${quitOptionClicks}次）`);
					d6jueAnalysisLog('mark.quit.option', { n: quitOptionClicks });
					return true;
				}
				// 等「是否放弃前行」确认框
				if (detect(OP.DIALOG, '六道印记_放弃前行确认框')) {
					clickDialogConfirm(true);
					quitStage = 'confirm';
					quitStageAt = t;
					quitDoubleAt = t + D6M_QUIT_DOUBLE_DELAY_MS;
					log('确认放弃前行');
					d6jueAnalysisLog('mark.quit.confirm', {});
					return true;
				}
				if (t - quitStageAt >= D6M_QUIT_CONFIRM_RETRY_MS && quitOptionClicks < D6M_QUIT_CONFIRM_MAX
					&& (!requiresMenu || detect(OP.QUIT_MENU, '六道印记_退出菜单'))) {
					clickOperator(OP.QUIT_OPTION);
					quitOptionClicks++;
					quitStageAt = t;
					log(`未见放弃前行确认框，再点放弃试炼（第${quitOptionClicks}次）`);
					return true;
				}
				if (t - quitStageAt > D6M_QUIT_TIMEOUT_MS) {
					return failQuit('未出现放弃前行确认框');
				}
				return true;
			}

			// 双倍弹窗有专属颜色模板；只在已识别的弹窗上点「使用」，避免在退场动画中盲点奖励。
			const doubleDialogIndex = detectDoubleBlessing();
			if (doubleDialogIndex >= 0 && t >= quitDoubleAt && quitDoubleClicks < D6M_QUIT_DOUBLE_MAX
					&& (quitDoubleClicks === 0 || t - lastDoubleUseAt >= D6M_QUIT_DOUBLE_RETRY_MS)) {
				if (clickDoubleUse(doubleDialogIndex)) {
					quitDoubleClicks++;
					lastDoubleUseAt = t;
					quitDoubleAt = t + D6M_QUIT_DOUBLE_RETRY_MS;
					quitStageAt = t;
					log(`使用双倍掉落（第${quitDoubleClicks}次）`);
					d6jueAnalysisLog('mark.quit.double_use', { n: quitDoubleClicks, map: mapKind });
					return true;
				}
			}

			// 双倍弹窗消失后才处理后续提示：仍可识别标准确认框时，按余额不足处理。
			const confirmDialog = detect(OP.DIALOG, '六道印记_放弃前行或万相赐福提示');
			if (confirmDialog && quitDoubleClicks > 0 && t - lastDoubleUseAt >= D6M_QUIT_DOUBLE_RETRY_MS) {
				clickDevRect(550, 355, 572, 377, 250); // 不再提醒
				clickDevRect(455, 418, 600, 462, 400); // 取消
				quitDoubleClicks = D6M_QUIT_DOUBLE_MAX;
				quitStageAt = t;
				log('万相赐福不足：勾选不再提醒并取消购买');
				d6jueAnalysisLog('mark.quit.purchase_cancel', {});
				return true;
			}
			if (confirmDialog && quitDoubleClicks === 0) {
				clickDialogConfirm();
				quitStageAt = t;
				quitDoubleAt = t + D6M_QUIT_DOUBLE_DELAY_MS;
				log('再次确认放弃前行');
				return true;
			}

			if (t - quitStageAt > D6M_QUIT_TIMEOUT_MS) {
				return failQuit('放弃结算流程超时');
			}
			return true;
		};

		// ===================== 七、识别链 =====================
		if (quitStage) return handleQuit();
		// 重启速刷时直接接手已打开的退出菜单，不再点左上返回。
		if (!runActive && detect(OP.QUIT_MENU, '六道印记_退出菜单')) {
			ensureRunActive();
			return startQuit('resume_quit_menu', true);
		}

		// 标准米色确认框：
		// - 开局三选一点过之后（openingPickAt 有效）→ 「是否花费50购买…」：勾不再提醒 + 取消；
		// - 其它情况（如香行域「御魂装配不全是否继续」）→ 点右侧确定继续。
		// 注意：不能再用宽松米色找色/OCR，香行域主地图本身就有大片米绿色会误命中并卡住 OCR。
		if (detect(OP.DIALOG, '六道印记_标准确认框')) {
			if (openingPickAt > 0 && now() - openingPickAt < 6000) {
				clickDevRect(438, 472, 462, 494, 220); // 不再提醒复选框
				clickDevRect(470, 472, 500, 494, 220); // 不再提醒文字
				clickDevRect(455, 505, 495, 540, 400); // 取消
				openingPickAt = 0;
				log('开局购买弹窗：勾选不再提醒并取消');
				d6jueAnalysisLog('mark.opening.purchase_cancel', { ocr: 0 });
			} else {
				clickDialogConfirm();
				log('标准确认框：点确定继续');
				d6jueAnalysisLog('mark.dialog.confirm', {});
			}
			return true;
		}

		detectMapKind();

		// 入口大厅：结束上一局 / 检查局数 / 开新局。
		const lobbyCi = detect(OP.START_CI, '六道印记_大厅_茨木');
		const lobbyJue = lobbyCi ? false : detect(OP.START_JUE, '六道印记_大厅_觉');
		const lobbyXiang = lobbyCi || lobbyJue ? false : detect(OP.START_XIANG, '六道印记_大厅_香行域');
		if (lobbyCi || lobbyJue || lobbyXiang) {
			if (pendingQuit) completeRun('quit_ok');
			// 点过「开启」但 30 秒仍停在大厅：多半是体力不足/按钮被挡，停止而不是无意义连点。
			if (runActive && !runEnteredTarget && runBeginAt > 0 && now() - runBeginAt > 30000) {
				const msg = '点开启后30秒仍未进入试炼选择，停止脚本';
				log(msg);
				d6jueAnalysisLog('mark.start.timeout', { gap: now() - runBeginAt });
				thisScript.myToast(msg, 4000);
				thisScript.rerun('__停止脚本__');
				return true;
			}
			const overTimes = Math.floor(Number(conf.overTimes) || 0);
			if (overTimes > 0 && times > 0 && times >= overTimes) {
				log(`已达到${overTimes}局，切换方案 ${conf.next_scheme || '返回庭院'}`);
				d6jueAnalysisLog('mark.run.over_times', { times, overTimes });
				runActive = false;
				thisScript.rerun(conf.next_scheme || '返回庭院');
				sleep(1000);
				return true;
			}
			const firstStartClick = !runActive;
			beginRun();
			clickOperator(lobbyCi ? OP.START_CI : (lobbyJue ? OP.START_JUE : OP.START_XIANG), firstStartClick);
			d6jueAnalysisLog('mark.start.click', { times, map: mapKind });
			return true;
		}

		// 开局链：上阵 → 确定 → 法器/舞技 → 初始技能（后两次三选一都随机）
		if (detect(OP.XIANG_ENTRY, '六道印记_香行域_确定或上阵开启')) {
			beginRun();
			// 界面有较长过渡动画：首次出现后等动画播完再点，避免第一下点空。
			const tNow = now();
			if (!xiangEntrySeenAt || tNow - xiangEntryLastSeenAt > 500) {
				xiangEntrySeenAt = tNow;
				xiangEntryLastSeenAt = tNow;
				return true;
			}
			xiangEntryLastSeenAt = tNow;
			if (tNow - xiangEntrySeenAt < D6M_ENTRY_SETTLE_MS) return true;
			xiangEntrySeenAt = 0;
			xiangEntryLastSeenAt = 0;
			clickOperator(OP.XIANG_ENTRY, true);
			d6jueAnalysisLog('mark.opening.entry_click', { wait: D6M_ENTRY_SETTLE_MS });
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
			if (mapKind === 'xiang') {
				const tNow = now();
				if (!xiangSkillSeenAt || tNow - xiangSkillLastSeenAt > 500) {
					xiangSkillSeenAt = tNow;
					xiangSkillLastSeenAt = tNow;
					return true;
				}
				xiangSkillLastSeenAt = tNow;
				if (tNow - xiangSkillSeenAt < D6M_ENTRY_SETTLE_MS) return true;
				xiangSkillSeenAt = 0;
				xiangSkillLastSeenAt = 0;
			}
			clickRandomOpeningCard('skill');
			return true;
		}

		// 结算/统计残留：先点掉，再回到大厅。
		if (oper([OP.SETTLE_CI, OP.REWARD_JUE, OP.STATS_CI, OP.SETTLE_JUE, OP.STATS_XIANG], '六道印记_结算残留')) {
			return true;
		}

		// 宝匣必须先点右下「离开」，待主地图出现后才可放弃本局。
		if (chestLeave && now() - chestLeave.at >= D6M_CHEST_EXIT_TIMEOUT_MS) {
			const msg = '六道印记速刷：点击宝匣离开后未回到主地图，脚本停止';
			d6jueAnalysisLog('mark.chest.leave_timeout', { via: chestLeave.via, attempts: chestLeave.attempts });
			saveDebugShot('chest_leave_timeout');
			thisScript.myToast(msg, 5000);
			thisScript.rerun('__停止脚本__');
			return true;
		}
		if (handleChest()) return true;

		// 唤息只在主地图出现。
		let onMap = detect(OP.HUANXI_GOLD, '六道印记_主地图唤息_亮')
			|| detect(OP.HUANXI_GRAY, '六道印记_主地图唤息_暗')
			|| detect(OP.MAP_XIANG, '六道印记_香行域主地图');
		// 香行域唤息按钮的配色会随铃铛/主题变化，取点可能漏判；标题仍是「香行域」时直接读小地图兜底。
		if (!onMap && detect(OP.TITLE_XIANG, '六道印记_香行域标题') && readMapState()) {
			onMap = true;
			if (!xiangMapFallbackLogged) {
				xiangMapFallbackLogged = true;
				log('香行域主地图：唤息取点未命中，已改用小地图识别');
				d6jueAnalysisLog('mark.map.xiang_fallback', {});
			}
		}
		if (onMap) {
			ensureRunActive();
			chaosTitleSeenAt = 0;
			if (chestLeave) {
				const via = chestLeave.via;
				chestLeave = null;
				markTargetHandled('混沌宝匣', via);
			}
			return handleMap();
		}
		if (chestLeave) return true;

		// 事件岛
		if (handleIsland()) return true;

		// 点了节点 / 行已变化后，既不在主地图、也不认识任何事件岛：兜底放弃本局。
		if (nodeClick || rowChangedAt > 0) {
			if (!islandWaitSince) islandWaitSince = now();
			if (now() - islandWaitSince >= D6M_ISLAND_UNKNOWN_TIMEOUT_MS) {
				log('进入未知事件岛，直接放弃本局');
				d6jueAnalysisLog('mark.island.unknown', { row: lastMapSig, wait: now() - islandWaitSince });
				saveDebugShot('island_unknown', { row: lastMapSig });
				nodeClick = null;
				islandWaitSince = 0;
				rowChangedAt = 0;
				return startQuit('island_unknown');
			}
			return true;
		}

		return false;
	}
}

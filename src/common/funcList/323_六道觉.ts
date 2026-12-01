import { IFuncOrigin, IFuncOperatorOrigin, IFuncOperator } from '@/interface/IFunc';
import { Script } from '@/system/script';
import {
	analyzeD6Map as analyzeCommonD6Map,
	readD6MapIcons as readCommonD6MapIcons,
	warmUpD6Map as warmUpCommonD6Map,
	pickD6MapChoice,
	d6MapSlotIndex,
	d6MapColName,
	bitmapToImageData,
	ImageDataLike,
	D6MapNodeType,
	D6MapImageData,
	D6MapPin,
	D6MapNode,
	D6MapState,
	D6MapSlot,
	D6MapChoice,
	D6RawIconTemplate,
	D6MinimapRegion,
	D6MinimapOptions,
	D6ShapeFallbackContext,
	D6ShapeFallbackResult,
} from '@/common/d6Tools';
import {
	perfLogLine,
	d6AnalysisLog,
	d6AnalysisSetRun,
	d6AnalysisPath,
	d6PruneArtifacts,
	isD6DebugMode,
} from '@/common/d6Debug';

// const normal = -1; //定义常量
const left = 0;
const center = 1;
const right = 2;

const D6_LOGIC_VERSION = 'stepTransition1+clickDist1+buffSimilar1+buffWait4+clickSmall1+mapCache2+stepGuard1+clearedChaos1+twoRight1+buffCont1+huanxiDeduct2+buffFast1+battleFail1+initBuffRight1+mapFast1+settleReal2+buffFast2+postReward1+fastFlow2+refreshGuard1+openIntro2+shopRetry1+bannerFast1+huanxiAll1+mapRefine1+skillUnlock1+chaosWallet1+scaleFix1+logRotate1+shopCamera2+buffWait5+unknownDelay1';

// ===================== 一、六道觉小地图识别（原 d6jueMap） =====================
/**
 * 六道觉（323，孔雀国）右上角小地图识别与地图结构推断。
 *
 * 复用 @/common/d6Tools 的公共检测与通用模板（鏖战/混沌/神秘），本文件仅保留：
 * 1. 孔雀国独有亮色实机模板（宁息 / 绽放）；
 * 2. 宁息/绽放的图例梯度方向形状补判（用于实机模板未覆盖的变体）；
 * 3. 默认按孔雀国区域、阈值与模板调用公共引擎的兼容包装。
 *
 * 修改识别逻辑后必须运行 `npm run test:d6jue-map`，用例见 tools/d6jueMap/test/。
 */

export type {
	D6MapNodeType,
	D6MapImageData,
	D6MapPin,
	D6MapNode,
	D6MapState,
	D6MapSlot,
	D6MapChoice,
	D6RawIconTemplate,
	D6MinimapRegion,
	D6MinimapOptions,
	D6ShapeFallbackContext,
	D6ShapeFallbackResult,
};

export {
	D6_MAP_SLOTS,
	d6MapSlotFor,
	pickD6MapChoice,
	d6MapSlotIndex,
	d6MapColName,
} from '@/common/d6Tools';

/** 孔雀国右上角小地图识别区域（1280x720 开发坐标，含边界） */
export const D6_MINIMAP_DEV_REGION = { x0: 1060, y0: 0, x1: 1270, y1: 235 } as const;
const D6JUE_BRIGHT_MEAN_DEFAULT = 150;
const D6JUE_BRIGHT_MEAN_MIN = 135;
const D6JUE_BRIGHT_MEAN_MAX = 160;

export interface D6JueMinimapOptions extends Omit<D6MinimapOptions, 'region'> {
	region?: D6MinimapRegion;
	/** 禁用梯度形状补判 */
	disableShapeFallback?: boolean;
}

/** 宁息/绽放形状补判：梯度方向相关分数下限 */
const SHAPE_MIN_SCORE = 0.18;
/** 宁息/绽放形状补判：模板边缘被实际像素边缘覆盖的比例下限（实心色块覆盖率很低） */
const SHAPE_MIN_COVERAGE = 0.7;
/** 宁息/绽放形状补判：两者分数差下限，避免模棱两可时误判 */
const SHAPE_MIN_MARGIN = 0.015;

/**
 * 孔雀国独有亮色图标模板（宁息/绽放）：24x24 灰度内部区域。
 * 与 @/common/d6Tools 内置公共模板（鏖战/混沌/神秘）合并使用。
 */
const D6JUE_EXTRA_TEMPLATES: readonly D6RawIconTemplate[] = [
	{ key: 'ningxi_bright', type: '宁息', size: 24, data: '7d775c4542434244423f3f597a7b5c433f3c3a3837363838667c6850424443403e3d41597575563f3d3c3e3e3d3b3b395469745b4c42423d3d3f43576d6c513e3d3d41403f3d3c39495b69665547413c3d4046536f7064493d40403e3e3d3c3b424b5a675c4e42436084abb3bbbcbab3a182623f424242423d3f4b585f544d7db2ca4f3f54574b3e71cfb87f54454140413f424d5454504647988d4855554b459d7e3a3f4c433f3e4a4643465d574c45424a644c5251443a4a47433f40516d3d4b474644bce8b37850534b4a515149464b515a6ec4f4cd44444543418df9f9f9dfd3b79ea2a2a2a3bacaf0f6efef963f3e3f403f51aba4adc7eaf9f8eaddf0f2ede7c19bafa0503c414a433f5ad05558883a5863a1b499634646a5447bdf383952d8ac6958653ea1b2414750b3dba3404245cf7a3b61516c45729bd0bba5a1dfa0716075d4e4cd625b79a0cb939db9c8434765cf896dcfdcd3dcd6dad7d7d7d6c9d5d0dcb2599eb24654c6d8d35ac3e05245484a494c4d4c4b485edaa66ff3e3454863b19082cbce4a47434144474a4b46442fd0cd9693a243446a5c4c91d99a4548494647495d7c444241aad165455643454d435dbfd96a46494c494a52af8242424484d3a74f4f49766a415ec6c350474b4b456b92da6345494c6dcecc445149776a4671cbab4248484568bcc8d6515b565062bace684f48504c4ea8ca9649474545bfb89d9f6a955a4e52a1c6984f48484952cbbc814e474583c651a2a7aba0514c4890b3c64c45464889c2ad6a4c465e9e5664b4bbbb805c514e84adb783' },
	{ key: 'zhanfang_bright', type: '绽放', size: 24, data: '42355950288b786384a0d3d6cfddcfa2876070a02d384a2f4a3dca9a334eb1e3f5d6ac8f8891add6fae5b4502374d03f47425238aef2face5639282752342b3b61c8faf3b7555d40c05048b6fbd0722e25253a89f9af3c27252c6cd3fac74c3e9d44b4f4af3e29262540c4f8addccd672525274cb0f6b85331adfaac412a272528ccdd863467e4db262627283da8f2b27dfac4342e30433f43f1a32e262d8fe6573c442f2d38baf8ceeb694274d9e4edcde46e26262741cac9eaeaca8b4173e4e6934db6dab77b7ab0de68271d2755dab38282aed6b45492ea4d45c4c0322625338fa853cf4595b3392c2c358fcf4f50bd343eb8c12626252634acc9bbc6b2422b2a29268bca4b23832e35a4e24f292a29509b712782b55b2d2b293bd8ba3d28682f2e7ad9a54f216aba968a4199a6bb67353f99e49c332a642f2d2f7bcfe6d7db45306fd7762f3cdad5d6da92392b2a632f2f3885c6b16d9d96659dc1a2637b9e61a5cca8472b296a2f3288cc85392b4387a5832c98a890392c356dd5962d29962f3eabab4b2b2a2b2b81702d988d312b2b2c2bbab43f29bd2540afa32c2e2d2d40bcc7bbbbbb412a2c2c297abe453fd06244b8ba5f44374aa08952943260b342393848a3bd4d5fbcb6578bc1c8ac8aadbe682c2e2d3eb5c19a98c2c0876ca399bf8a3f5f7aafbea2b2642b2d324cb189b5b87b5d3c83ce54b8b67a4e41453b4abc9e462d3b88c73e3639353c68bec2627fb3a3674033373d96bc854483bc9c3f342e3563acb16eb65880b6ac80423d484a83b59cbb8d4f493c347ab7ba7849' },
];

/**
 * 宁息/绽放的“形状补充模板”。
 * 这两类目前没有小地图实机截图，先用 d6jue_map_now.png 玩法说明里的图例图标
 * 提取 24x24 灰度，再用梯度方向相关做补判。它只在 NCC 未命中时使用：
 * - 宁息/绽放的线条风格与图例不同，但轮廓方向一致，梯度方向相关不依赖颜色/明暗；
 * - 拿到实机小地图截图后，可把精确模板加到 D6JUE_EXTRA_TEMPLATES，形状补判会自动让位。
 */
const RAW_SHAPE_TEMPLATES: D6RawIconTemplate[] = [
	{ key: 'shape_ningxi', type: '宁息', size: 24, data: 'cccccccccccbc8bfb1a2a0a0a0a0a7b3bec8cbcccccccccccccccccbcac4bca596afc2c6c6c1ad95a4b8c3cacbccccccccccccc8c0b4b7a19a928ca9a387a397a2b1abb9c2c8c9cbccccccbea794807b779e97b1a4978a6b7276909eb3c2c2c5cbcccab3abcba087777075807c74717586a0cb9db2c0c0c2c8c6bca693d1dcdbd7c3b6b5b7b7c5d9dddbcf8fadbdc0c1c1b6a4927386a1b1c8d0dbd9dadad0caafa18d7d9cabb8c0b7a5abb581724e86905d70d5cc765e8481567487c0b2aabfb3a48a94c3bdb1c6b28995d6d19a8eb2ccb8bdc49794b2c4b4ad8e9cc063abcfafadb3b5b4b3acacd0a97ec1929bbdc6b4b29bb4c886b7c4627a827973737066c0b393c4aaa8c1c5b4b0a3a2726ecbaf7ca6ab958da08e74b0c3706f9ea6bbc4b4a99d8c63aec38d89a788879fab82818dc09c639ba5b7c3b5a8a08b64b5b781948d85b7c38873857cbeb168a1a1b4c3b5abab817cb6b1769288bca8b178898376b0ba748fb0b7c4b9b0a87992b8a2768fac9a75aca6958576a0b79384b5bec6bcb0a485a9b6858192ac649d90af988e808fb0a58dacbcc5bcaf9ba5acac788a868874757797728c8a7daaadb09fbac6bcb69599aa9e5d6d745f5a54614e5b786d59a1a890a0bfc6bbbaac8496a06679a4a1a1a19f9ea2a77167a3918bb5c3c5bbbbba997b98a5a19f9e9e9e9f9ea0a0a1a5967ea5bec1c5bbbbbbb59e81859e9b989a9b9b9a999f9e8b8ba5babfc2c5bdbcbcbcbab5a5907b787c7f7e7d7a839db2c0c1bfc1c5c6bdbec0bfbcbbbab5ab9f9e9c9a9fa7b7c1c5c6c3c0c0c1c2' },
	{ key: 'shape_zhanfang', type: '绽放', size: 24, data: 'bdb6b6b5b5b5b3b2b0ab9f9297aaacafb2b7b9b8bbb0a0a3b8b6b6b5b4b2aa9f988b837683878a8f9eaab4b4aba3a5b1b5b7b7b5afa49386787f916fa1719f7b808b95989fadb7b8b5b5b4b09f8b718f817391a8a8a59171908372819db4b7b8b5b4af9e86947483bccab6a59ca7bfc8ad6f828c89a6b3b7b6b3a18c806aa6d2ab826b7694706d88b9ca91688a8aa7b6b5a98a8087a7d28b727185d4c3c6746b76a8d4899c7d98b1b095886991ce796d7479ce9366a9b97378709ed0767386a2ab889580c1977aacc2bfbe5e7076c7bbc19e79b3a7848c94a2836895b376c7a37e95bc667c7cbe8f8bb8a97acf75748a98997cad906ac3736f6e89aea1a7807f7c8aaf6dbd8c9687946e65be7962c69470759a9868b78c7777b1ac6c99a96b7f8a9e78b76e647ac1a2a37d7fa07896a0abb97b7084ae798286756ab46d688db88d92988f948a9b9096b67d6383a86e79877767b07f6dbd8d7c7d7d956fa2757f6f9b9f5c9e956c798988699d946fb8727978879898967a716780a162b977898494726980a872aba58898ab5f686bb58b84a8947eb7676d879a8299729e9367879b95a5616971ab939a7f6dad838285989f98826975af84636469a98c689e966a6d6a9ca2687388a8a49c85897575b28d666266a4a595696e759ca06e97799cb3a5a0927963676da5a37963607762718fad906966788daab7a5a39f9077815a5778939ea195a2a4977b667c8193abb5b8a8a3a29d907c69885e676b6769647361837b8095abb7b8b8b6ada4a19e968577677b706f895d866a73859eafb7b9b9b9' },
];

interface ShapeTemplate {
	key: string;
	type: D6MapNodeType;
	size: number;
	gx: Float32Array;
	gy: Float32Array;
	mag: Float32Array;
}

interface GradientField {
	gx: Float32Array;
	gy: Float32Array;
	mag: Float32Array;
}

function buildGradientField(gray: Float32Array, size: number): GradientField {
	const gx = new Float32Array(size * size);
	const gy = new Float32Array(size * size);
	const mag = new Float32Array(size * size);
	for (let y = 1; y < size - 1; y++) {
		for (let x = 1; x < size - 1; x++) {
			const i = y * size + x;
			gx[i] = (gray[i - size + 1] + 2 * gray[i + 1] + gray[i + size + 1])
				- (gray[i - size - 1] + 2 * gray[i - 1] + gray[i + size - 1]);
			gy[i] = (gray[i + size - 1] + 2 * gray[i + size] + gray[i + size + 1])
				- (gray[i - size - 1] + 2 * gray[i - size] + gray[i - size + 1]);
			mag[i] = Math.sqrt(gx[i] * gx[i] + gy[i] * gy[i]);
		}
	}
	return { gx, gy, mag };
}

function buildShapeTemplate(raw: D6RawIconTemplate): ShapeTemplate {
	const size = raw.size;
	const gray = new Float32Array(size * size);
	for (let i = 0; i < gray.length; i++) {
		gray[i] = parseInt(raw.data.slice(i * 2, i * 2 + 2), 16) || 0;
	}
	const field = buildGradientField(gray, size);
	return { key: raw.key, type: raw.type, size, gx: field.gx, gy: field.gy, mag: field.mag };
}

const SHAPE_TEMPLATES: ShapeTemplate[] = RAW_SHAPE_TEMPLATES.map(buildShapeTemplate);

function buildPatchGradient(ctx: D6ShapeFallbackContext, cx: number, cy: number, size: number): GradientField | null {
	const half = size >> 1;
	const ox = (cx - ctx.region.x0) - half;
	const oy = (cy - ctx.region.y0) - half;
	if (ox < 0 || oy < 0 || ox + size > ctx.w || oy + size > ctx.h) return null;
	const gray = new Float32Array(size * size);
	const rgba = ctx.rgba;
	const iw = ctx.w;
	let di = 0;
	for (let y = 0; y < size; y++) {
		let si = ((oy + y) * iw + ox) * 4;
		for (let x = 0; x < size; x++) {
			gray[di++] = 0.299 * rgba[si] + 0.587 * rgba[si + 1] + 0.114 * rgba[si + 2];
			si += 4;
		}
	}
	return buildGradientField(gray, size);
}

/**
 * 梯度方向相关：只比较边缘方向，不比较颜色/明暗，因此图例图标（深色线条+浅色底）
 * 和小地图图标（金色线条+深色底）可以互相比对。
 */
function orientationScore(
	patch: GradientField,
	tpl: ShapeTemplate,
	dx: number,
	dy: number,
): { score: number; coverage: number } {
	const size = tpl.size;
	let num = 0;
	let den1 = 0;
	let den2 = 0;
	let templateEdges = 0;
	let matchedEdges = 0;
	for (let y = 2; y < size - 2; y++) {
		for (let x = 2; x < size - 2; x++) {
			const tx = x + dx;
			const ty = y + dy;
			if (tx < 2 || ty < 2 || tx >= size - 2 || ty >= size - 2) continue;
			const i = y * size + x;
			const j = ty * size + tx;
			const mb = tpl.mag[j];
			if (mb < 20) continue;
			templateEdges++;
			const ma = patch.mag[i];
			if (ma < 20) continue;
			matchedEdges++;
			const dot = patch.gx[i] * tpl.gx[j] + patch.gy[i] * tpl.gy[j];
			const cross = patch.gx[i] * tpl.gy[j] - patch.gy[i] * tpl.gx[j];
			// cos(2Δθ) = (dot² - cross²) / (|a|²|b|²)，对梯度正负不敏感
			const c2 = (dot * dot - cross * cross) / (ma * ma * mb * mb);
			num += ma * mb * c2;
			den1 += ma * ma;
			den2 += mb * mb;
		}
	}
	const denom = Math.sqrt(den1 * den2);
	return {
		score: denom > 1e-9 ? num / denom : -2,
		coverage: templateEdges > 0 ? matchedEdges / templateEdges : 0,
	};
}

/**
 * NCC 未命中时，用图例形状模板补判宁息/绽放。
 * 分数、模板边缘覆盖率、两者分差任一不满足都返回 null，保持 unknown。
 */
function classifyUnknownShape(
	ctx: D6ShapeFallbackContext,
	cx: number,
	cy: number,
): D6ShapeFallbackResult | null {
	const size = SHAPE_TEMPLATES[0].size;
	const patch = buildPatchGradient(ctx, cx, cy, size);
	if (!patch) return null;
	let best: { type: D6MapNodeType; score: number; coverage: number; template: string } | null = null;
	let secondScore = -2;
	for (let i = 0; i < SHAPE_TEMPLATES.length; i++) {
		const tpl = SHAPE_TEMPLATES[i];
		let score = -2;
		let coverage = 0;
		for (let dy = -3; dy <= 3; dy++) {
			for (let dx = -3; dx <= 3; dx++) {
				const result = orientationScore(patch, tpl, dx, dy);
				if (result.score > score) {
					score = result.score;
					coverage = result.coverage;
				}
			}
		}
		if (!best || score > best.score) {
			if (best) secondScore = best.score;
			best = { type: tpl.type, score, coverage, template: tpl.key };
		} else if (score > secondScore) {
			secondScore = score;
		}
	}
	if (
		best
		&& best.coverage >= SHAPE_MIN_COVERAGE
		&& best.score >= SHAPE_MIN_SCORE
		&& best.score - secondScore >= SHAPE_MIN_MARGIN
	) {
		return { type: best.type, score: best.score, template: best.template };
	}
	return null;
}

function withD6JueOptions(options?: D6JueMinimapOptions | D6MinimapRegion): D6MinimapOptions {
	if (options && (options as D6MinimapRegion).x0 !== undefined) {
		return {
			region: options as D6MinimapRegion,
			brightMeanDefault: D6JUE_BRIGHT_MEAN_DEFAULT,
			brightMeanMin: D6JUE_BRIGHT_MEAN_MIN,
			brightMeanMax: D6JUE_BRIGHT_MEAN_MAX,
			extraTemplates: D6JUE_EXTRA_TEMPLATES,
			shapeFallback: classifyUnknownShape,
		};
	}
	const opt = (options || {}) as D6JueMinimapOptions;
	return {
		region: opt.region || D6_MINIMAP_DEV_REGION,
		brightMeanDefault: opt.brightMeanDefault !== undefined ? opt.brightMeanDefault : D6JUE_BRIGHT_MEAN_DEFAULT,
		brightMeanMin: opt.brightMeanMin !== undefined ? opt.brightMeanMin : D6JUE_BRIGHT_MEAN_MIN,
		brightMeanMax: opt.brightMeanMax !== undefined ? opt.brightMeanMax : D6JUE_BRIGHT_MEAN_MAX,
		excludeKeys: opt.excludeKeys,
		minRefineScore: opt.minRefineScore,
		goldMinLum: opt.goldMinLum,
		maxCandidateX: opt.maxCandidateX,
		extraTemplates: opt.extraTemplates
			? D6JUE_EXTRA_TEMPLATES.concat(opt.extraTemplates)
			: D6JUE_EXTRA_TEMPLATES,
		shapeFallback: opt.shapeFallback !== undefined
			? opt.shapeFallback
			: (opt.disableShapeFallback ? undefined : classifyUnknownShape),
	};
}

/**
 * 识别孔雀国小地图并返回当前可进入的下一层节点。
 * 复用 @/common/d6Tools，并默认启用孔雀国模板（宁息/绽放）与图例形状补判。
 */
export function analyzeD6Map(
	image: D6MapImageData,
	options?: D6JueMinimapOptions | D6MinimapRegion,
): D6MapState | null {
	return analyzeCommonD6Map(image, withD6JueOptions(options));
}

/**
 * 在指定网格中心匹配图标，默认附带孔雀国独有模板。
 */
export function readD6MapIcons(
	image: D6MapImageData,
	region: D6MinimapRegion,
	points: D6MapPin[],
	options?: { extraTemplates?: readonly D6RawIconTemplate[]; excludeKeys?: string[] },
): { type: D6MapNodeType; score: number }[] {
	return readCommonD6MapIcons(image, region, points, {
		extraTemplates: options && options.extraTemplates
			? D6JUE_EXTRA_TEMPLATES.concat(options.extraTemplates)
			: D6JUE_EXTRA_TEMPLATES,
		excludeKeys: options && options.excludeKeys,
	});
}

/**
 * 预热孔雀国小地图识别。
 */
export function warmUpD6Map(options?: D6JueMinimapOptions | D6MinimapRegion): void {
	warmUpCommonD6Map(withD6JueOptions(options));
}

// ===================== 二、主场景横幅锚点（原 d6jueBanner） =====================
/**
 * 主场景岛屿横幅锚点。
 *
 * 只使用画面特征，不做 OCR：
 *   - 岛屿名字是竖排白字，带深色描边/半透明深色底；
 *   - 名字上方可能有金色/红色徽章，本模块不依赖徽章；
 *   - 取“最下面一段白色文字”的中心作为点击锚点，避开上方徽章和鬼角。
 *
 * 传入的 image 已经是目标选择位扩区后的截图，slotCenter 是选择位中心在
 * 该图中的局部坐标（开发分辨率 1280x720 下）。
 */
export interface D6BannerAnchor {
	/** 点击锚点（局部坐标） */
	x: number;
	y: number;
	/** 文字段宽高 */
	w: number;
	h: number;
	/** 匹配打分，仅用于日志 */
	score: number;
}

/** 把屏幕分辨率截图缩到接近 1280x720，复用离线调好的阈值。 */
export function downsampleD6BannerImage(image: ImageDataLike, factor: number): ImageDataLike {
	if (!(factor > 1.001)) return image;
	const srcW = image.width;
	const srcH = image.height;
	const src = image.data;
	const w = Math.max(1, Math.floor(srcW / factor));
	const h = Math.max(1, Math.floor(srcH / factor));
	const data = new Uint8ClampedArray(w * h * 4);
	// 预计算 x 方向映射，避免内层循环重复调用 Math.floor/min/max
	const sx0Map = new Int32Array(w);
	const sx1Map = new Int32Array(w);
	for (let x = 0; x < w; x++) {
		const s0 = Math.floor(x * factor);
		let s1 = Math.floor((x + 1) * factor);
		if (s1 <= s0) s1 = s0 + 1;
		if (s1 > srcW) s1 = srcW;
		sx0Map[x] = s0;
		sx1Map[x] = s1;
	}
	for (let y = 0; y < h; y++) {
		const sy0 = Math.floor(y * factor);
		let sy1 = Math.floor((y + 1) * factor);
		if (sy1 <= sy0) sy1 = sy0 + 1;
		if (sy1 > srcH) sy1 = srcH;
		const dstRow = y * w;
		for (let x = 0; x < w; x++) {
			const sx0 = sx0Map[x];
			const sx1 = sx1Map[x];
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			let n = 0;
			for (let sy = sy0; sy < sy1; sy++) {
				let k = (sy * srcW + sx0) * 4;
				for (let sx = sx0; sx < sx1; sx++) {
					r += src[k];
					g += src[k + 1];
					b += src[k + 2];
					a += src[k + 3];
					k += 4;
					n++;
				}
			}
			const d = (dstRow + x) * 4;
			if (n > 0) {
				const inv = 1 / n;
				data[d] = r * inv;
				data[d + 1] = g * inv;
				data[d + 2] = b * inv;
				data[d + 3] = a * inv;
			}
		}
	}
	return { width: w, height: h, data };
}

export function detectD6BannerAnchor(image: ImageDataLike, slotCenter: [number, number]): D6BannerAnchor | null {
	const W = image.width;
	const H = image.height;
	if (W < 20 || H < 20) return null;

	const data = image.data;
	const total = W * H;
	const iw = W + 1;
	// 单遍融合：计算白字稀疏表 + 深色像素积分图（省掉 dark 数组、第二遍全图遍历与 11 万次 Math.max/min）
	const integral = new Int32Array(iw * (H + 1));
	const brightX = new Int16Array(total);
	const brightY = new Int16Array(total);
	let brightCount = 0;
	let k = 0;
	for (let y = 0; y < H; y++) {
		let rowSum = 0;
		const prevIntRow = y * iw;
		const curIntRow = prevIntRow + iw;
		for (let x = 0; x < W; x++) {
			const r = data[k];
			const g = data[k + 1];
			const b = data[k + 2];
			k += 4;
			const l1000 = 299 * r + 587 * g + 114 * b;
			if (l1000 <= 118000) {
				rowSum++;
			} else if (l1000 >= 175000) {
				let max = r;
				let min = r;
				if (g > max) max = g;
				else if (g < min) min = g;
				if (b > max) max = b;
				else if (b < min) min = b;
				// 白字要求足够亮且接近中性白；雪地偏蓝，饱和度稍高
				if (max - min <= 48) {
					brightX[brightCount] = x;
					brightY[brightCount] = y;
					brightCount++;
				}
			}
			integral[curIntRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
		}
	}
	if (brightCount < 14) return null;

	// 只遍历稀疏白字像素，内联 7x7 深色描边积分图查询，同时收集 mask 稀疏坐标
	const mask = new Uint8Array(total);
	const maskX = new Int16Array(brightCount);
	const maskY = new Int16Array(brightCount);
	let maskCount = 0;
	for (let i = 0; i < brightCount; i++) {
		const x = brightX[i];
		const y = brightY[i];
		const ax = x > 3 ? x - 3 : 0;
		const ay = y > 3 ? y - 3 : 0;
		const bx1 = x + 4 < W ? x + 4 : W;
		const by1 = y + 4 < H ? y + 4 : H;
		const ayRow = ay * iw;
		const byRow = by1 * iw;
		const dc = integral[byRow + bx1] - integral[ayRow + bx1] - integral[byRow + ax] + integral[ayRow + ax];
		if (dc >= 3) {
			mask[y * W + x] = 1;
			maskX[maskCount] = x;
			maskY[maskCount] = y;
			maskCount++;
		}
	}
	if (maskCount < 14) return null;

	// 8 邻域连通域：只遍历稀疏 mask 点；用 mask[idx]=2 原地标记已访问，省掉 vis 全图数组并大幅缩减队列内存
	const qx = new Int16Array(maskCount);
	const qy = new Int16Array(maskCount);
	const comps: Array<{ minx: number; maxx: number; miny: number; maxy: number; w: number; h: number; area: number }> = [];
	const maxXBound = W - 1;
	const maxYBound = H - 1;
	for (let m = 0; m < maskCount; m++) {
		const sx = maskX[m];
		const sy = maskY[m];
		const sIdx = sy * W + sx;
		if (mask[sIdx] !== 1) continue;
		let head = 0;
		let tail = 0;
		qx[tail] = sx;
		qy[tail] = sy;
		tail++;
		mask[sIdx] = 2;
		let minx = sx;
		let maxx = sx;
		let miny = sy;
		let maxy = sy;
		let area = 0;
		while (head < tail) {
			const cx = qx[head];
			const cy = qy[head];
			head++;
			area++;
			if (cx < minx) minx = cx;
			if (cx > maxx) maxx = cx;
			if (cy < miny) miny = cy;
			if (cy > maxy) maxy = cy;
			const y0 = cy > 0 ? cy - 1 : 0;
			const y1 = cy < maxYBound ? cy + 1 : maxYBound;
			const x0 = cx > 0 ? cx - 1 : 0;
			const x1 = cx < maxXBound ? cx + 1 : maxXBound;
			for (let ny = y0; ny <= y1; ny++) {
				const nrow = ny * W;
				for (let nx = x0; nx <= x1; nx++) {
					const ni = nrow + nx;
					if (mask[ni] === 1) {
						mask[ni] = 2;
						qx[tail] = nx;
						qy[tail] = ny;
						tail++;
					}
				}
			}
		}
		const w = maxx - minx + 1;
		const h = maxy - miny + 1;
		if (area < 10 || w > 55 || h > 110) continue;
		comps.push({ minx, maxx, miny, maxy, w, h, area });
	}
	if (!comps.length) return null;

	// 同一字符的笔画、以及上下相邻字符合并成竖排文字块
	const blocks = comps.map(c => ({ ...c }));
	let merged = true;
	while (merged) {
		merged = false;
		outer:
		for (let i = 0; i < blocks.length; i++) {
			for (let j = i + 1; j < blocks.length; j++) {
				const a = blocks[i];
				const b = blocks[j];
				const acx = (a.minx + a.maxx) / 2;
				const bcx = (b.minx + b.maxx) / 2;
				const overlap = Math.min(a.maxx, b.maxx) - Math.max(a.minx, b.minx) + 1;
				const minW = Math.min(a.w, b.w);
				const gapY = Math.max(0, Math.max(a.miny, b.miny) - Math.min(a.maxy, b.maxy) - 1);
				const widthRatio = Math.max(a.w, b.w) / Math.max(1, minW);
				const aligned = overlap >= minW * 0.3 || Math.abs(acx - bcx) <= 12;
				if (!aligned || gapY > 20 || widthRatio > 2.6) continue;
				const n = {
					minx: Math.min(a.minx, b.minx),
					maxx: Math.max(a.maxx, b.maxx),
					miny: Math.min(a.miny, b.miny),
					maxy: Math.max(a.maxy, b.maxy),
					area: a.area + b.area,
					w: 0,
					h: 0,
				};
				n.w = n.maxx - n.minx + 1;
				n.h = n.maxy - n.miny + 1;
				blocks.splice(j, 1);
				blocks[i] = n;
				merged = true;
				break outer;
			}
		}
	}

	// 过滤：竖排、窄、够高；过矮的可能是单个字/徽章
	const candidates: Array<{
		minx: number; maxx: number; miny: number; maxy: number; w: number; h: number; area: number;
		cx: number; cy: number; aspect: number; fill: number; dist: number; score: number;
	}> = [];
	for (const b of blocks) {
		if (b.w < 8 || b.w > 60 || b.h < 28 || b.h > 220) continue;
		const aspect = b.h / b.w;
		if (aspect < 1.15) continue;
		const fill = b.area / (b.w * b.h);
		if (fill < 0.12) continue;
		const cx = (b.minx + b.maxx) / 2;
		const cy = (b.miny + b.maxy) / 2;
		const ddx = cx - slotCenter[0];
		const ddy = cy - slotCenter[1];
		const dist = Math.sqrt(ddx * ddx + ddy * ddy);
		const score = b.area * Math.min(2.5, aspect) * (0.6 + fill);
		candidates.push({ ...b, cx, cy, aspect, fill, dist, score });
	}
	if (!candidates.length) return null;

	// 横幅一般在选择位附近；用距离做轻微惩罚，避免命中远处的 UI 文字
	candidates.sort((a, b) => {
		const sa = a.score / (1 + a.dist / 55);
		const sb = b.score / (1 + b.dist / 55);
		return sb - sa;
	});
	const best = candidates[0];

	// 在合并块内找“最下面的一段白色文字行”，避开上方徽章/鬼角。
	const rows: Array<{ y: number; count: number; minx: number; maxx: number }> = [];
	for (let y = best.miny; y <= best.maxy; y++) {
		let count = 0;
		let minx = W;
		let maxx = -1;
		for (let x = best.minx; x <= best.maxx; x++) {
			if (!mask[y * W + x]) continue;
			count++;
			if (x < minx) minx = x;
			if (x > maxx) maxx = x;
		}
		rows.push({ y, count, minx, maxx });
	}
	const runs: Array<{ miny: number; maxy: number; minx: number; maxx: number; white: number }> = [];
	let run: { miny: number; maxy: number; minx: number; maxx: number; white: number } | null = null;
	for (const row of rows) {
		const good = row.count >= 2 && row.maxx - row.minx + 1 >= 6;
		if (!good) {
			if (run) {
				runs.push(run);
				run = null;
			}
			continue;
		}
		if (!run) {
			run = { miny: row.y, maxy: row.y, minx: row.minx, maxx: row.maxx, white: row.count };
		} else {
			run.maxy = row.y;
			run.minx = Math.min(run.minx, row.minx);
			run.maxx = Math.max(run.maxx, row.maxx);
			run.white += row.count;
		}
	}
	if (run) runs.push(run);

	const textRuns = runs.filter(r => {
		const rw = r.maxx - r.minx + 1;
		const rh = r.maxy - r.miny + 1;
		return rh >= 14 && rw >= 8 && r.white >= 14;
	});
	if (!textRuns.length) return null;

	// 取最下面的一段（名字最后一个字）；若最后一段太矮，向上合并一段
	textRuns.sort((a, b) => b.maxy - a.maxy);
	let text = textRuns[0];
	for (let i = 1; i < textRuns.length; i++) {
		const r = textRuns[i];
		const gap = text.miny - r.maxy - 1;
		if (gap <= 4 && text.maxy - r.miny + 1 <= 110) {
			text = {
				minx: Math.min(text.minx, r.minx),
				maxx: Math.max(text.maxx, r.maxx),
				miny: r.miny,
				maxy: text.maxy,
				white: text.white + r.white,
			};
		}
	}
	const textW = text.maxx - text.minx + 1;
	const textH = text.maxy - text.miny + 1;
	return {
		x: (text.minx + text.maxx) / 2,
		y: (text.miny + text.maxy) / 2,
		w: textW,
		h: textH,
		score: best.score,
	};
}

// ===================== 三、回合数字模板识别（原 d6jueStepDigits / d6jueStepCounter） =====================
// 自动提取自 1280x720 实机截图：右上角「X回合后迎战迦摩天」的橙色数字。
// 模板尺寸 12x16，每行 12 bit；运行时用同尺寸二值化字形做汉明距离匹配。
export const D6_STEP_DIGIT_W = 12;
export const D6_STEP_DIGIT_H = 16;
export const D6_STEP_DIGIT_TEMPLATES: { [digit: string]: number[][] } = {
	'0': [
		[504, 504, 776, 1542, 1542, 1542, 1542, 1542, 1542, 1542, 1542, 1542, 1550, 526, 984, 224],
		[504, 504, 776, 1540, 1540, 1540, 1540, 1543, 1543, 1540, 1540, 1540, 1548, 780, 920, 224],
	],
	'1': [
		[192, 192, 240, 176, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128],
		[192, 192, 240, 176, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128],
	],
	'2': [
		[508, 508, 903, 899, 896, 896, 896, 896, 448, 448, 96, 56, 28, 28, 1023, 2047],
	],
	'3': [
		[32, 32, 248, 142, 390, 192, 112, 240, 400, 400, 256, 768, 384, 390, 254, 56],
		// 1280x720 实机「13回合后迎战迦摩天」：背景橙光更亮时 3 的笔画更粗，
		// 只靠上一条模板会和 5 混淆（5 diff=40，3 diff=49）。
		[504, 504, 780, 772, 384, 240, 240, 496, 768, 512, 1536, 1536, 512, 775, 508, 120],
	],
	'4': [
		[384, 384, 384, 480, 496, 496, 400, 408, 398, 398, 910, 1022, 384, 384, 384, 384],
		[384, 384, 384, 480, 496, 496, 400, 408, 398, 398, 1006, 1022, 392, 392, 384, 384],
	],
	'5': [
		[256, 256, 1016, 24, 24, 24, 248, 1016, 768, 768, 512, 512, 768, 910, 504, 112],
		[256, 256, 508, 28, 28, 28, 252, 508, 768, 768, 768, 768, 768, 908, 508, 48],
	],
	'6': [
		[480, 480, 240, 24, 14, 14, 14, 510, 782, 1550, 1542, 1542, 1542, 526, 1016, 32],
		[480, 480, 240, 24, 14, 14, 14, 510, 782, 1550, 1542, 1542, 1542, 526, 1016, 32],
	],
	'7': [
		[1008, 1008, 894, 768, 768, 768, 384, 384, 128, 128, 224, 224, 112, 112, 112, 16],
	],
	'8': [
		[508, 508, 903, 515, 903, 903, 476, 504, 988, 988, 903, 1539, 1539, 1539, 519, 924],
		[508, 508, 903, 899, 903, 903, 476, 508, 1020, 1020, 903, 1539, 1539, 1539, 903, 988],
	],
	'9': [
		[508, 508, 903, 1539, 1539, 1539, 1539, 1927, 1980, 1980, 896, 896, 448, 448, 480, 124],
		[508, 508, 903, 515, 1539, 1539, 1539, 1927, 1980, 1980, 896, 896, 448, 448, 480, 124],
	],
};

/**
 * 识别主地图右上角「X回合后迎战迦摩天」里的橙色数字 X。
 *
 * 只做 0~9 的数字模板匹配，不走 OCR：
 *   1. 橙色阈值取数字笔画；
 *   2. 连通域 + 合并同一数字被阈值拆开的笔画；
 *   3. 每个数字归一化到 12x16 二值模板，和 0~9 模板做汉明距离；
 *   4. 返回 0~20 的 X，失败返回 null。
 *
 * 传入 image 是右上角数字区域的小截图。
 */
export interface D6StepCounterResult {
	value: number;
	digits: string;
	confidence: number;
}

interface Component {
	minx: number;
	maxx: number;
	miny: number;
	maxy: number;
	area: number;
}

const TEMPLATE_PIXELS = D6_STEP_DIGIT_W * D6_STEP_DIGIT_H;
const MAX_DIGIT_DIFF = 56;

function buildOrangeMask(image: ImageDataLike): Uint8Array {
	const W = image.width;
	const H = image.height;
	const mask = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			const i = (y * W + x) * 4;
			const r = image.data[i];
			const g = image.data[i + 1];
			const b = image.data[i + 2];
			// 回合数字是偏橙的金色；白字和蓝色背景都会被排除
			if (r > 140 && g > 105 && b < 135 && r - b > 30 && g - b > 20) {
				mask[y * W + x] = 1;
			}
		}
	}
	return mask;
}

function findComponents(mask: Uint8Array, W: number, H: number): Component[] {
	const vis = new Uint8Array(W * H);
	const qx = new Int32Array(W * H);
	const qy = new Int32Array(W * H);
	const out: Component[] = [];
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			const idx = y * W + x;
			if (!mask[idx] || vis[idx]) continue;
			let head = 0;
			let tail = 0;
			qx[tail] = x;
			qy[tail] = y;
			tail++;
			vis[idx] = 1;
			let minx = x;
			let maxx = x;
			let miny = y;
			let maxy = y;
			let area = 0;
			while (head < tail) {
				const cx = qx[head];
				const cy = qy[head];
				head++;
				area++;
				if (cx < minx) minx = cx;
				if (cx > maxx) maxx = cx;
				if (cy < miny) miny = cy;
				if (cy > maxy) maxy = cy;
				const neighbors = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
				for (const [nx, ny] of neighbors) {
					if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
					const ni = ny * W + nx;
					if (!mask[ni] || vis[ni]) continue;
					vis[ni] = 1;
					qx[tail] = nx;
					qy[tail] = ny;
					tail++;
				}
			}
			out.push({ minx, maxx, miny, maxy, area });
		}
	}
	return out;
}

function mergeComponents(components: Component[], W: number, H: number): Component[] {
	const minArea = 6;
	const arr = components
		.filter(c => {
			const w = c.maxx - c.minx + 1;
			const h = c.maxy - c.miny + 1;
			return c.area >= minArea && w >= 2 && h >= 4 && h <= Math.max(18, H * 0.75);
		})
		.map(c => ({ ...c }));
	let changed = true;
	while (changed) {
		changed = false;
		outer:
		for (let i = 0; i < arr.length; i++) {
			for (let j = i + 1; j < arr.length; j++) {
				const a = arr[i];
				const b = arr[j];
				const overlapX = Math.min(a.maxx, b.maxx) - Math.max(a.minx, b.minx) + 1;
				const gapX = Math.max(0, Math.max(a.minx, b.minx) - Math.min(a.maxx, b.maxx) - 1);
				const overlapY = Math.min(a.maxy, b.maxy) - Math.max(a.miny, b.miny) + 1;
				if ((overlapX > 0 || gapX <= 2) && overlapY > 0) {
					arr[i] = {
						minx: Math.min(a.minx, b.minx),
						maxx: Math.max(a.maxx, b.maxx),
						miny: Math.min(a.miny, b.miny),
						maxy: Math.max(a.maxy, b.maxy),
						area: a.area + b.area,
					};
					arr.splice(j, 1);
					changed = true;
					break outer;
				}
			}
		}
	}
	return arr.sort((a, b) => a.minx - b.minx);
}

function normalizeGlyph(mask: Uint8Array, W: number, b: Component): Uint8Array {
	const w = b.maxx - b.minx + 1;
	const h = b.maxy - b.miny + 1;
	const out = new Uint8Array(TEMPLATE_PIXELS);
	const scale = Math.min(D6_STEP_DIGIT_W / w, D6_STEP_DIGIT_H / h);
	const nw = Math.max(1, Math.round(w * scale));
	const nh = Math.max(1, Math.round(h * scale));
	const ox = Math.floor((D6_STEP_DIGIT_W - nw) / 2);
	const oy = Math.floor((D6_STEP_DIGIT_H - nh) / 2);
	for (let y = 0; y < nh; y++) {
		for (let x = 0; x < nw; x++) {
			const sx = b.minx + Math.floor(x * w / nw);
			const sy = b.miny + Math.floor(y * h / nh);
			if (mask[sy * W + sx]) out[(oy + y) * D6_STEP_DIGIT_W + (ox + x)] = 1;
		}
	}
	return out;
}

function templateDiff(glyph: Uint8Array, template: number[]): number {
	let diff = 0;
	for (let y = 0; y < D6_STEP_DIGIT_H; y++) {
		let row = 0;
		for (let x = 0; x < D6_STEP_DIGIT_W; x++) {
			if (glyph[y * D6_STEP_DIGIT_W + x]) row |= 1 << x;
		}
		let v = row ^ (template[y] || 0);
		while (v) {
			diff += v & 1;
			v >>>= 1;
		}
	}
	return diff;
}

function recognizeDigit(glyph: Uint8Array): { digit: string; diff: number } | null {
	let best: { digit: string; diff: number } | null = null;
	for (const digit of Object.keys(D6_STEP_DIGIT_TEMPLATES)) {
		for (const template of D6_STEP_DIGIT_TEMPLATES[digit]) {
			const diff = templateDiff(glyph, template);
			if (!best || diff < best.diff) best = { digit, diff };
		}
	}
	if (!best || best.diff > MAX_DIGIT_DIFF) return null;
	return best;
}

export function recognizeD6StepCounter(image: ImageDataLike): D6StepCounterResult | null {
	if (!image || image.width < 8 || image.height < 8) return null;
	const mask = buildOrangeMask(image);
	const comps = mergeComponents(findComponents(mask, image.width, image.height), image.width, image.height);
	// 回合数只有 1~2 位；多出来的通常是背景橙色装饰，直接放弃本次读数。
	if (comps.length < 1 || comps.length > 2) return null;

	const glyphs = comps.map(c => normalizeGlyph(mask, image.width, c));
	const digits = glyphs.map(g => recognizeDigit(g));
	if (digits.some(d => !d)) return null;

	let text = '';
	let totalDiff = 0;
	for (const d of digits) {
		if (!d) return null;
		text += d.digit;
		totalDiff += d.diff;
	}
	const value = parseInt(text, 10);
	if (isNaN(value) || value < 0 || value > 20) return null;
	return {
		value,
		digits: text,
		confidence: 1 - totalDiff / (TEMPLATE_PIXELS * glyphs.length),
	};
}

// ===================== 四、步数状态机（原 d6jueStepTracker） =====================
/**
 * 六道觉步数状态机（纯逻辑，不依赖 Auto.js / 截图 / OCR）。
 *
 * 设计目标：
 * 1. 步数推进以“地图行推进”为主：点击岛屿 -> 观测到岛屿界面（或计数器下降）
 *    -> 下一次稳定、完整解析的小地图 -> 剩余步数 -1。
 * 2. 单次地图签名变化不能直接算一步：转场帧、气泡/动画抖动、连续两行结构
 *    完全相同都会误判。因此只有“岛屿证据 + 稳定新行”才计数。
 * 3. 回合数字模板读数只做校验/恢复：
 *    - 开局/中途接手时用来初始化；
 *    - 比当前步数低且连续两次一致时接受（补漏读）；大跳变/疑似丢前导 1 时要求三次；
 *    - 比当前步数高时忽略（旧值/误读），绝不把步数往回加。
 * 4. 岛屿 key 用独立自增序号，不用 stepLeft 反推；点击失败重试沿用同一序号。
 * 5. 绽放固定在第 5/10/15/20 步：可达行出现绽放但步号不是倍数时，优先记录；
 *    只允许“少算”方向的安全纠偏。
 *
 * 修改本模块后必须运行：npm run test:d6jue-step
 */

export type D6StepPhase = 'map' | 'pending';

export interface D6StepTrackerOptions {
	/** 总步数，孔雀国为 20 */
	totalSteps: number;
	/** 同一行地图结构至少保持多久才视为稳定 */
	settleMs: number;
	/** 点击后同一行/同一画面保持多久才允许重试（未离图） */
	retryMinMs: number;
	/** 点击后地图画面哈希变化时，延长到多久才允许重试 */
	retryHashChangedMs: number;
	/** 没有岛屿证据、但地图行已变化且稳定多久后，允许弱确认 */
	weakRowMs: number;
	/** 计数器最低置信度 */
	counterMinConfidence: number;
	/** 绽放固定间隔（5 步） */
	bloomEvery: number;
	/** 绽放纠偏允许的最大步号差 */
	bloomFixMaxGap: number;
	/** 两次相同计数器读数允许的最大间隔 */
	counterConfirmGapMs: number;
}

export interface D6StepMapObservation {
	time: number;
	/** 地图行量化指纹（类型 + 量化坐标 + 定位针） */
	rowKey: string;
	/** 是否完整解析：1~4 个已知节点，无 unknown */
	valid: boolean;
	/** 小地图画面哈希，用于识别转场动画 */
	mapHash?: string;
	/** 当前可达行是否包含绽放 */
	bloom?: boolean;
}

export interface D6StepUpdate {
	left: number;
	consumed: number;
	islandSeq: number;
	stepNo: number;
	phase: D6StepPhase;
	pending: boolean;
	committed: boolean;
	stable: boolean;
	/** 当前阶段可用的稳定信号：归图阶段看归图后的稳定时间，其余看行稳定时间 */
	settled: boolean;
	/** 距离稳定还差多少毫秒（0 表示已稳定）；供运行时精确 sleep，避免多次轮询 */
	waitMs: number;
	confirmed: boolean;
	retry: boolean;
	reason: string;
	evidence: string;
	elapsed: number;
	alerts: string[];
	leftBefore: number;
}

export interface D6StepCounterUpdate {
	accepted: boolean;
	committed: boolean;
	confirmed: boolean;
	left: number;
	consumed: number;
	islandSeq: number;
	stepNo: number;
	leftBefore: number;
	leftAfter: number;
	reason: string;
	alerts: string[];
}

const DEFAULT_OPTIONS: D6StepTrackerOptions = {
	totalSteps: 20,
	settleMs: 1000,
	retryMinMs: 4000,
	retryHashChangedMs: 8000,
	weakRowMs: 3500,
	counterMinConfidence: 0.55,
	bloomEvery: 5,
	bloomFixMaxGap: 2,
	counterConfirmGapMs: 2000,
};

function clamp(value: number, min: number, max: number): number {
	if (value < min) return min;
	if (value > max) return max;
	return value;
}

export class D6StepTracker {
	private opts: D6StepTrackerOptions;

	private leftValue: number;
	private consumedValue: number;
	private seqValue: number;
	private initializedValue: boolean;

	private phaseValue: D6StepPhase;
	private pendingRowKey: string;
	private pendingHash: string;
	private pendingTime: number;
	private pendingLeft: number;
	private committedValue: boolean;
	private evidenceValue: string;
	/** 已离图后第一次看到地图的时间/行：归图也要重新稳定，避免在回图动画/输入锁里点击 */
	private returnRowKey: string;
	private returnSince: number;

	private seenRowKey: string;
	private seenSince: number;
	private seenValid: boolean;
	/** 当前稳定地图行是否包含绽放，用于防止计数器把绽放步纠偏回去 */
	private currentBloomValue: boolean;

	private counterCandidateValue: number;
	private counterCandidateTime: number;
	private counterCandidateCount: number;

	/** 计数器持续偏高（计算值偏小）的候选：必须跨不同地图行连续成立才纠正 */
	private higherRowKey: string;
	private higherDelta: number;
	private higherRowCount: number;
	/** 最近一次 weak_row 确认前的快照；计数器证明没推进时用于回滚 */
	private weakSnapshot: { left: number; consumed: number; seq: number } | null;

	constructor(options?: Partial<D6StepTrackerOptions>) {
		this.opts = {
			totalSteps: options && options.totalSteps !== undefined ? options.totalSteps : DEFAULT_OPTIONS.totalSteps,
			settleMs: options && options.settleMs !== undefined ? options.settleMs : DEFAULT_OPTIONS.settleMs,
			retryMinMs: options && options.retryMinMs !== undefined ? options.retryMinMs : DEFAULT_OPTIONS.retryMinMs,
			retryHashChangedMs: options && options.retryHashChangedMs !== undefined
				? options.retryHashChangedMs
				: DEFAULT_OPTIONS.retryHashChangedMs,
			weakRowMs: options && options.weakRowMs !== undefined ? options.weakRowMs : DEFAULT_OPTIONS.weakRowMs,
			counterMinConfidence: options && options.counterMinConfidence !== undefined
				? options.counterMinConfidence
				: DEFAULT_OPTIONS.counterMinConfidence,
			bloomEvery: options && options.bloomEvery !== undefined ? options.bloomEvery : DEFAULT_OPTIONS.bloomEvery,
			bloomFixMaxGap: options && options.bloomFixMaxGap !== undefined
				? options.bloomFixMaxGap
				: DEFAULT_OPTIONS.bloomFixMaxGap,
			counterConfirmGapMs: options && options.counterConfirmGapMs !== undefined
				? options.counterConfirmGapMs
				: DEFAULT_OPTIONS.counterConfirmGapMs,
		};
		this.leftValue = this.opts.totalSteps;
		this.consumedValue = 0;
		this.seqValue = 0;
		this.initializedValue = true;
		this.phaseValue = 'map';
		this.clearPending();
		this.seenRowKey = '';
		this.seenSince = 0;
		this.seenValid = false;
		this.currentBloomValue = false;
		this.returnRowKey = '';
		this.returnSince = 0;
		this.clearCounterCandidate();
		this.higherRowKey = '';
		this.higherDelta = 0;
		this.higherRowCount = 0;
		this.weakSnapshot = null;
	}

	configure(options?: Partial<D6StepTrackerOptions>): void {
		if (!options) return;
		if (options.totalSteps !== undefined) this.opts.totalSteps = options.totalSteps;
		if (options.settleMs !== undefined) this.opts.settleMs = options.settleMs;
		if (options.retryMinMs !== undefined) this.opts.retryMinMs = options.retryMinMs;
		if (options.retryHashChangedMs !== undefined) this.opts.retryHashChangedMs = options.retryHashChangedMs;
		if (options.weakRowMs !== undefined) this.opts.weakRowMs = options.weakRowMs;
		if (options.counterMinConfidence !== undefined) this.opts.counterMinConfidence = options.counterMinConfidence;
		if (options.bloomEvery !== undefined) this.opts.bloomEvery = options.bloomEvery;
		if (options.bloomFixMaxGap !== undefined) this.opts.bloomFixMaxGap = options.bloomFixMaxGap;
		if (options.counterConfirmGapMs !== undefined) this.opts.counterConfirmGapMs = options.counterConfirmGapMs;
		this.leftValue = clamp(this.leftValue, 0, this.opts.totalSteps);
		this.consumedValue = this.opts.totalSteps - this.leftValue;
		if (this.seqValue < this.consumedValue) this.seqValue = this.consumedValue;
	}

	/**
	 * 重置本局。initialized=false 表示这是中途接手：允许计数器用较低的读数初始化。
	 */
	reset(left?: number, initialized?: boolean, time?: number): void {
		const initialLeft = left === undefined ? this.opts.totalSteps : clamp(left, 0, this.opts.totalSteps);
		this.leftValue = initialLeft;
		this.consumedValue = this.opts.totalSteps - initialLeft;
		this.seqValue = this.consumedValue;
		this.initializedValue = initialized === undefined ? true : !!initialized;
		this.phaseValue = 'map';
		this.clearPending();
		this.seenRowKey = '';
		this.seenSince = time === undefined ? 0 : time;
		this.seenValid = false;
		this.currentBloomValue = false;
		this.returnRowKey = '';
		this.returnSince = 0;
		this.clearCounterCandidate();
		this.higherRowKey = '';
		this.higherDelta = 0;
		this.higherRowCount = 0;
		this.weakSnapshot = null;
	}

	get left(): number {
		return this.leftValue;
	}

	get consumed(): number {
		return this.consumedValue;
	}

	get islandSeq(): number {
		return this.seqValue;
	}

	/** 下一次点击应使用的岛屿序号（重试时不变） */
	get nextIslandSeq(): number {
		return this.seqValue + 1;
	}

	/** 当前地图行对应第几步（0 表示已结束） */
	get stepNo(): number {
		return this.leftValue > 0 ? this.opts.totalSteps - this.leftValue + 1 : 0;
	}

	get pending(): boolean {
		return this.phaseValue === 'pending';
	}

	get committed(): boolean {
		return this.committedValue;
	}

	get initialized(): boolean {
		return this.initializedValue;
	}

	/** 是否有一个偏低读数在等待第二次确认 */
	get counterPending(): boolean {
		return this.counterCandidateCount > 0;
	}

	get phase(): D6StepPhase {
		return this.phaseValue;
	}

	/** 放弃当前读数候选（连续重读失败/换行时调用，避免永远等待） */
	cancelCounterCandidate(): void {
		this.clearCounterCandidate();
		this.clearHigherCandidate();
	}

	/**
	 * 回滚最近一次 weak_row 确认。
	 * 调用方用计数器确认“这次点击没有消耗一步”后调用；回滚后 phase=map，
	 * 步数和岛屿序号恢复到点击前，可以按点击失败重试当前行。
	 */
	revertLastWeakStep(): boolean {
		const snap = this.weakSnapshot;
		if (!snap) return false;
		this.leftValue = clamp(snap.left, 0, this.opts.totalSteps);
		this.consumedValue = this.opts.totalSteps - this.leftValue;
		this.seqValue = snap.seq;
		this.weakSnapshot = null;
		this.clearCounterCandidate();
		this.clearHigherCandidate();
		this.clearPending();
		this.initializedValue = true;
		return true;
	}

	/**
	 * 观测一帧小地图。valid=false 时只刷新稳定状态，不结算待确认步。
	 */
	observeMap(obs: D6StepMapObservation): D6StepUpdate {
		const time = obs.time;
		const beforeLeft = this.leftValue;
		const alerts: string[] = [];

		if (!obs.valid) {
			this.seenValid = false;
			this.seenRowKey = '';
			this.seenSince = time;
			this.currentBloomValue = false;
			this.returnRowKey = '';
			this.returnSince = 0;
			this.clearCounterCandidate();
			this.clearHigherCandidate();
			return this.makeUpdate(beforeLeft, false, false, 'invalid', alerts, time);
		}

		this.currentBloomValue = !!obs.bloom;

		if (obs.rowKey !== this.seenRowKey) {
			this.seenRowKey = obs.rowKey;
			this.seenSince = time;
			this.seenValid = true;
			// 换行后旧的偏低读数候选不再可信，必须在新行重新读两次。
			this.clearCounterCandidate();
		} else if (!this.seenValid) {
			this.seenValid = true;
			this.seenSince = time;
		}
		const stable = this.seenValid && time - this.seenSince >= this.opts.settleMs;

		if (this.phaseValue === 'pending') {
			const elapsed = time - this.pendingTime;
			const sameRow = !!this.pendingRowKey && obs.rowKey === this.pendingRowKey;
			const hashChanged = !!this.pendingHash && !!obs.mapHash && obs.mapHash !== this.pendingHash;

			if (this.committedValue) {
				// 归图也要重新稳定：连续两行结构完全相同时，行指纹不会变化，
				// 不能沿用点击前的稳定时间，否则会在回图动画/输入锁里立刻点击。
				if (obs.rowKey !== this.returnRowKey) {
					this.returnRowKey = obs.rowKey;
					this.returnSince = time;
				}
				const returnStable = time - this.returnSince >= this.opts.settleMs;
				if (returnStable) {
					const evidence = this.evidenceValue || 'island';
					const pendingElapsed = time - this.pendingTime;
					this.consumeStep();
					return this.makeUpdate(beforeLeft, true, false, evidence, alerts, time, true, pendingElapsed);
				}
				return this.makeUpdate(beforeLeft, false, false, 'return_wait', alerts, time, false);
			}

			if (sameRow) {
				const retryAfter = hashChanged ? this.opts.retryHashChangedMs : this.opts.retryMinMs;
				if (stable && elapsed >= retryAfter) {
					this.clearPending();
					if (hashChanged) alerts.push('retry_hash_changed');
					return this.makeUpdate(beforeLeft, false, true, 'click_failed', alerts, time, undefined, elapsed);
				}
				return this.makeUpdate(beforeLeft, false, false, hashChanged ? 'animating' : 'pending', alerts, time);
			}

			// 地图行已变化但没有岛屿证据：先等稳定，超过 weakRowMs 才弱确认。
			// weak 确认可能把“点击失败但画面变了”误算成一步；调用方会用计数器
			// 再次校验，并可通过 revertLastWeakStep() 回滚。
			if (stable && elapsed >= this.opts.weakRowMs) {
				const snapshot = { left: this.leftValue, consumed: this.consumedValue, seq: this.seqValue };
				this.consumeStep();
				this.weakSnapshot = snapshot;
				alerts.push('weak_row_confirm');
				return this.makeUpdate(beforeLeft, true, false, 'weak_row', alerts, time, undefined, elapsed);
			}
			return this.makeUpdate(beforeLeft, false, false, 'row_changed_wait', alerts, time);
		}

		if (stable && obs.bloom) {
			this.applyBloomCheck(alerts);
		}
		return this.makeUpdate(beforeLeft, false, false, 'map', alerts, time);
	}

	/**
	 * 记录一次岛屿界面证据。只标记 committed，真正扣步仍等下一次稳定地图。
	 */
	noteIsland(time: number, source: string): boolean {
		if (this.phaseValue !== 'pending') return false;
		if (this.committedValue) return false;
		this.committedValue = true;
		this.evidenceValue = source || 'island';
		this.returnRowKey = '';
		this.returnSince = 0;
		return true;
	}

	/**
	 * 记录一次已发出的点击。重试时不要重复调用；调用方只能在 phase=map 时调用。
	 */
	noteClick(time: number, rowKey: string, mapHash?: string): void {
		if (this.phaseValue === 'pending') return;
		this.phaseValue = 'pending';
		this.pendingRowKey = rowKey || '';
		this.pendingHash = mapHash || '';
		this.pendingTime = time;
		this.pendingLeft = this.leftValue;
		this.committedValue = false;
		this.evidenceValue = '';
		this.returnRowKey = '';
		this.returnSince = 0;
		this.clearCounterCandidate();
		this.weakSnapshot = null;
	}

	/**
	 * 记录一次回合数字读数。只有 phase=map 且地图已稳定时才允许校准；
	 * 待确认期间只用于判断计数器是否下降（不直接校准）。
	 */
	noteCounter(
		time: number,
		counterLeft: number,
		confidence: number,
		stable: boolean,
		rowKey?: string,
	): D6StepCounterUpdate {
		const beforeLeft = this.leftValue;
		const alerts: string[] = [];
		if (!isFinite(counterLeft)) {
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'invalid', alerts);
		}
		const value = clamp(Math.round(counterLeft), 0, this.opts.totalSteps);
		if (confidence < this.opts.counterMinConfidence) {
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'low_confidence', alerts);
		}

		if (this.phaseValue === 'pending') {
			if (value < this.pendingLeft) {
				// 没有岛屿证据时，计数器下降也要连续一致才确认：
				// 正常 1 步要求两次；大跳变/个位数疑似丢前导 1 时要求三次。
				const drop = this.pendingLeft - value;
				const required = this.counterRequiredReads(drop, value);
				if (!this.committedValue && !this.confirmCounterCandidate(value, time, required)) {
					return this.makeCounterUpdate(beforeLeft, false, false, false, 'counter_drop_wait', alerts);
				}
				this.committedValue = true;
				this.evidenceValue = 'counter';
				// 计数器下降只标记 committed；真正扣步等下一次归图稳定后的 observeMap，
				// 与“下一次地图解析成功才 +1”的语义保持一致。
				return this.makeCounterUpdate(beforeLeft, false, true, false, 'counter_drop_wait', alerts);
			}
			if (value > this.pendingLeft) {
				this.clearCounterCandidate();
				return this.makeCounterUpdate(beforeLeft, false, false, false, 'higher_pending', alerts);
			}
			this.clearCounterCandidate();
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'equal_pending', alerts);
		}

		if (!stable) {
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'unstable', alerts);
		}

		// 绽放行只允许落在 5/10/15/20 步；如果计数器想把已纠偏的绽放步拉回非倍数，
		// 以绽放规则为准（中途接手尚未初始化时除外，此时计数器是唯一绝对信息）。
		if (this.initializedValue && this.currentBloomValue && value !== this.leftValue) {
			const bloomStepNo = this.opts.totalSteps - value + 1;
			const drop = this.leftValue - value;
			if (bloomStepNo % this.opts.bloomEvery !== 0 || drop > 2) {
				this.clearCounterCandidate();
				return this.makeCounterUpdate(beforeLeft, false, false, false, 'bloom_conflict', alerts);
			}
		}

		// 上一局 boss 已把 left 置 0，又出现新的地图：只有接近满步数的读数才当成新一局，
		// 避免 boss 失败回地图时把 0/1 步误判成新局。
		if (this.leftValue <= 0 && value >= this.opts.totalSteps - 1) {
			if (this.confirmCounterCandidate(value, time, 2)) {
				this.applyCalibration(value);
				this.initializedValue = true;
				alerts.push('restart_calibrated');
				return this.makeCounterUpdate(beforeLeft, true, false, false, 'restart', alerts);
			}
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'restart_wait', alerts);
		}

		if (!this.initializedValue) {
			if (value === this.leftValue) {
				this.initializedValue = true;
				this.clearCounterCandidate();
				return this.makeCounterUpdate(beforeLeft, true, false, false, 'init_match', alerts);
			}
			if (value < this.leftValue) {
				const required = this.counterRequiredReads(this.leftValue - value, value);
				if (this.confirmCounterCandidate(value, time, required)) {
					this.applyCalibration(value);
					this.initializedValue = true;
					alerts.push('resume_calibrated');
					return this.makeCounterUpdate(beforeLeft, true, false, false, 'resume', alerts);
				}
				return this.makeCounterUpdate(beforeLeft, false, false, false, 'resume_wait', alerts);
			}
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'higher', alerts);
		}

		if (value === this.leftValue) {
			this.clearCounterCandidate();
			this.clearHigherCandidate();
			return this.makeCounterUpdate(beforeLeft, true, false, false, 'match', alerts);
		}
		if (value < this.leftValue) {
			// 向下校准：普通漏 1~2 步要求连续两次一致；大跳变或个位数疑似丢前导 1 时要求三次。
			this.clearHigherCandidate();
			const drop = this.leftValue - value;
			const required = this.counterRequiredReads(drop, value);
			if (this.confirmCounterCandidate(value, time, required)) {
				this.applyCalibration(value);
				alerts.push(drop === 1 ? 'gap_1' : 'gap_' + drop);
				return this.makeCounterUpdate(beforeLeft, true, false, false, 'lower', alerts);
			}
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'lower_wait', alerts);
		}

		// 计数器比计算值高：可能是旧行读数，也可能是计算多算了一步。
		// - 绽放行：计数器指向 5 的倍数而当前不是，直接按绽放锚点纠正；
		// - 普通行：同一正差值连续跨两个不同地图行才纠正，避免单行旧值误判。
		// 注意：这里不阻塞点击；即使本行没纠正，下一行也会在点击前把步数拉回。
		const higherDelta = value - this.leftValue;
		if (higherDelta > 2 || !rowKey || confidence < 0.8) {
			this.clearHigherCandidate();
			return this.makeCounterUpdate(beforeLeft, false, false, false, 'higher', alerts);
		}
		if (this.initializedValue && this.currentBloomValue) {
			const counterStepNo = this.opts.totalSteps - value + 1;
			if (counterStepNo % this.opts.bloomEvery === 0 && this.stepNo % this.opts.bloomEvery !== 0) {
				this.applyCalibration(value);
				alerts.push('higher_bloom_fix');
				return this.makeCounterUpdate(beforeLeft, true, false, false, 'higher_bloom', alerts);
			}
		}
		if (rowKey !== this.higherRowKey) {
			if (this.higherDelta === higherDelta && this.higherRowCount > 0) {
				this.higherRowCount++;
			} else {
				this.higherRowCount = 1;
				this.higherDelta = higherDelta;
			}
			this.higherRowKey = rowKey;
		} else if (this.higherDelta !== higherDelta) {
			this.higherRowCount = 1;
			this.higherDelta = higherDelta;
		}
		if (this.higherRowCount >= 2) {
			this.applyCalibration(value);
			alerts.push('higher_recover');
			return this.makeCounterUpdate(beforeLeft, true, false, false, 'higher_recover', alerts);
		}
		return this.makeCounterUpdate(beforeLeft, false, false, false, 'higher_wait', alerts);
	}

	/** 偏低读数需要几次一致：大跳变/疑似丢前导 1 时要求三次 */
	private counterRequiredReads(drop: number, value: number): number {
		if (drop > 2) return 3;
		if (this.leftValue >= 10 && value < 10) return 3;
		return 2;
	}

	noteBoss(): void {
		this.clearPending();
		this.clearCounterCandidate();
		this.clearHigherCandidate();
		this.leftValue = 0;
		this.consumedValue = this.opts.totalSteps;
		this.seqValue = Math.max(this.seqValue, this.consumedValue);
		this.initializedValue = true;
	}

	private consumeStep(): void {
		if (this.leftValue > 0) {
			this.leftValue -= 1;
			this.consumedValue = this.opts.totalSteps - this.leftValue;
			if (this.seqValue < this.consumedValue) this.seqValue = this.consumedValue;
		}
		this.initializedValue = true;
		this.clearPending();
		this.clearCounterCandidate();
		this.weakSnapshot = null;
	}

	private applyCalibration(newLeft: number): void {
		this.leftValue = clamp(newLeft, 0, this.opts.totalSteps);
		this.consumedValue = this.opts.totalSteps - this.leftValue;
		if (this.seqValue < this.consumedValue) this.seqValue = this.consumedValue;
		this.initializedValue = true;
		this.clearCounterCandidate();
		this.clearHigherCandidate();
		this.weakSnapshot = null;
	}

	private confirmCounterCandidate(value: number, time: number, requiredCount: number): boolean {
		if (this.counterCandidateValue === value && time - this.counterCandidateTime <= this.opts.counterConfirmGapMs) {
			this.counterCandidateCount++;
		} else {
			this.counterCandidateValue = value;
			this.counterCandidateCount = 1;
		}
		this.counterCandidateTime = time;
		return this.counterCandidateCount >= requiredCount;
	}

	private clearCounterCandidate(): void {
		this.counterCandidateValue = -1;
		this.counterCandidateTime = 0;
		this.counterCandidateCount = 0;
	}

	private clearHigherCandidate(): void {
		this.higherRowKey = '';
		this.higherDelta = 0;
		this.higherRowCount = 0;
	}

	private clearPending(): void {
		this.phaseValue = 'map';
		this.pendingRowKey = '';
		this.pendingHash = '';
		this.pendingTime = 0;
		this.pendingLeft = this.leftValue;
		this.committedValue = false;
		this.evidenceValue = '';
		this.returnRowKey = '';
		this.returnSince = 0;
	}

	private applyBloomCheck(alerts: string[]): void {
		const stepNo = this.stepNo;
		if (stepNo <= 0) return;
		const mod = stepNo % this.opts.bloomEvery;
		if (mod === 0) return;
		const expected = stepNo + (this.opts.bloomEvery - mod);
		const gap = expected - stepNo;
		if (expected <= this.opts.totalSteps && gap <= this.opts.bloomFixMaxGap) {
			const newLeft = this.opts.totalSteps - (expected - 1);
			// 只允许少算方向的纠偏：newLeft < left 表示多消耗了步数。
			if (newLeft < this.leftValue) {
				this.leftValue = newLeft;
				this.consumedValue = this.opts.totalSteps - newLeft;
				if (this.seqValue < this.consumedValue) this.seqValue = this.consumedValue;
				this.initializedValue = true;
				alerts.push('bloom_fix:' + stepNo + '->' + expected);
				// 纠偏后当前行就是预期步，不再重复告警。
				return;
			}
		}
		alerts.push('bloom_mismatch:' + stepNo);
	}

	private makeUpdate(
		beforeLeft: number,
		confirmed: boolean,
		retry: boolean,
		reason: string,
		alerts: string[],
		time: number,
		settledOverride?: boolean,
		elapsedOverride?: number,
	): D6StepUpdate {
		const seenStable = this.seenValid && time - this.seenSince >= this.opts.settleMs;
		const elapsed = elapsedOverride === undefined
			? (this.phaseValue === 'pending' ? time - this.pendingTime : 0)
			: elapsedOverride;
		let waitMs = 0;
		if (this.phaseValue === 'pending') {
			if (this.committedValue) waitMs = Math.max(0, this.opts.settleMs - (time - this.returnSince));
		} else if (this.seenValid) {
			waitMs = Math.max(0, this.opts.settleMs - (time - this.seenSince));
		}
		return {
			left: this.leftValue,
			consumed: this.consumedValue,
			islandSeq: this.seqValue,
			stepNo: this.stepNo,
			phase: this.phaseValue,
			pending: this.phaseValue === 'pending',
			committed: this.committedValue,
			stable: seenStable,
			settled: settledOverride === undefined ? seenStable : settledOverride,
			waitMs: waitMs,
			confirmed: confirmed,
			retry: retry,
			reason: reason,
			evidence: this.evidenceValue,
			elapsed: elapsed,
			alerts: alerts,
			leftBefore: beforeLeft,
		};
	}

	private makeCounterUpdate(
		beforeLeft: number,
		accepted: boolean,
		committed: boolean,
		confirmed: boolean,
		reason: string,
		alerts: string[],
	): D6StepCounterUpdate {
		return {
			accepted: accepted,
			committed: committed,
			confirmed: confirmed,
			left: this.leftValue,
			consumed: this.consumedValue,
			islandSeq: this.seqValue,
			stepNo: this.stepNo,
			leftBefore: beforeLeft,
			leftAfter: this.leftValue,
			reason: reason,
			alerts: alerts,
		};
	}
}

// ===================== 五、未知节点日志（原 d6jueLog） =====================
export function d6jueUnknownLog(line: string): void {
	if (!isD6DebugMode()) return;
	try {
		const dir = context.getExternalFilesDir(null);
		if (!dir) return;
		files.append(
			dir.getAbsolutePath() + '/d6jue_unknown.log',
			`[${new Date().toISOString()}] ${line}\n`,
		);
	} catch (e) {
		// 记录失败不能影响主流程
	}
}

interface D6RegionSample {
	hash: string;
	rgb: Uint8Array;
	count: number;
}

/**
 * 直接从 Android Bitmap 抽样 cols×rows 个像素，生成 16 级量化 FNV 哈希与 RGB 采样数组。
 * 相比 bitmapToImageData 解包整块 5~10 万像素（50~100ms），只采样 144~384 个点仅约 1~2ms。
 */
function d6BitmapSample(bitmap: any, cols: number, rows: number): D6RegionSample | null {
	const width = bitmap.getWidth();
	const height = bitmap.getHeight();
	if (width <= 0 || height <= 0) return null;
	const stepX = Math.max(1, Math.floor(width / cols));
	const stepY = Math.max(1, Math.floor(height / rows));
	const countX = Math.floor((width - 1) / stepX) + 1;
	const countY = Math.floor((height - 1) / stepY) + 1;
	const total = countX * countY;
	const rgb = new Uint8Array(total * 3);
	let h = 2166136261;
	let idx = 0;
	for (let y = 0; y < height; y += stepY) {
		for (let x = 0; x < width; x += stepX) {
			const color = bitmap.getPixel(x, y);
			const r = (color >> 16) & 0xff;
			const g = (color >> 8) & 0xff;
			const b = color & 0xff;
			rgb[idx++] = r;
			rgb[idx++] = g;
			rgb[idx++] = b;
			h = (((h ^ (r >> 4)) * 16777619) >>> 0);
			h = (((h ^ (g >> 4)) * 16777619) >>> 0);
			h = (((h ^ (b >> 4)) * 16777619) >>> 0);
		}
	}
	return { hash: String(h), rgb, count: total };
}

/** 比较两次同尺寸采样的像素差异：avgL1 为单点 RGB 绝对差之和均值，ratio30 为差>=30 的点占比 */
function d6SampleDiff(a: D6RegionSample | null, b: D6RegionSample | null): { avgL1: number; ratio30: number } {
	if (!a || !b || a.count <= 0 || a.count !== b.count) return { avgL1: 0, ratio30: 0 };
	const ra = a.rgb;
	const rb = b.rgb;
	const n = a.count;
	const len = n * 3;
	let sum = 0;
	let big = 0;
	for (let i = 0; i < len; i += 3) {
		const d = Math.abs(ra[i] - rb[i]) + Math.abs(ra[i + 1] - rb[i + 1]) + Math.abs(ra[i + 2] - rb[i + 2]);
		sum += d;
		if (d >= 30) big++;
	}
	return { avgL1: sum / n, ratio30: big / n };
}

/**
 * 步数状态机用的地图行指纹：类型 + 量化 x/y + 定位针。
 * 坐标量化到 8px，避免 NCC ±1~2px 抖动被当成“新的一行”。
 */
function d6StepRowKey(state: D6MapState): string {
	const nodes = state.reachable.map(n => `${n.type}${Math.round(n.x / 8) * 8}`).join('/');
	const pin = state.pin ? `${Math.round(state.pin.x / 8) * 8},${Math.round(state.pin.y / 8) * 8}` : '-';
	return `${nodes || '-'}|${Math.round(state.nextRowY / 8) * 8}|${pin}`;
}

/**
 * 本局是否已有实际步数进展。
 * 只认已确认步数/岛屿序号，不认 pending：pending 只表示“点击已发出、等确认”，
 * 用它判断会让开局过渡帧（还没进地图）和真正的新一局混在一起。
 */
function d6RunHasProgress(stepTracker: D6StepTracker | null | undefined): boolean {
	if (!stepTracker) return false;
	return stepTracker.consumed > 0 || stepTracker.islandSeq > 0;
}
const MAP_PRIORITY: { [key: string]: number } = {
	神秘: 4,
	宁息: 3,
	鏖战: 2,
	混沌: 1,
	绽放: 0,
};
// 满足通关条件后：优先非战斗/可跳过节点，最后才打鏖战。
// 混沌排鏖战之前：普通混沌是宝匣（实测约 5s，点离开即可），
// 混沌精英约 12s（两次选 buff，通关后不刷新），都不慢于鏖战（约 11.5s）。
const MAP_PRIORITY_CLEARED: { [key: string]: number } = {
	神秘: 6,
	宁息: 5,
	绽放: 4,
	混沌: 3,
	鏖战: 2,
};
// 只剩轰雷且钱够时：宁息商店 > 鏖战（必定给一次三选一） > 神秘 > 混沌 > 绽放
const MAP_PRIORITY_SHOP_HUNT: { [key: string]: number } = {
	宁息: 10,
	鏖战: 5,
	神秘: 4,
	混沌: 2,
	绽放: 0,
};
// 孔雀国全程 20 步；绽放固定在第 5/10/15 关
const D6_TOTAL_STEPS = 20;
const D6_MAP_SIG_WAIT = 700;
// 非战后回图稳定校验等待（神秘/宁息/绽放/秘宝/唤息）：5 轮实测 44/44 零重试，350ms 足够跨帧校验 rowKey。
const D6_MAP_SETTLE_MS = 350;
// 战后「获得奖励」退回地图保护窗口：
// - 前 650ms 为地图淡入期，推迟首读避开淡入帧 unknown；
// - 主地图镜头下拉停稳/输入锁在 oper 结束后约 1.25s 解除（实测 6/6 次被吞点击全落在 1.04~1.20s），
//   保证最终点击落在 >= 1400ms，兼顾零吞点击与非战后加速。
const D6_POST_REWARD_MAP_READ_MIN_MS = 650;
const D6_POST_REWARD_MAP_CLICK_MIN_MS = 1400;
// 宁息商店退回主地图后的点击下限保护（从点击退店按钮起算）：
// - 普通商店退场：保底 1850ms，覆盖唤息右侧商店（two-right/three-right）偶发 1.5s 极快退场吞点击；
// - 最右位 four-4（唤息宁息）退场：无论跳向何槽位（three-left/center/right 均有重试记录），统一保底 2150ms 让 3D 镜头回正。
const D6_SHOP_EXIT_CLICK_MIN_MS = 1850;
const D6_SHOP_EXIT_FOUR4_CLICK_MIN_MS = 2150;
// 小地图连续识别到 unknown 满 10s 才弹提示/写告警，过滤退岛首帧淡入残影；
// 两次观测间隔超过 4s 视为全新一次出现并重新计时（常规轮询间隔 700ms）。
const D6_UNKNOWN_NOTIFY_MS = 10000;
const D6_UNKNOWN_CONT_GAP_MS = 4000;
// 点击岛屿后未观测到离图/岛屿证据时的内部重试等待（不再暴露为界面配置，避免旧方案配置覆盖调优值）。
// 实机有效入岛约 0.6~1.4s，3000ms/3500ms 兼顾防重点击与偶发吞点击快速补点。
const D6_STEP_RETRY_MS = 3000;
const D6_STEP_RETRY_HASH_CHANGED_MS = 3500;
const D6_MAP_CLICK_HALF_W = 6;
// Func323.operator 状态索引，与数组顺序严格一一对应
const OP = {
	START: 0,
	CONFIRM_SHIKIGAMI: 1,
	START_DEPLOY: 2,
	SELECT_DANCE: 3,
	INIT_SKILL: 4,
	HUANXI_DARK: 5,
	HUANXI_BRIGHT: 6,
	HUANXI_CONFIRM: 7,
	MAP_SLOTS: 8,
	REWARD: 9,
	BLOOM_LEAVE: 10,
	MYSTERY_CONVERT: 11,
	MYSTERY_FORGE: 12,
	BLESSING_USE: 13,
	CHAOS_CHEST: 14,
	CHAOS_ELITE: 15,
	BATTLE_CHALLENGE: 16,
	BATTLE_SELECT_MONSTER: 17,
	SHOP_SCREEN: 18,
	SHOP_CONFIRM_BUY: 19,
	SHOP_REFRESH: 20,
	BUFF_REFRESH: 21,
	BUFF_REFRESH_DARK: 22,
	SKILL_UPGRADE: 23,
	SKILL_UPGRADE_PICK: 24,
	BOSS_CHALLENGE: 25,
	BATTLE_FAIL_GIVEUP: 26,
	BATTLE_FAIL_CONFIRM: 27,
	SETTLE_DONE: 28,
} as const;
// 这些 operator 属于开局或地图选择阶段，命中时不能当作“已进入岛屿”的证据；
// 其余 operator 在 stepPending 期间命中都说明已经离开地图、进入岛屿事件/战斗/商店/buff 等界面。
const D6_STEP_MAP_OPERATORS: { [key: number]: boolean } = {
	[OP.START]: true,
	[OP.HUANXI_DARK]: true,
	[OP.HUANXI_BRIGHT]: true,
	[OP.HUANXI_CONFIRM]: true,
};
const D6_HUANXI_COST = 300;
// 唤息点击后，新地图行签名要连续稳定这么久才确认扣款：
// 换图动画/节点淡入淡出的中间帧也会让签名变化，按单帧扣款会把一次唤息扣两次。
const D6_HUANXI_CONFIRM_STABLE_MS = 1200;
// 点击后等待地图变化的最长时间；超时视为点击没生效，不扣款。
const D6_HUANXI_TIMEOUT_MS = 6000;
const D6_SHOP_LEI_PRICE = 200;
// 实机商店截图刷新按钮为「100(剩N次)」，每次 100，不是 50
const D6_SHOP_REFRESH_COST = 100;
const D6_SHOP_REFRESH_MAX = 3;
const D6_BUFF_REFRESH_COST = 50;
// buff 三张卡的图标区（开发坐标 1280x720）：入场/刷新动画期间会整体变化。
// refresh 前后读这个区域的哈希，用于确认旧卡确实换成了新一组。
const D6_BUFF_CARDS_DEV_REGION = { x0: 60, y0: 140, x1: 900, y1: 260 } as const;
// 入场/刷新等待：
// 视频 4fps 实测：
// - 入场切到 buff 界面后约 0.25~0.50s 卡面即完全稳定（相邻帧 L1 < 1），450ms 与并行钱包 OCR 重叠；
// - 刷新点击后 0.25s 新卡已出现、0.75s 完全落位（相对刷新前 L1=41~47、相邻帧 L1<1），
//   不再固定等满 2.7s，改为 700ms 起按 32×12 采样 L1 变化 + 短稳定确认早退，上限 2500ms 兜底慢设备。
const D6_BUFF_ENTER_MIN_MS = 450;
const D6_BUFF_ENTER_SETTLE_MS = 450;
const D6_BUFF_REFRESH_MIN_MS = 700;
// 实机 96/96 次正常刷新早退均在 857~968ms 落位；
// 若新旧三卡配色接近未触发 L1/RATIO 阈值，只要 OCR 已确认本次扣费且满 1050ms + hash 变化 + 相邻帧稳定，即可安全早退。
const D6_BUFF_REFRESH_OCR_SETTLE_MS = 1050;
const D6_BUFF_REFRESH_MAX_MS = 2500;
const D6_BUFF_REFRESH_POLL_MS = 120;
const D6_BUFF_REFRESH_CONFIRM_MS = 150;
// 采样差异阈值（基于 4fps 实测：同组卡闪光 L1=0~9/占比<=4%，真实换卡 L1=40~67/占比20~35%，换卡后静止 L1<1）
const D6_BUFF_SWAP_L1 = 15;
const D6_BUFF_SWAP_RATIO = 0.12;
const D6_BUFF_STABLE_L1 = 10;
const D6_BUFF_STABLE_RATIO = 0.08;
// 超过这个间隔再次命中 buff 界面，视为新界面
const D6_BUFF_SCREEN_GAP_MS = 8000;
// 选卡后的点击锁：覆盖选卡/换卡动画，防止同一屏被重复点击。
// 普通界面选完会消失，锁会由“选择界面消失”立即解除；
// 混沌精英换第二组卡时界面一直存在，视频实测 0.5s 出新卡、0.85~1.0s 提示淡出完毕：
// 满 MIN_MS(700ms) 后若采样确认卡面已换新且相邻帧稳定，立即提前解锁；否则保留 1800ms 超时兜底。
const D6_BUFF_SELECT_LOCK_MIN_MS = 700;
const D6_BUFF_SELECT_LOCK_MS = 1800;
// 舞技强化选择界面的点击锁仍用 2000ms（它的点击在 oper 内部，锁起点无法提前）
const D6_SKILL_SELECT_LOCK_MS = 2000;
// 选卡后多久内再次命中 buff 界面，仍视为同一个界面的第二组卡（混沌精英）。
// 选卡锁 1.8s + 轮询间隔留余量；普通战斗的下一组 buff 界面间隔远大于 8s。
const D6_BUFF_CONTINUATION_MS = 6000;
// 每座岛 +50 只记一次：战斗岛在进入战斗/挑战时，商店在退出时，其他事件在完成时。
// 挑战的 50 就是这个，不再额外加；商店入口 OCR 证明此时尚未到账。
const D6_ISLAND_GAIN = 50;
// 选buff/舞技 +100 按“选buff界面”计：混沌精英能选两次，就有两次；同一屏的重复点击由选择锁挡住。
// 实机记录：极道轰炸/六道封印/怪力乱神/六道化身 曾出现 +150；生命加成/炽焚天火/舞技强化为 +100。
// 先按 100 计算；OCR 若对某张卡持续 +50，再按卡名补差，不按点击次数加。
const D6_ISLAND_BUFF_GAIN = 100;
// OCR 读数与每岛固定收益计算的合理差；超过视为 OCR 读错，不拿来校准
const D6_WALLET_OCR_DIFF_MAX = 500;
// 宁息商店 3×3 购买区（1280x720 开发坐标，按实机截图划分）
// 每格只取图标下方的名称/价格区，不含图标；第三行贴底，底部裁到 719
const D6_SHOP_GRID_X_BOUNDS = [680, 850, 1010, 1180];
const D6_SHOP_GRID_Y_BOUNDS = [70, 310, 545, 720];
const D6_SHOP_BUY_GRID: number[][] = [
	// 第一行
	[right, 1280, 720, 700, 195, 835, 300, 1000],
	[right, 1280, 720, 865, 195, 1000, 300, 1000],
	[right, 1280, 720, 1025, 195, 1160, 300, 1000],
	// 第二行
	[right, 1280, 720, 700, 435, 835, 540, 1000],
	[right, 1280, 720, 865, 435, 1000, 540, 1000],
	[right, 1280, 720, 1025, 435, 1160, 540, 1000],
	// 第三行
	[right, 1280, 720, 700, 670, 835, 719, 1000],
	[right, 1280, 720, 865, 670, 1000, 719, 1000],
	[right, 1280, 720, 1025, 670, 1160, 719, 1000],
];

/** 图标坐标 -> 九宫格下标（-1 表示不在商店面板内） */
function d6ShopGridIndex(x: number, y: number): number {
	if (x < D6_SHOP_GRID_X_BOUNDS[0] || x >= D6_SHOP_GRID_X_BOUNDS[3]
		|| y < D6_SHOP_GRID_Y_BOUNDS[0] || y >= D6_SHOP_GRID_Y_BOUNDS[3]) return -1;
	const col = x < D6_SHOP_GRID_X_BOUNDS[1] ? 0 : (x < D6_SHOP_GRID_X_BOUNDS[2] ? 1 : 2);
	const row = y < D6_SHOP_GRID_Y_BOUNDS[1] ? 0 : (y < D6_SHOP_GRID_Y_BOUNDS[2] ? 1 : 2);
	return row * 3 + col;
}
// buff 黑名单：永不选择（所有名称均需在 multiFindColors.ts 配置 六道觉_buff_<名称>）
const D6_BUFF_BLACKLIST = ['六道·混沌', '六道·偶戏', '妖力化身', '攻击加成', '背水一战'];
// buff 名称 -> multiFindColors 的 key（去掉 Rhino 不认的间隔号 ·）
const buffColorKey = (name: string) => `六道觉_buff_${name.replace(/\u00b7/g, '')}`;
// 炽焚天火需在拿到轰雷后才能选
const CAUTION_BUFF_CHIFEN = '炽焚天火';
// 已取色的已知 buff（含黑名单）
const D6_KNOWN_BUFF_NAMES = [...D6_BUFF_BLACKLIST, CAUTION_BUFF_CHIFEN, '六道化身', '洞察之力', '极道轰炸'];

/**
 * 六道之门·觉完整挂机
 *
 * 右上角小地图识别逻辑复用 @/common/d6Tools 与本文件第一部分（孔雀国模板/形状补判）：
 * - 按金色像素密度找出岛屿图标并分类（鏖战/混沌/神秘/宁息/绽放），
 *   取当前可进入的一排亮色节点，按从左到右对应主地图固定选择位（OP.MAP_SLOTS）。
 * - 步数推进由本文件第四部分 D6StepTracker 结合地图切换、岛屿证据与回合数字校验。
 *
 * 建议方案顺序：
 * [690, 509, 510, 0, 1, 323, 2, 3, 24, 29, 503]
 * 注意：本功能应排在[2退出结算]前。
 */
// 主地图固定选择位（1280x720 开发坐标），下标与 @/common/d6Tools 的 D6_MAP_SLOTS 一致。
// 运行时用于两件事：OP.MAP_SLOTS 的固定点击区；横幅锚点检测时反推截图缩放比例。
// 混沌秘宝/绽放离开按钮均含渐变背景点，固定用 88 的相似度检查（容差 31）：
// - 绽放点 (1073,693) 在绽放实机帧上通道差约 1~15（<=31），而在混沌秘宝截图中差 53（>31），
//   因此 OP.BLOOM_LEAVE 用 88 先判不会误伤 OP.CHAOS_CHEST，又能彻底杜绝全局高 colorSimilar 漏判绽放后落入秘宝误抢。
const D6_CHEST_SIMILAR = 88;
const D6_BLOOM_SIMILAR = 88;
// 单次 buff 界面最多允许刷新次数兜底，防止任何异常下无限刷新。
const D6_BUFF_REFRESH_MAX_PER_SCREEN = 8;

const D6_MAP_SLOT_DEV_RECTS: Array<[number, number, number, number]> = [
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

/**
 * 主地图点击分布：以历史横幅锚点重试成功点为样本标定（1280×720 开发坐标）。
 *
 * - x 方向很稳定：σ 取 5~6px；three-right 的真实横幅比原固定中心右移约 21px。
 * - y 方向随行高/镜头波动：σ 取 14~20px，并用 min/max 截断，避免点进岛屿/水面。
 * - 每次点击从截断正态分布重新取点，不是固定连击，也不是固定哈希点。
 * - 点完后的重试次数由 D6StepTracker 的时间门控决定（默认 4.5s/8s），
 *   不做快速连点，避免在岛屿过场里误点事件 UI。
 */
interface D6MapClickDistribution {
	cx: number;
	cy: number;
	sx: number;
	sy: number;
	xMin: number;
	xMax: number;
	yMin: number;
	yMax: number;
}

const D6_MAP_CLICK_DIST: Array<D6MapClickDistribution | null> = [
	// single 原固定点成功率 97%，中心取原点击均值(671,448)与锚点中位数(663,429)之间，避免回退
	{ cx: 668, cy: 440, sx: 6, sy: 14, xMin: 645, xMax: 690, yMin: 410, yMax: 470 }, // single
	{ cx: 392, cy: 447, sx: 5, sy: 16, xMin: 378, xMax: 410, yMin: 415, yMax: 475 }, // two-left
	// two-right：264 张实机截图的横幅锚点 x 中位数 925、y 中位数 467（90% 落在 y 440~504），
	// 原分布中心 (910,450) 偏左上，18 次首次点击失败全部集中在这里；收窄到横幅实际范围。
	{ cx: 923, cy: 468, sx: 6, sy: 14, xMin: 908, xMax: 938, yMin: 426, yMax: 505 }, // two-right
	{ cx: 293, cy: 328, sx: 5, sy: 18, xMin: 278, xMax: 312, yMin: 300, yMax: 360 }, // three-left
	{ cx: 730, cy: 411, sx: 5, sy: 18, xMin: 715, xMax: 748, yMin: 385, yMax: 450 }, // three-center
	{ cx: 1056, cy: 353, sx: 5, sy: 18, xMin: 1045, xMax: 1065, yMin: 320, yMax: 388 }, // three-right
	null, // four-1：样本不足，保留固定点击
	{ cx: 476, cy: 473, sx: 6, sy: 18, xMin: 460, xMax: 495, yMin: 448, yMax: 518 }, // four-2
	null, // four-3
	null, // four-4
];

function d6NormalRandom(): number {
	let u = 0;
	let v = 0;
	while (u === 0) u = Math.random();
	while (v === 0) v = Math.random();
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function d6Clamp(value: number, min: number, max: number): number {
	return value < min ? min : (value > max ? max : value);
}

function pickD6MapClickPoint(
	slotIndex: number,
	anchorXCache?: { [slotIndex: number]: number },
): { x: number; y: number; cx: number; cy: number } | null {
	const dist = D6_MAP_CLICK_DIST[slotIndex];
	if (!dist) return null;
	const cachedX = anchorXCache ? anchorXCache[slotIndex] : undefined;
	const cx = cachedX === undefined ? dist.cx : d6Clamp(cachedX, dist.xMin, dist.xMax);
	const x = d6Clamp(cx + d6NormalRandom() * dist.sx, dist.xMin, dist.xMax);
	const y = d6Clamp(dist.cy + d6NormalRandom() * dist.sy, dist.yMin, dist.yMax);
	return { x: Math.round(x), y: Math.round(y), cx: Math.round(cx), cy: dist.cy };
}

export class Func323 implements IFuncOrigin {
	id = 323;
	name = '六道觉';
	desc = '六道之门·觉完整挂机；应排在[2退出结算]前';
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
			default: '0'
		}, {
			name: 'next_scheme',
			desc: '下一个方案',
			type: 'scheme',
			default: '返回庭院',
		}],
	}];
	// 数组索引与顶部 OP 常量严格一一对应
	operator: IFuncOperatorOrigin[] = [{ // 0 START: 开启-六道觉（开新局，重置本局统计）
		desc: [1280, 720,
			[
				[right, 1100, 51, 0xf7e52c],
				[right, 1157, 605, 0x272727],
				[right, 1174, 646, 0xc2dee7],
				[right, 916, 650, 0xd2fbff],
				[left, 91, 631, 0xfb91b1],
			]
		],
		oper: [
			[right, 1280, 720, 1120, 600, 1210, 680, 800], // 开启-六道觉
		],
	}, { // 1 CONFIRM_SHIKIGAMI: 确认-选择试炼式神
		desc: [1280, 720,
			[
				[right, 1128, 577, 0x2c2c2c],
				[right, 1186, 477, 0xceffff],
				[right, 1170, 647, 0xc3dce6],
				[right, 1126, 644, 0x376a92],
				[right, 1233, 643, 0x425d82],
			]
		],
		oper: [
			[right, 1280, 720, 1130, 590, 1210, 660, 700], // 确认-选择试炼式神
		],
	}, { // 2 START_DEPLOY: 开启-上阵式神
		desc: [1280, 720,
			[
				[right, 1158, 576, 0x242424],
				[right, 1185, 478, 0xceffff],
				[right, 1184, 636, 0xc6e3eb],
				[right, 1240, 635, 0x476893],
				[right, 1156, 619, 0xcee4ec],
			]
		],
		oper: [
			[right, 1280, 720, 1140, 590, 1220, 660, 600], // 开启-上阵式神
		],
	}, { // 3 SELECT_DANCE: 选择舞技
		desc: [1280, 720,
			[
				[right, 1044, 378, 0x762a05],
				[right, 1051, 559, 0x246aa0],
				[right, 1011, 619, 0x173d6b],
				[right, 1123, 619, 0x85b3b7],
			]
		],
		oper: [
			[right, 1280, 720, 1000, 610, 1090, 635, 400], // 选择舞技
		],
	}, { // 4 INIT_SKILL: 初始技能界面（固定选最右侧技能）
		desc: [1280, 720,
			[
				[left, 312, 186, 0xe0b8c1],
				[right, 645, 199, 0x317bde],
				[right, 960, 198, 0xba382d],
				[left, 184, 672, 0x204157],
			]
		],
		oper: [
			[center, 1280, 720, 900, 555, 1010, 590, 500], // 技能3（固定选）
		],
	}, { // 5 HUANXI_DARK: 唤息_暗（事件界面右下角，仅识别）
		desc: [1280, 720,
			[
				[right, 1188, 619, 0x484848],
				[right, 1156, 601, 0x555555],
				[right, 1134, 606, 0x5d5d5d],
				[right, 1149, 591, 0x484848],
			]
		],
		notForCnt: true,
	}, { // 6 HUANXI_BRIGHT: 唤息_亮/金（事件界面右下角，仅识别）
		desc: [1280, 720,
			[
				[right, 1188, 619, 0x58452e],
				[right, 1156, 601, 0x69522e],
				[right, 1134, 606, 0x735b31],
				[right, 1149, 591, 0x59452d],
			]
		],
		notForCnt: true,
	}, { // 7 HUANXI_CONFIRM: 唤息_确认框（仅在 d6HuanxiPending 期间主动确认，减少依赖外部 func 2 并压缩等待）
		desc: '退出结算_取消确认框',
		oper: [
			[center, 1280, 720, 680, 411, 838, 452, 200],
		],
		notForCnt: true,
	}, { // 8 MAP_SLOTS: 主地图固定选择位（只按小地图推断的数量/顺序点击，不做状态判定）
		// 下标与 @/common/d6Tools 的 D6_MAP_SLOTS 严格一致：
		// 0=单个(中)；1=两个(左)；2=两个(右)；3=三个(左)；4=三个(中)；5=三个(右)；6~9=四个(从左到右)。
		// 实测：点岛屿平台/水面无效，必须点岛屿上方的竖排横幅/名称。以下区域都对准横幅。
		oper: [
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[0], 500], // single
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[1], 500], // two-left
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[2], 500], // two-right
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[3], 500], // three-left
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[4], 500], // three-center
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[5], 500], // three-right
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[6], 500], // four-1
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[7], 500], // four-2
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[8], 500], // four-3
			[center, 1280, 720, ...D6_MAP_SLOT_DEV_RECTS[9], 500], // four-4
		],
	}, { // 9 REWARD: 获得奖励界面
		desc: [1280, 720,
			[
				[center, 571, 165, 0xfce7a1],
				[center, 622, 146, 0xfbe392],
				[right, 672, 168, 0xffe8a6],
				[right, 720, 155, 0xfbe598],
				[right, 751, 159, 0xfbe69e],
			]
		],
		oper: [
			[center, 1280, 720, 388, 552, 897, 704, 500], // 获得奖励-继续
		],
	}, { // 10 BLOOM_LEAVE: 绽放_离开（绽放之屿右下角直接离开）
		desc: [1280, 720,
			[
				[right, 1201, 657, 0xecdaba],
				[right, 1180, 658, 0xe9d4b1],
				[right, 1183, 629, 0x0e0b08],
				[right, 1182, 688, 0x282016],
				[right, 1073, 693, 0x7f99b7],
			]
		],
		oper: [
			[center, 1280, 720, 1160, 635, 1205, 680, 1000], // 绽放-离开
		],
	}, { // 11 MYSTERY_CONVERT: 神秘_转换（神秘之屿-技能转换）
		desc: [1280, 720,
			[
				[left, 122, 36, 0xf8f3e0],
				[left, 139, 35, 0xf8f3e0],
				[left, 122, 45, 0xf8f3e0],
				[left, 182, 671, 0x234862],
			]
		],
		oper: [
			[center, 1280, 720, 10, 20, 50, 65, 350], // 关闭/返回
		],
	}, { // 12 MYSTERY_FORGE: 神秘_仿造
		desc: [1280, 720,
			[
				[right, 1185, 622, 0x958858],
				[right, 1221, 655, 0x968552],
				[right, 1221, 631, 0x2b2920],
				[right, 1171, 679, 0x1c1b1a],
				[right, 1148, 657, 0x101011],
			]
		],
		oper: [
			[center, 1280, 720, 10, 20, 50, 65, 350], // 关闭/返回
		],
	}, { // 13 BLESSING_USE: 万相赐福使用
		desc: [1280, 720, [
			[center, 616, 336, 0x8b62a3],
			[center, 653, 336, 0x8d64a5],
			[center, 631, 349, 0x5a4273],
			[center, 662, 376, 0xf8e627],
			[center, 730, 444, 0xf3b25e],
		]],
		oper: [[center, 1280, 720, 674, 432, 786, 459, 700]],
		notForCnt: true,
	}, { // 14 CHAOS_CHEST: 混沌_幸运秘宝
		desc: [1280, 720,
			[
				[left, 128, 52, 0xf8f3e0],
				[left, 159, 51, 0xf8f3e0],
				[left, 184, 49, 0xf8f3e0],
				[left, 203, 43, 0xf8f3e0],
				// 只用右下角「离开」按钮做秘宝专属点。宝匣/横幅会随开箱动画变化，
				// 离开按钮是静态的，且精英界面没有这个按钮（精英对应点为蓝色背景，diff 100+）。
				// 离开按钮上取 3 个点：外圈暗部、内圈金边、白色出口箭头。
				[right, 1168, 633, 0x090704],
				[right, 1185, 675, 0xdbbf92],
				[right, 1200, 658, 0xead5b4],
			]
		],
		oper: [
			[center, 1280, 720, 1160, 635, 1200, 685, 1000], // 混沌-幸运秘宝
		],
	}, { // 15 CHAOS_ELITE: 混沌_精英
		// 只用左上角「混沌之屿」标题的 5 个取色点，不再绑定精英立绘/名字条。
		// 混沌秘宝由 OP.CHAOS_CHEST 先判断；判断不到时才按精英处理。
		desc: [1280, 720,
			[
				[left, 148, 29, 0xf8f3e0],
				[left, 159, 51, 0xf8f3e0],
				[left, 186, 50, 0xf8f3e0],
				[left, 211, 38, 0xf7f2df],
				[left, 128, 52, 0xf8f3e0],
			]
		],
		oper: [
			[center, 1280, 720, 625, 230, 760, 380, 500], // 混沌-精英
		],
	}, { // 16 BATTLE_CHALLENGE: 战斗_挑战
		desc: [1280, 720,
			[
				[right, 1156, 643, 0xd2e7ef],
				[right, 1172, 627, 0x2d2d2d],
				[right, 1128, 584, 0x2f2f2f],
				[right, 1197, 592, 0xb5bcd1],
				[left, 182, 671, 0x274962],
			]
		],
		oper: [
			[center, 1280, 720, 1125, 590, 1205, 665, 1000], // 挑战
		],
	}, { // 17 BATTLE_SELECT_MONSTER: 鏖战_选择怪物（进入鏖战之屿后的敌人选择界面）
		// 本状态对应进入鏖战后左右两个敌人的选择界面，点击右侧敌人 730,250-880,420。
		desc: [1280, 720,
			[
				[left, 120, 40, 0xf7f2df],
				[left, 116, 48, 0xf8f3e0],
				[left, 138, 41, 0xf8f3e0],
				[left, 150, 35, 0xf7f2df],
				[center, 440, 264, 0x355080],
				[right, 738, 415, 0x6976a0],
				[left, 250, 40, 0x573514],
			]
		],
		oper: [
			[center, 1280, 720, 730, 250, 880, 420, 0], // 右侧怪物
		],
	}, { // 18 SHOP_SCREEN: 商店界面（仅识别）
		desc: [1280, 720,
			[
				[right, 1227, 154, 0xc6dfd4],
				[right, 1227, 637, 0xe9d3b1],
				[right, 1227, 286, 0x2e4550],
				[left, 111, 45, 0x57616e],
				[right, 1228, 335, 0x3c5265],
			]
		],
	}, { // 19 SHOP_CONFIRM_BUY: 商店_确认购买（米色弹窗背景 + 红色取消 + 金色确定）
		desc: [1280, 720,
			[
				[left, 115, 37, 0x66645c],
				[left, 212, 30, 0x66645c],
				[center, 500, 300, 0xd9c5ae],
				[center, 800, 300, 0xd9c5ae],
				[center, 450, 430, 0xda624a],
				[center, 700, 430, 0xe9b05e],
			]
		],
		oper: [
			[center, 1280, 720, 678, 409, 837, 453, 500], // 确认购买
		],
	}, { // 20 SHOP_REFRESH: 商店_刷新（仅识别）
		desc: [1280, 720,
			[
				[center, 611, 632, 0xfff9df],
				[center, 622, 608, 0x79b6d3],
				[center, 620, 623, 0x273e62],
				[center, 611, 614, 0x24395a],
			]
		],
		notForCnt: true,
	}, { // 21 BUFF_REFRESH: 舞技强化_刷新（仅识别）
		desc: [1280, 720,
			[
				[right, 1216, 634, 0xa6fdff],
				[right, 1240, 647, 0x2b4569],
				[right, 1184, 647, 0x294366],
				[right, 1205, 657, 0xecfafe],
			]
		],
		notForCnt: true,
	}, { // 22 BUFF_REFRESH_DARK: 舞技强化_刷新_暗（刷新次数用完，仅识别）
		desc: [1280, 720,
			[
				[right, 1205, 658, 0xf7f7f7],
				[right, 1217, 634, 0xe3e3e3],
				[right, 1184, 648, 0x3f3f40],
				[right, 1240, 647, 0x414141],
			]
		],
		notForCnt: true,
	}, { // 23 SKILL_UPGRADE: 舞技强化
		desc: [1280, 720,
			[
				[right, 1093, 184, 0xfbf9e4],
				[right, 1093, 176, 0xfaf8e7],
				[right, 1103, 203, 0xf7f1cb],
				[right, 1088, 483, 0x313a45],
			]
		],
		oper: [
			[center, 1280, 720, 1030, 555, 1150, 590, 350], // 舞技强化
		],
	}, { // 24 SKILL_UPGRADE_PICK: 舞技强化-选择强化
		desc: [1280, 720,
			[
				[left, 280, 267, 0xffffea],
				[right, 642, 276, 0xffffff],
				[right, 1021, 255, 0x953e5b],
				[left, 295, 462, 0x2a6b9e],
				[right, 654, 454, 0x1e6297],
				[right, 1010, 458, 0x22669b],
			]
		],
		oper: [
			[center, 1280, 720, 245, 505, 335, 535, 350], // 选择强化
		],
	}, { // 25 BOSS_CHALLENGE: 首领挑战
		desc: [1280, 720,
			[
				[right, 891, 642, 0x175c8f],
				[right, 1146, 647, 0xcde7ef],
				[right, 1117, 592, 0x2f2f2f],
				[right, 1162, 637, 0x2c2c2c],
				[right, 1187, 603, 0xb1b9ce],
			]
		],
		oper: [
			[center, 1280, 720, 1120, 600, 1200, 675, 1500], // 首领挑战
		],
	}, { // 26 BATTLE_FAIL_GIVEUP: 战斗失败_放弃前行
		desc: [1280, 720,
			[
				[center, 460, 450, 0xdf684f],
				[center, 580, 450, 0xdf6850],
				[center, 700, 450, 0xc99954],
				[center, 820, 450, 0xe9b05e],
				[center, 600, 350, 0xd9c5ae],
				[center, 405, 490, 0xbba791],
				[center, 600, 490, 0xbaa690],
			]
		],
		oper: [
			[center, 1280, 720, 670, 412, 845, 468, 1000],
		],
	}, { // 27 BATTLE_FAIL_CONFIRM: 战斗失败_确定放弃
		desc: [1280, 720,
			[
				[center, 442, 222, 0x644434],
				[center, 819, 222, 0x6a4737],
				[center, 475, 352, 0xcbb59c],
				[center, 692, 417, 0xf3b25e],
				[center, 575, 408, 0xdf6851],
				[center, 800, 397, 0x993b2f],
				[center, 795, 346, 0xcbb59c],
				[center, 478, 364, 0xcbb59c],
			]
		],
		oper: [
			[center, 1280, 720, 680, 397, 802, 448, 1000],
		],
	}, { // 28 SETTLE_DONE: 结算_完成（统计、推送、切换方案）
		desc: [1280, 720,
			[
				[right, 1195, 639, 0xd3c5ab],
				[right, 1208, 631, 0x2d2c2b],
				[right, 1183, 684, 0x928a7a],
				[right, 1190, 670, 0x3e3b31],
				[right, 1160, 667, 0x646159],
			]
		],
		oper: [
			[center, 1280, 720, 394, 617, 903, 699, 500], // 结算-继续
		],
	}];
	operatorFunc(thisScript: Script, thisOperator: IFuncOperator[]): boolean {
		const g = thisScript.global;
		// Rhino 首次调用 analyzeD6Map 才编译其中的热点循环，导致进图后第一次识别明显变慢。
		// 这里在 323 首次执行时用合成图预热，把一次性成本提前到开局阶段。
		if (!g.d6jueWarmed) {
			g.d6jueWarmed = true;
			warmUpD6Map();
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
		const thisConf = thisScript.scheme.config['323'] || {};
		const debugMode = isD6DebugMode();
		const mapSettleMs = D6_MAP_SETTLE_MS;
		const mapRetryMs = D6_MAP_SIG_WAIT;
		// 点击后多久没有离图/岛屿证据才允许重试（固定使用内部调优常量）。
		const stepRetryMs = D6_STEP_RETRY_MS;
		const now = () => new Date().getTime();

		const createRun = (mapSwitchLogged = false, buffPatternWarned = false) => ({
			stepTracker: null as D6StepTracker | null,
			stepCounterRead: null as {
				rowKey: string;
				result: D6StepCounterResult | null;
				attempts: number;
				firstTime: number;
				lastTime: number;
				exhausted: boolean;
				missLogged: boolean;
				rejectLogged: boolean;
				waitLogged: boolean;
				matchLogged: boolean;
				pendingTimeoutLogged: boolean;
			} | null,
			mapCache: null as { hash: string; state: D6MapState | null } | null,
			lastMapHash: '',
			hasReadMap: false,
			mapSwitchLogged,
			buffPatternWarned,
			bossDetectLogged: false,
			shopGridMissLogged: false,
			shopEnterTime: 0,
			lastWalletOcrTime: 0,
			startRepeatIgnored: false,
			islandKey: '',
			islandGainDone: false,
			islandBuffGainDone: false,
			preSkillBuffSample: null as D6RegionSample | null,
			huanxiUsedSeq: -1,
			lastSlot: '',
			mapReadUnlockAt: 0,
			mapClickUnlockAt: 0,
			unknownFirstAt: 0,
			unknownLastAt: 0,
			unknownNotified: false,
			buffLock: null as { start: number; until: number; ms: number; sample: D6RegionSample | null } | null,
			buffScreen: null as {
				settled: boolean;
				refreshCount: number;
				refreshFailCount: number;
				lastRefreshAt: number;
				lastSeenAt: number;
				walletOcrSkipUntil: number;
			} | null,
			buffLastPickAt: 0,
			pendingCost: null as { cost: number; source: string; walletBefore: number; at: number } | null,
			huanxi: null as { at: number; beforeSig: string; candidateSig: string; candidateAt: number } | null,
			shopBuy: null as { stage: number; at: number; lastOper: number[][]; retried: boolean } | null,
			anchorXCache: {} as { [slotIndex: number]: number },
		});
		const getRun = () => {
			if (!g.d6jueRun) g.d6jueRun = createRun();
			return g.d6jueRun;
		};
		const getBuffScreen = () => {
			const r = getRun();
			if (!r.buffScreen) {
				r.buffScreen = {
					settled: false,
					refreshCount: 0,
					refreshFailCount: 0,
					lastRefreshAt: 0,
					lastSeenAt: 0,
					walletOcrSkipUntil: 0,
				};
			}
			return r.buffScreen;
		};

		// 首领战超过 60 秒仍未结算，停止脚本，避免失败界面未识别时无限挂机
		if (g.d6jueBossStartTime && now() - g.d6jueBossStartTime > 60000) {
			const msg = '首领战超过60秒未结束，停止脚本';
			console.log('[d6jue] ' + msg);
			d6AnalysisLog('boss.timeout', {
				step: g.d6jueStepLeft || 0,
				power: g.d6juePowerLevel || 0,
				lei: g.d6jueLeiLevel || 0,
			});
			g.d6jueBossStartTime = 0;
			thisScript.myToast(msg);
			thisScript.rerun('__停止脚本__');
			return true;
		}
		const perfLog = (name: string, ms: number, detail = '', alwaysFile = false) => {
			if (!debugMode) return;
			const line = `[d6jue-perf] ${name} ${ms}ms${detail ? ' ' + detail : ''}`;
			if (ms >= 120) console.log(line);
			if (alwaysFile || ms >= 120) perfLogLine(line);
		};
		const run0 = getRun();
		if (!run0.mapSwitchLogged) {
			const orderText = (priority: { [key: string]: number }) => Object.keys(priority)
				.sort((a, b) => priority[b] - priority[a])
				.join(' > ');
			console.log('[d6jue-map] 识别方式=图标模板+行列结构推断，主地图按可达节点顺序点固定选择位');
			console.log(`[d6jue-map] 岛屿顺序(未通关): ${orderText(MAP_PRIORITY)}`);
			console.log(`[d6jue-map] 岛屿顺序(通关后): ${orderText(MAP_PRIORITY_CLEARED)}`);
			run0.mapSwitchLogged = true;
		}

		// 过滤没有 desc 的 operator（如仅含点击坐标的 OP.MAP_SLOTS）
		const isReady = (item?: IFuncOperator): item is IFuncOperator => !!(item && item.desc && item.desc.length);

		// 步数状态机：纯逻辑在上方 D6StepTracker，这里只负责配置和同步到 g。
		const getStepTracker = (): D6StepTracker => {
			const r = getRun();
			if (!r.stepTracker) {
				// 进程刚启动时无法确定是“新开局”还是“中途接手”：
				// 先按满步数、未初始化处理，由计数器连续两次一致后再校准到真实剩余步数。
				// 这样不会把上一次运行残留的 g.d6jueStepLeft 当成当前局的步数。
				const tracker = new D6StepTracker({ totalSteps: D6_TOTAL_STEPS });
				tracker.reset(D6_TOTAL_STEPS, false, now());
				r.stepTracker = tracker;
				d6AnalysisLog('step.init', { left: D6_TOTAL_STEPS, mode: 'lazy' });
			}
			const tracker = r.stepTracker as D6StepTracker;
			tracker.configure({
				totalSteps: D6_TOTAL_STEPS,
				settleMs: mapSettleMs,
				retryMinMs: stepRetryMs,
				// 半透明小地图背景飘云会导致吞点击后 mapHash 仍变化；实机有效进岛 0.6~1.4s 即离图，
				// 3500ms 足以避开入岛过渡，同时将偶发吞点击的补点惩罚从 8s 降到 3.5s。
				retryHashChangedMs: Math.max(stepRetryMs, D6_STEP_RETRY_HASH_CHANGED_MS),
				weakRowMs: 3500,
				counterMinConfidence: 0.55,
				bloomEvery: 5,
				bloomFixMaxGap: 2,
				counterConfirmGapMs: 2000,
			});
			return tracker;
		};
		const syncStepState = () => {
			const tracker = getStepTracker();
			g.d6jueStepLeft = tracker.left;
			g.d6jueStepPending = tracker.pending;
		};
		// 岛屿界面证据：只标记 committed，真正扣步等下一次稳定地图。
		const noteStepIsland = (source: string) => {
			const tracker = g.d6jueRun && (g.d6jueRun.stepTracker as D6StepTracker | null);
			if (!tracker || !tracker.pending) return;
			if (!tracker.noteIsland(now(), source)) return;
			d6AnalysisLog('step.island_seen', {
				source,
				left: tracker.left,
				step: tracker.stepNo,
				seq: tracker.islandSeq,
			});
		};
		getStepTracker();
		syncStepState();

		const oper = (indexes: number[], name: string, retest = 0): boolean => {
			const operator = indexes.map(index => thisOperator[index]).filter(isReady);
			if (operator.length === 0) return false;
			const t0 = now();
			const matched = !!thisScript.oper({ id: 323, name, operator }, retest);
			const dt = now() - t0;
			if (debugMode && dt >= 120) perfLog(`oper ${name}`, dt, `matched=${matched} retest=${retest}`);
			const tracker = g.d6jueRun && (g.d6jueRun.stepTracker as D6StepTracker | null);
			if (matched && tracker && tracker.pending) {
				for (let i = 0; i < indexes.length; i++) {
					if (!D6_STEP_MAP_OPERATORS[indexes[i]]) {
						noteStepIsland(name);
						break;
					}
				}
			}
			return matched;
		};

		// 读取当前缓存帧的 buff 卡面采样（32×12 直接 getPixel，约 1~2ms；轮询前需先 keepScreen）
		const readBuffCardsSample = (): D6RegionSample | null => {
			try {
				const helper = thisScript.helperBridge.helper;
				const region = D6_BUFF_CARDS_DEV_REGION;
				const sr = helper.GetPoint(region.x0, region.y0, left);
				const er = helper.GetPoint(region.x1, region.y1, left);
				if (sr.x >= er.x || sr.y >= er.y) return null;
				const bitmap = helper.GetBitmap(sr.x, sr.y, er.x, er.y);
				if (!bitmap) return null;
				try {
					return d6BitmapSample(bitmap, 32, 12);
				} finally {
					try {
						bitmap.recycle();
					} catch (e) {
						// 忽略回收异常
					}
				}
			} catch (e) {
				return null;
			}
		};
		const isBuffCardsSwapped = (before: D6RegionSample | null, cur: D6RegionSample | null): { swapped: boolean; avgL1: number; ratio30: number } => {
			const diff = d6SampleDiff(before, cur);
			return {
				swapped: diff.avgL1 >= D6_BUFF_SWAP_L1 || diff.ratio30 >= D6_BUFF_SWAP_RATIO,
				avgL1: diff.avgL1,
				ratio30: diff.ratio30,
			};
		};
		const isBuffCardsSettled = (prev: D6RegionSample | null, cur: D6RegionSample | null): boolean => {
			if (!prev || !cur) return false;
			const diff = d6SampleDiff(prev, cur);
			return diff.avgL1 < D6_BUFF_STABLE_L1 && diff.ratio30 < D6_BUFF_STABLE_RATIO;
		};

		// 选择 buff/舞技后锁住，直到选择界面消失或混沌精英确认换出稳定的新一组卡。
		// 普通界面靠“界面消失”立即解锁；混沌精英第二轮界面不会消失，
		// 满 D6_BUFF_SELECT_LOCK_MIN_MS 后若采样确认卡面已换新且相邻帧稳定，提前解锁，
		// 避免每次都等满 1.8s 超时；未检测到换卡时保留 1.8s 超时兜底，防重复点击旧卡。
		const buffSelectLocked = () => {
			const lock = g.d6jueRun && g.d6jueRun.buffLock;
			return !!(lock && now() < lock.until);
		};
		const clearBuffSelectLock = () => {
			if (g.d6jueRun) g.d6jueRun.buffLock = null;
		};
		const lockBuffSelect = (ms = D6_BUFF_SELECT_LOCK_MS, sample: D6RegionSample | null = null) => {
			const t = now();
			getRun().buffLock = { start: t, until: t + ms, ms, sample };
		};

		// 选择锁：buff/舞技界面已经切走就解除；混沌精英确认换卡稳定可提前解除；超时兜底，避免卡死
		const activeBuffLock = g.d6jueRun && g.d6jueRun.buffLock;
		if (activeBuffLock) {
			const selectOps = [OP.BUFF_REFRESH, OP.SKILL_UPGRADE_PICK, OP.BUFF_REFRESH_DARK].map(index => thisOperator[index]).filter(isReady);
			const buffCardOps = [OP.BUFF_REFRESH, OP.BUFF_REFRESH_DARK].map(index => thisOperator[index]).filter(isReady);
			const skillModalOps = [OP.SKILL_UPGRADE_PICK].map(index => thisOperator[index]).filter(isReady);
			const checkStillSelecting = () => selectOps.length > 0 && thisScript.desc({
				id: 323,
				name: '六道觉_选择界面锁检测',
				operator: selectOps,
			}, thisScript.scheme.commonConfig);
			const checkBuffCardsVisible = () => buffCardOps.length > 0 && thisScript.desc({
				id: 323,
				name: '六道觉_卡面界面锁检测',
				operator: buffCardOps,
			}, thisScript.scheme.commonConfig);
			const checkSkillModalVisible = () => skillModalOps.length > 0 && thisScript.desc({
				id: 323,
				name: '六道觉_舞技弹窗锁检测',
				operator: skillModalOps,
			}, thisScript.scheme.commonConfig);
			const stillSelecting = checkStillSelecting();
			if (!stillSelecting || now() >= activeBuffLock.until) {
				// 锁到期时选择界面还在：记录一次便于确认是否由选择锁超时解除。
				if (stillSelecting) {
					d6AnalysisLog('buff.lock_timeout', { ms: activeBuffLock.ms || D6_BUFF_SELECT_LOCK_MS });
				}
				clearBuffSelectLock();
			} else if (
				activeBuffLock.sample
					&& now() - activeBuffLock.start >= D6_BUFF_SELECT_LOCK_MIN_MS
					&& checkBuffCardsVisible()
					&& !checkSkillModalVisible()
			) {
				const lockSample = activeBuffLock.sample as D6RegionSample;
				const curSample = readBuffCardsSample();
				const swap = isBuffCardsSwapped(lockSample, curSample);
				if (swap.swapped) {
					// 确认到新一组卡出现后，隔 150ms 再验一帧稳定，避开获得技能横幅淡出期
					sleep(D6_BUFF_REFRESH_CONFIRM_MS);
					thisScript.keepScreen();
					if (!checkStillSelecting()) {
						clearBuffSelectLock();
					} else if (checkBuffCardsVisible() && !checkSkillModalVisible()) {
						const nextSample = readBuffCardsSample();
						const swap2 = isBuffCardsSwapped(lockSample, nextSample);
						if (swap2.swapped && isBuffCardsSettled(curSample, nextSample)) {
							const elapsed = now() - activeBuffLock.start;
							d6AnalysisLog('buff.lock_early_unlock', {
								elapsed,
								avgL1: Number(swap2.avgL1.toFixed(1)),
								ratio: Number(swap2.ratio30.toFixed(2)),
							});
							clearBuffSelectLock();
						}
					}
				}
			}
		}
		// 选择动画期间不再执行任何点击（包括舞技强化的选择按钮），等界面切走或换卡完成
		if (buffSelectLocked()) return true;

		// 万相铃计算：进岛 +50 每岛一次；选buff +100 每岛一次（混沌精英第 2/2 轮回退第 1 轮预加后再结算）。
		const addWanxiangling = (amount: number, source: string) => {
			g.d6jueWanxiangling = (g.d6jueWanxiangling || 0) + amount;
			console.log(`[d6jue-wanxiangling] ${source}+${amount}，当前=${g.d6jueWanxiangling}`);
			d6AnalysisLog('wallet.gain', {
				amount,
				source,
				wallet: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				island: getRun().islandKey,
			});
		};
		// 岛屿上下文：每次点击主地图节点时换 key；同一节点的重试沿用同一 key。
		const beginIsland = (key: string) => {
			const r = getRun();
			if (key === r.islandKey) return;
			r.islandKey = key;
			r.islandGainDone = false;
			r.islandBuffGainDone = false;
			r.preSkillBuffSample = null;
			r.unknownFirstAt = 0;
			r.unknownLastAt = 0;
		};
		const ensureIsland = () => {
			const r = getRun();
			if (!r.islandKey) beginIsland(`mid:${g.d6jueStepLeft || 0}`);
			return r;
		};
		// 每座岛 +50 只记一次；source 记录实际到账触发点
		const addIslandGainOnce = (source: string) => {
			const r = ensureIsland();
			if (r.islandGainDone) return;
			r.islandGainDone = true;
			addWanxiangling(D6_ISLAND_GAIN, source);
		};
		// 每座岛选 buff/舞技 +100 只计一次；混沌精英进入第 2/2 轮时先回退第 1 轮预加，待第 2 轮结算。
		const addBuffGainOnce = (source: string) => {
			const r = ensureIsland();
			if (r.islandBuffGainDone) return;
			r.islandBuffGainDone = true;
			addWanxiangling(D6_ISLAND_BUFF_GAIN, source);
		};
		// 刷新费用不盲目扣：先挂起，等下一次 OCR 读数校验。
		const beginPendingRefreshCost = (cost: number, source: string, walletBefore: number) => {
			getRun().pendingCost = { cost, source, walletBefore, at: now() };
		};
		// OCR 用于校验/校准每岛固定收益计算：读到值后和计算值比较，差值合理才同步。
		// 返回 true 表示本次 OCR 已校验通过一笔挂起的刷新扣费（costVerified=1）。
		const readWanxianglingOcr = (tag: string): boolean => {
			const r = getRun();
			// 等待卡面动画期间已经并行跑过 buff OCR，调用方紧接着的那次直接跳过。
			// 只跳过一次：消费后立刻清零，避免影响下一次刷新的费用校验。
			// 若当前有待校验的刷新扣费（pendingCost != null），不跳过也不受 1200ms 节流限制，
			// 避免快速 enter/refresh 间隔缩短后漏掉首轮刷新费用校验。
			if (!r.pendingCost && tag === 'buff' && r.buffScreen && now() < r.buffScreen.walletOcrSkipUntil) {
				r.buffScreen.walletOcrSkipUntil = 0;
				return false;
			}
			const t = now();
			if (!r.pendingCost && t - r.lastWalletOcrTime < 1200) return false;
			r.lastWalletOcrTime = t;
			try {
				const helper = thisScript.helperBridge.helper;
				const readRegion = (x1: number, y1: number, x2: number, y2: number) => {
					const sr = helper.GetPoint(x1, y1, right);
					const er = helper.GetPoint(x2, y2, right);
					const result = thisScript.findNum(0, [sr.x, sr.y, er.x, er.y]);
					const list = Array.isArray(result) ? result : [];
					const out: { text: string; value: number }[] = [];
					for (const item of list) {
						const text = item && item.label !== undefined ? String(item.label) : '';
						const value = parseInt(text.replace(/[^\d]/g, ''), 10);
						if (!isNaN(value)) out.push({ text, value });
					}
					return out;
				};
				const leadingZero = (text: string) => {
					const digits = text.replace(/[^\d]/g, '');
					return digits.length > 1 && digits.charAt(0) === '0';
				};
				const internal = g.d6jueWanxiangling || 0;
				const regions = [[1160, 8, 1275, 62], [1100, 0, 1270, 60]];
				let chosen: { text: string; value: number } | null = null;
				let first: { text: string; value: number } | null = null;
				const allText: string[] = [];
				for (const region of regions) {
					const candidates = readRegion(region[0], region[1], region[2], region[3]);
					for (const candidate of candidates) {
						if (leadingZero(candidate.text)) continue;
						allText.push(candidate.text);
						if (!first) first = candidate;
						if (Math.abs(candidate.value - internal) <= D6_WALLET_OCR_DIFF_MAX
							&& (!chosen || Math.abs(candidate.value - internal) < Math.abs(chosen.value - internal))) {
							chosen = candidate;
						}
					}
					// 第一个区域读数与计算值接近就直接用；差得较多时再读旧区域，防止少读前导数字
					if (chosen && Math.abs(chosen.value - internal) <= 200) break;
				}
				const picked = chosen || first;
				const value = picked ? picked.value : NaN;
				const valid = !isNaN(value) && value >= 0 && Math.abs(value - internal) <= D6_WALLET_OCR_DIFF_MAX;
				const pending = r.pendingCost;
				const pendingCost = pending ? pending.cost : 0;
				const pendingSource = pending ? pending.source : '';
				const pendingBefore = pending ? pending.walletBefore : 0;
				let calc = internal;
				let costVerified = 0;
				let costDrop: number | '' = '';
				if (valid && pending && pendingCost > 0) {
					costDrop = pendingBefore - value;
					costVerified = Math.abs(costDrop - pendingCost) <= 20 ? 1 : 0;
					if (costVerified) calc = Math.max(0, internal - pendingCost);
					if (pendingSource === 'buff_refresh') {
						const bs = getBuffScreen();
						if (costVerified) {
							bs.refreshFailCount = 0;
						} else if (costDrop <= 0) {
							// 刷新按钮在余额不足但仍有剩余次数时保持亮蓝色，点击只弹“万相铃不足”不会扣费；
							// 观测到未扣费立即熔断本屏刷新，防止死循环点击。
							bs.refreshFailCount++;
							console.log(`[d6jue-buff] 刷新未扣费(drop=${costDrop}, ocr=${value})，熔断本屏继续刷新`);
						}
					}
					r.pendingCost = null;
					d6AnalysisLog('wallet.cost_check', {
						source: pendingSource,
						cost: pendingCost,
						before: pendingBefore,
						ocr: value,
						drop: costDrop,
						verified: costVerified,
						applied: costVerified,
						step: g.d6jueStepLeft || 0,
					});
					console.log(`[d6jue-wallet] ${pendingSource}费用校验: 预期-${pendingCost} 实际-${costDrop} ${costVerified ? '✓' : '✗'}`);
				} else if (!valid && pending && pendingCost > 0 && now() - pending.at > 8000) {
					// 刷新后要等卡面稳定（buff 最长约 4s），再留给下一轮 OCR；超时放宽到 8s
					r.pendingCost = null;
					d6AnalysisLog('wallet.cost_check', {
						source: pendingSource,
						cost: pendingCost,
						before: pendingBefore,
						verified: 0,
						applied: 0,
						reason: 'ocr_timeout',
						step: g.d6jueStepLeft || 0,
					});
					console.log(`[d6jue-wallet] ${pendingSource}费用OCR校验超时，未自动扣费`);
				}
				const rawDiff = valid ? value - calc : '';
				let synced = 0;
				let walletAfter = internal;
				if (valid) {
					walletAfter = calc;
					if (value !== calc) {
						walletAfter = value;
						synced = 1;
						d6AnalysisLog('wallet.sync', {
							tag,
							from: calc,
							to: value,
							delta: value - calc,
							ocr: value,
							rawDiff,
							step: g.d6jueStepLeft || 0,
						});
						console.log(`[d6jue-wallet] OCR校准(${tag}) 计算 ${calc} -> ${value}（差=${rawDiff}）`);
					}
					if (walletAfter !== internal) g.d6jueWanxiangling = walletAfter;
				}
				d6AnalysisLog('wallet.ocr', {
					tag,
					ocr: valid ? value : '?',
					text: picked ? picked.text : allText.join('|'),
					rawValue: picked ? picked.value : '',
					wallet: internal,
					walletAfter,
					diff: rawDiff,
					costVerified,
					readError: valid ? 0 : 1,
					synced,
					step: g.d6jueStepLeft || 0,
				});
				console.log(`[d6jue-wallet] OCR(${tag}) 游戏=${valid ? value : '?'}${valid ? '' : `（读取异常${allText.length ? ':' + allText.join('|') : ''}）`} 计算=${internal}${valid ? ` 校验后=${calc} 差=${rawDiff}` : ''}`);
				return costVerified === 1;
			} catch (e) {
				console.log(`[d6jue-wallet] OCR(${tag}) 异常: ${e}`);
				return false;
			}
		};
		// 离开当前 buff 界面/换下一组卡时重置入场与刷新计数
		const resetBuffScreenState = () => {
			if (g.d6jueRun) g.d6jueRun.buffScreen = null;
		};

		/**
			 * 等 buff 卡面动画结束。
			 *
			 * - enter：固定等 D6_BUFF_ENTER_SETTLE_MS（450ms，视频 4fps 实测 0.25~0.50s 已清晰落位），
			 *   期间并行跑钱包 OCR（约 350ms），不额外多读 hash；
			 * - refresh：点击后先执行 duringWait（350ms + 钱包 OCR 约 700ms），
			 *   随后轮询 32×12 卡面采样 L1 差异（相对点击前 >=15 或差异点 >=12%）且相邻 150ms 稳定（L1<10）即早退，
			 *   常规约 0.85~0.95s（旧固定 2.8s），慢设备兜底到 D6_BUFF_REFRESH_MAX_MS（2.5s）。
			 */
		const waitBuffCardsStable = (
			reason: string,
			minMs: number,
			prevSample: D6RegionSample | null = null,
			duringWait?: () => boolean | void,
		): boolean => {
			const t0 = now();
			let costVerified = false;
			if (duringWait) {
				try {
					costVerified = !!duringWait();
				} catch (e) {
					// 并行任务失败不影响卡面等待
				}
			}
			let hash = '';
			let changed = false;
			let ocrEarly = false;
			let timeout = false;
			if (reason !== 'refresh' || !prevSample) {
				const settleMs = reason === 'refresh'
					? Math.max(minMs, D6_BUFF_REFRESH_MAX_MS)
					: Math.max(minMs, D6_BUFF_ENTER_SETTLE_MS);
				const remain = settleMs - (now() - t0);
				if (remain > 0) sleep(remain);
			} else {
				const remainMin = Math.max(minMs, D6_BUFF_REFRESH_MIN_MS) - (now() - t0);
				if (remainMin > 0) sleep(remainMin);
				let lastPoll: D6RegionSample | null = null;
				while (now() - t0 < D6_BUFF_REFRESH_MAX_MS) {
					thisScript.keepScreen();
					const cur = readBuffCardsSample();
					if (cur) hash = cur.hash;
					const swap = isBuffCardsSwapped(prevSample, cur);
					if (swap.swapped) {
						changed = true;
						if (lastPoll && isBuffCardsSettled(lastPoll, cur)) {
							break;
						}
						// 首次看到换卡：短等 150ms 复核相邻帧稳定，避免在淡入过渡帧读错卡
						const confirmWait = Math.min(D6_BUFF_REFRESH_CONFIRM_MS, Math.max(0, D6_BUFF_REFRESH_MAX_MS - (now() - t0)));
						if (confirmWait <= 0) break;
						sleep(confirmWait);
						thisScript.keepScreen();
						const next = readBuffCardsSample();
						if (next) hash = next.hash;
						if (isBuffCardsSettled(cur, next)) {
							break;
						}
						lastPoll = next;
						continue;
					}
					// 新旧三张卡配色较接近时，avgL1/ratio30 可能未达换卡阈值；
					// 若 OCR 已确认本次刷新真实扣费且已过正常换卡动画时长，结合 hash 变化 + 相邻帧稳定提前早退，
					// 避免白等满 2500ms 并防止误触发 refreshFailCount++ 熔断本屏剩余刷新。
					if (
						costVerified
							&& now() - t0 >= D6_BUFF_REFRESH_OCR_SETTLE_MS
							&& cur
							&& cur.hash !== prevSample.hash
							&& lastPoll
							&& isBuffCardsSettled(lastPoll, cur)
					) {
						changed = true;
						ocrEarly = true;
						break;
					}
					lastPoll = cur;
					const leftMs = D6_BUFF_REFRESH_MAX_MS - (now() - t0);
					if (leftMs <= 0) break;
					sleep(Math.min(D6_BUFF_REFRESH_POLL_MS, leftMs));
				}
				if (!changed) {
					timeout = true;
					// 刷新后卡面 2.5s 仍无变化且未确认扣费（如余额不足/按钮无效），熔断本屏继续刷新；
					// 若 OCR 已确认本次扣费，不误熔断剩余刷新次数。
					if (!costVerified) {
						getBuffScreen().refreshFailCount++;
					}
				}
			}
			const bs = getBuffScreen();
			const waited = now() - t0;
			perfLog('buff.wait', waited, `reason=${reason} changed=${changed ? 1 : 0} ocrEarly=${ocrEarly ? 1 : 0} timeout=${timeout ? 1 : 0} refresh=${bs.refreshCount}`, true);
			d6AnalysisLog('buff.wait', {
				reason,
				waited,
				changed: changed ? 1 : 0,
				ocrEarly: ocrEarly ? 1 : 0,
				timeout: timeout ? 1 : 0,
				hash,
				refresh: bs.refreshCount,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
			});
			console.log(`[d6jue-buff] 卡面等待(${reason}) ${waited}ms changed=${changed ? 'T' : 'F'}${ocrEarly ? '(ocr)' : ''} timeout=${timeout ? 'T' : 'F'} hash=${hash || (prevSample ? '?' : '-')}`);
			return true;
		};
		// 舞技强化/buff 界面右下角刷新：OCR 可用时等下一次读数校验费用
		const refreshBuffSelection = () => {
			const before = g.d6jueWanxiangling || 0;
			// 点击前采样卡面：刷新后按 L1 差异确认换卡 + 稳定早退
			const prevSample = readBuffCardsSample();
			const prevHash = prevSample ? prevSample.hash : '';
			const bs = getBuffScreen();
			bs.refreshCount++;
			bs.lastRefreshAt = now();
			// 费用挂起和日志都放在点击前：日志时间≈真实点击时间，便于和视频对齐
			beginPendingRefreshCost(D6_BUFF_REFRESH_COST, 'buff_refresh', before);
			console.log(`[d6jue-lei] 刷新buff -${D6_BUFF_REFRESH_COST}，当前计算余额=${g.d6jueWanxiangling}（等OCR校验）`);
			d6AnalysisLog('buff.refresh', {
				cost: D6_BUFF_REFRESH_COST,
				walletBefore: before,
				wallet: g.d6jueWanxiangling || 0,
				costPending: 1,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				step: g.d6jueStepLeft || 0,
				refresh: bs.refreshCount,
				prevHash,
			});
			thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
				[right, 1280, 720, 1180, 625, 1235, 675, 0],
			]));
			// 点击后钱包很快扣费，OCR 放在换卡等待期间并行跑；调用方紧接着的
			// readWanxianglingOcr('buff') 用 skipUntil 跳过，避免重复读。
			waitBuffCardsStable('refresh', D6_BUFF_REFRESH_MIN_MS, prevSample, () => {
				// 点击后游戏钱包约 0.3s 才刷新；先等一小段再 OCR，避免读到扣费前的值。
				sleep(350);
				const verified = readWanxianglingOcr('buff');
				getBuffScreen().walletOcrSkipUntil = now() + 3000;
				return verified;
			});
			// 换卡稳定后保持 settled=true，下一轮不再重复 enter 等待。
			const bsAfter = getBuffScreen();
			bsAfter.settled = true;
			bsAfter.lastSeenAt = now();
		};

		// 只提示一次缺失的图标配置
		if (!getRun().buffPatternWarned) {
			const missing = D6_KNOWN_BUFF_NAMES.filter(name => {
				if (name.includes('轰雷')) return false;
				const conf = thisScript.multiFindColors[buffColorKey(name)];
				return !conf || !conf.desc || conf.desc.length === 0;
			});
			if (missing.length > 0) {
				console.log(`[d6jue-buff] 缺少图标取色: ${missing.join('、')}；未识别的卡仍可能被选中`);
			}
			getRun().buffPatternWarned = true;
		}

		const buffButtons = [
			[150, 555, 330, 590],
			[420, 555, 600, 590],
			[690, 555, 870, 590],
		];
		const buffCardSplit1 = thisScript.helperBridge.helper.GetPoint(350, 0, left).x;
		const buffCardSplit2 = thisScript.helperBridge.helper.GetPoint(620, 0, left).x;
		const cardIndexByX = (x: number): number => x < buffCardSplit1 ? 0 : x < buffCardSplit2 ? 1 : 2;

		const isBuffSelectable = (name: string): boolean => {
			if (D6_BUFF_BLACKLIST.includes(name)) return false;
			if (name === CAUTION_BUFF_CHIFEN && (g.d6jueLeiLevel || 0) < 1) return false;
			if (name === '六道轰雷' && (g.d6jueLeiLevel || 0) >= 3) return false;
			return true;
		};

		// 识别三张卡片的图标；未识别的记为 null（按“黑名单外默认可选”处理）
		const scanBuffCards = (): { name: string | null; index: number }[] => {
			const t0 = now();
			let scans = 1;
			const cards = [
				{ name: null as string | null, index: 0 },
				{ name: null as string | null, index: 1 },
				{ name: null as string | null, index: 2 },
			];
			const lei = thisScript.findMultiColor('六道觉_六道轰雷');
			if (lei) {
				cards[cardIndexByX(lei.x)].name = '六道轰雷';
			}
			for (let i = 0; i < D6_KNOWN_BUFF_NAMES.length; i++) {
				const name = D6_KNOWN_BUFF_NAMES[i];
				if (name.includes('轰雷')) continue;
				const key = buffColorKey(name);
				const conf = thisScript.multiFindColors[key];
				if (!conf || !conf.desc || conf.desc.length === 0) continue;
				scans++;
				const point = thisScript.findMultiColor(key);
				if (point) {
					const index = cardIndexByX(point.x);
					if (!cards[index].name) cards[index].name = name;
				}
			}
			const dt = now() - t0;
			if (debugMode && dt >= 100) {
				perfLog('buff.scan', dt, `findMultiColor=${scans} cards=${cards.map(c => c.name || '?').join(',')}`, true);
			}
			const bsScan = getRun().buffScreen;
			d6AnalysisLog('buff.scan', {
				cards: cards.map(c => c.name || '?').join('/'),
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
				refresh: bsScan ? bsScan.refreshCount : 0,
				sinceRefresh: bsScan && bsScan.lastRefreshAt ? now() - bsScan.lastRefreshAt : -1,
			});
			return cards;
		};

		const clickBuffCard = (index: number, name: string | null): boolean => {
			if (buffSelectLocked()) return true;
			if (name && !isBuffSelectable(name)) {
				console.log(`[d6jue-buff] 拒绝选择不可用buff: ${name}`);
				return false;
			}
			const button = buffButtons[index];
			if (!button) return false;
			const r = getRun();
			// 锁从真实点击时刻开始计，不能等 regionClick 内部的 500ms 点击后 sleep 结束；
			// 附带点击前卡面采样，便于混沌精英换出第二组卡后提前解锁。
			const pickSample = readBuffCardsSample();
			r.preSkillBuffSample = null;
			r.buffLastPickAt = now();
			lockBuffSelect(D6_BUFF_SELECT_LOCK_MS, pickSample);
			thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
				[left, 1280, 720, button[0], button[1], button[2], button[3], 500],
			]));
			// 选卡后界面会关闭或换下一组卡（混沌精英第二轮），下次命中按新界面重新等入场
			resetBuffScreenState();
			// 每座岛选 buff +100 只计一次；混沌精英第 2/2 轮会在 buff.continuation 先回退第 1 轮预加
			addBuffGainOnce(`选buff:${name || '未知'}`);
			if (name === '六道轰雷') {
				g.d6jueLeiLevel = (g.d6jueLeiLevel || 0) + 1;
			}
			console.log(`[d6jue-buff] 选择buff: ${name || '未知'}，位置=${index + 1}`);
			d6AnalysisLog('buff.pick', {
				name: name || 'unknown',
				pos: index + 1,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				island: r.islandKey,
				step: g.d6jueStepLeft || 0,
			});
			return true;
		};

		const selectLei = (): boolean => {
			if ((g.d6jueLeiLevel || 0) >= 3) return false;
			const lei = thisScript.findMultiColor('六道觉_六道轰雷');
			const bsLei = getRun().buffScreen;
			d6AnalysisLog('buff.lei_check', {
				found: !!lei,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
				refresh: bsLei ? bsLei.refreshCount : 0,
				sinceRefresh: bsLei && bsLei.lastRefreshAt ? now() - bsLei.lastRefreshAt : -1,
			});
			if (!lei) return false;
			return clickBuffCard(cardIndexByX(lei.x), '六道轰雷');
		};

		// 死局强制选择：跳过黑名单/等级限制，直接点一张，并把本局标记为无法通关
		const forceClickBuffCard = (index: number, name: string | null): boolean => {
			if (buffSelectLocked()) return true;
			const button = buffButtons[index];
			if (!button) return false;
			const r = getRun();
			// 锁从真实点击时刻开始计，不能等 regionClick 内部的 500ms 点击后 sleep 结束；
			// 附带点击前卡面采样，便于混沌精英换出第二组卡后提前解锁。
			const pickSample = readBuffCardsSample();
			r.preSkillBuffSample = null;
			r.buffLastPickAt = now();
			lockBuffSelect(D6_BUFF_SELECT_LOCK_MS, pickSample);
			thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
				[left, 1280, 720, button[0], button[1], button[2], button[3], 500],
			]));
			resetBuffScreenState();
			addBuffGainOnce(`死局选buff:${name || '未知'}`);
			g.d6jueCantClear = true;
			console.log(`[d6jue-buff] 死局强制选择 ${name || '未知'}（位置=${index + 1}），标记无法通关=T`);
			d6AnalysisLog('buff.force', {
				name: name || 'unknown',
				pos: index + 1,
				step: g.d6jueStepLeft || 0,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				island: r.islandKey,
			});
			return true;
		};

		// 选择一张可用的已知buff；优先已知可用，未知卡作为兜底
		const selectAllowedBuff = (): boolean => {
			const cards = scanBuffCards();
			for (let i = 0; i < cards.length; i++) {
				const name = cards[i].name;
				if (name && isBuffSelectable(name)) {
					return clickBuffCard(i, name);
				}
			}
			for (let i = 0; i < cards.length; i++) {
				if (!cards[i].name) {
					return clickBuffCard(i, null);
				}
			}
			return false;
		};

		// 兜底随机：只从已知可用或未知卡片中选，排除黑名单/受限/满级轰雷
		const selectRandomAllowedBuff = (): boolean => {
			const cards = scanBuffCards();
			const candidates = cards.filter(card => {
				if (!card.name) return true;
				return isBuffSelectable(card.name);
			});
			if (candidates.length === 0) return false;
			const pick = candidates[Math.floor(Math.random() * candidates.length)];
			return clickBuffCard(pick.index, pick.name);
		};

		// 右上角小地图结构识别 + 自动选择点击
		// 每次均基于当前新帧的 12×12 快速像素采样（约 1~2ms）命中哈希缓存，
		// 不再使用会绕过新帧校验的纯时间 TTL 缓存；像素变化时才解包并运行 analyzeD6Map。
		const readMapState = () => {
			const t0 = now();
			const r = getRun();
			const isFirstRead = !r.hasReadMap;
			r.hasReadMap = true;
			r.lastMapHash = '';
			try {
				const helper = thisScript.helperBridge.helper;
				const region = D6_MINIMAP_DEV_REGION;
				const sr = helper.GetPoint(region.x0, region.y0, right);
				const er = helper.GetPoint(region.x1, region.y1, right);
				if (sr.x >= er.x || sr.y >= er.y) {
					if (isFirstRead) console.log('[d6jue-map] first read: invalid region');
					return null;
				}
				const bitmap = helper.GetBitmap(sr.x, sr.y, er.x, er.y);
				if (!bitmap) {
					if (isFirstRead) console.log('[d6jue-map] first read: null bitmap');
					return null;
				}
				const t1 = now();
				try {
					const sample = d6BitmapSample(bitmap, 12, 12);
					const hash = sample ? sample.hash : '';
					const tHash = now();
					if (hash && r.mapCache && r.mapCache.hash === hash) {
						r.lastMapHash = hash;
						perfLog('map.cache', tHash - t0, `first=${isFirstRead ? 1 : 0} bitmap=${t1 - t0} hash=${tHash - t1} nodes=${r.mapCache.state ? r.mapCache.state.nodes.length : 0}`, true);
						return r.mapCache.state;
					}
					const image = bitmapToImageData(bitmap);
					const t2 = now();
					const state = analyzeD6Map(image);
					if (state) {
						const shenmi = state.reachable.filter(n => n.type === '神秘');
						const zhanfang = state.reachable.filter(n => n.type === '绽放');
						if (shenmi.length > 0 && zhanfang.length > 0) {
							// 按实际游戏规则，神秘和绽放不会同屏；出现即识别冲突。
							// 只记录/截图，不在这轮点击；后续用截图修模板。
							const detail = state.reachable
								.map(n => `${d6MapColName(n.col)}${n.type}@${n.x},${n.y}:${n.score.toFixed(2)}`)
								.join('|');
							d6AnalysisLog('map.type_conflict', {
								nodes: detail,
								pin: state.pin ? `${state.pin.x},${state.pin.y}` : '',
							});
							if (debugMode) {
								try {
									const shot = images.captureScreen();
									const dir = context.getExternalFilesDir(null);
									if (dir) {
										const shotPath = `${dir.getAbsolutePath()}/d6jue_conflict_${now()}.png`;
										images.save(shot, shotPath);
										d6AnalysisLog('map.type_conflict_shot', { path: shotPath });
									}
									// 截图是整屏 bitmap，保存后必须回收，避免反复冲突时堆内存
									try {
										shot.recycle();
									} catch (e) {
										// 忽略回收异常
									}
								} catch (e) {
									// 截图失败不影响主流程
								}
							}
						}
					}
					r.mapCache = { hash, state };
					r.lastMapHash = hash;
					const t3 = now();
					perfLog('map.read', t3 - t0, `first=${isFirstRead ? 1 : 0} bitmap=${t1 - t0} pixels=${t2 - tHash} analyze=${t3 - t2} nodes=${state ? state.nodes.length : 0}`, true);
					return state;
				} finally {
					try {
						bitmap.recycle();
					} catch (e) {
						// 忽略回收异常
					}
				}
			} catch (e) {
				console.log(`[d6jue-map] 小地图识别异常: ${e}`);
				return null;
			}
		};

		// 右上角「X回合后迎战迦摩天」：数字模板识别。
		// X 是“当前回合之后还剩多少回合”，所以剩余步数 = X + 1。
		// 换行/奖励弹窗期间会短暂读不到：同一行允许 300~500ms 后重读；
		// pending 期间持续重读，用于确认计数器是否已经下降。
		const readStepCounter = (rowKey: string, pending: boolean): { result: D6StepCounterResult | null; exhausted: boolean } => {
			const t = now();
			const r = getRun();
			if (!r.stepCounterRead || r.stepCounterRead.rowKey !== rowKey) {
				r.stepCounterRead = {
					rowKey,
					result: null,
					attempts: 0,
					firstTime: t,
					lastTime: 0,
					exhausted: false,
					missLogged: false,
					rejectLogged: false,
					waitLogged: false,
					matchLogged: false,
					pendingTimeoutLogged: false,
				};
			}
			const state = r.stepCounterRead;
			if (!pending && state.result) return { result: state.result, exhausted: true };

			const maxAttempts = pending ? 8 : 3;
			const maxWait = pending ? 3500 : 3000;
			const interval = pending ? 500 : 700;
			const withinBudget = state.attempts < maxAttempts
				&& (state.attempts === 0 || t - state.firstTime <= maxWait);
			if (!withinBudget) {
				state.exhausted = true;
				if (state.result) {
					// pending 重读预算到期，但最后一次读取是成功的：这是“读到了但没变化”，
					// 不是识别失败。单独记事件，避免污染 map.counter_miss 统计。
					if (pending && !state.pendingTimeoutLogged) {
						state.pendingTimeoutLogged = true;
						d6AnalysisLog('map.counter_pending_timeout', {
							prev: g.d6jueStepLeft || 0,
							row: state.rowKey,
							attempts: state.attempts,
							value: state.result.value,
							digits: state.result.digits,
							conf: Number(state.result.confidence.toFixed(2)),
						});
					}
				} else if (!state.missLogged) {
					state.missLogged = true;
					d6AnalysisLog('map.counter_miss', {
						prev: g.d6jueStepLeft || 0,
						row: state.rowKey,
						attempts: state.attempts,
					});
				}
				return { result: state.result, exhausted: true };
			}
			if (state.attempts > 0 && t - state.lastTime < interval) {
				return { result: state.result, exhausted: !!state.result };
			}

			state.attempts++;
			state.lastTime = t;
			const t0 = now();
			let result: D6StepCounterResult | null = null;
			try {
				const helper = thisScript.helperBridge.helper;
				const sr = helper.GetPoint(1064, 234, right);
				const er = helper.GetPoint(1104, 264, right);
				if (sr.x < er.x && sr.y < er.y) {
					const bitmap = helper.GetBitmap(sr.x, sr.y, er.x, er.y);
					if (bitmap) {
						try {
							const image = bitmapToImageData(bitmap);
							result = recognizeD6StepCounter(image);
						} finally {
							try {
								bitmap.recycle();
							} catch (e) {
								// 忽略回收异常
							}
						}
					}
				}
			} catch (e) {
				result = null;
			}
			perfLog('map.counter_read', now() - t0, `ok=${result ? 1 : 0} row=${rowKey} try=${state.attempts}${result ? ` x=${result.value} digits=${result.digits} conf=${result.confidence.toFixed(2)}` : ''}`, true);
			if (result) {
				state.result = result;
				state.exhausted = true;
				return { result, exhausted: true };
			}
			state.result = null;
			if (state.attempts >= maxAttempts || now() - state.firstTime >= maxWait) {
				state.exhausted = true;
				if (!state.missLogged) {
					state.missLogged = true;
					d6AnalysisLog('map.counter_miss', {
						prev: g.d6jueStepLeft || 0,
						row: state.rowKey,
						attempts: state.attempts,
					});
				}
			}
			return { result: null, exhausted: state.exhausted };
		};

		// 回合数字读数只做校验/恢复：成功/校准/拒绝/等待分别记录，便于离线分析。
		const logStepCounterRead = (update: D6StepCounterUpdate, result: D6StepCounterResult): void => {
			const pending = update.reason.indexOf('pending') !== -1 || update.reason === 'counter_drop';
			const scr = getRun().stepCounterRead;
			if (update.accepted) {
				if (update.leftAfter === update.leftBefore && scr && scr.matchLogged) {
					return;
				}
				if (scr) scr.matchLogged = true;
				d6AnalysisLog('map.counter', {
					value: result.value,
					stepLeft: update.leftAfter,
					prev: update.leftBefore,
					digits: result.digits,
					conf: Number(result.confidence.toFixed(2)),
					mode: pending ? 'pending' : 'map',
					delta: update.leftAfter - update.leftBefore,
					reason: update.reason,
				});
				if (update.leftAfter !== update.leftBefore) {
					d6AnalysisLog('step.calibrate', {
						from: update.leftBefore,
						to: update.leftAfter,
						delta: update.leftAfter - update.leftBefore,
						counter: result.value,
						digits: result.digits,
						conf: Number(result.confidence.toFixed(2)),
						reason: update.reason,
						alerts: update.alerts.join(','),
						seq: update.islandSeq,
					});
					console.log(`[d6jue-map] 计数器校准（${update.reason}）：剩余${update.leftBefore} -> ${update.leftAfter}`);
				}
				return;
			}
			if (update.reason === 'bloom_conflict') {
				d6AnalysisLog('step.alert', {
					kind: 'bloom_conflict',
					counter: result.value,
					step: update.stepNo,
					left: update.leftBefore,
					digits: result.digits,
				});
				return;
			}
			if (
				update.reason === 'higher'
				|| update.reason === 'higher_pending'
				|| update.reason === 'higher_wait'
				|| update.reason === 'low_confidence'
				|| update.reason === 'invalid'
			) {
				if (scr && !scr.rejectLogged) {
					scr.rejectLogged = true;
					d6AnalysisLog('map.counter_reject', {
						value: result.value,
						next: result.value + 1,
						prev: update.leftBefore,
						conf: Number(result.confidence.toFixed(2)),
						digits: result.digits,
						reason: update.reason,
					});
				}
				return;
			}
			if (update.reason === 'lower_wait' || update.reason === 'resume_wait' || update.reason === 'restart_wait') {
				// 下一次必须真实重读，而不是把同一次缓存读数当成“第二次确认”。
				if (scr) {
					scr.result = null;
					scr.exhausted = false;
				}
				if (scr && !scr.waitLogged) {
					scr.waitLogged = true;
					d6AnalysisLog('map.counter_wait', {
						value: result.value,
						next: result.value + 1,
						prev: update.leftBefore,
						conf: Number(result.confidence.toFixed(2)),
						digits: result.digits,
						reason: update.reason,
					});
				}
			}
			if (update.reason === 'counter_drop_wait' && !update.committed && scr) {
				// 单次下降还不算数，强制下一次真实重读。
				scr.result = null;
				scr.exhausted = false;
			}
		};

		// 唤息专用签名：量化坐标，避免 NCC ±1~2px 抖动让同一行看起来一直在变；
		// 保留亮/暗，换图时节点行内容和亮暗都会变。不含定位针：唤息只刷新下一行，
		// 定位针不随换图移动，带上它只会增加抖动导致稳定判定失败。
		const huanxiSigOf = (state: D6MapState): string => {
			const nodes = state.nodes.map(n => `${n.type}${Math.round(n.x / 8) * 8}${n.bright ? 1 : 0}`).join('/');
			return `${nodes}|${Math.round(state.nextRowY / 8) * 8}`;
		};
		// 确认一次唤息扣款。只有签名已经离开点击前的行才允许扣；
		// stable/before_click 两种触发方式最终都走这里，保证一次点击只扣一次。
		const confirmHuanxiDeduction = (sig: string, how: string): boolean => {
			const r = getRun();
			if (!r.huanxi || !sig || sig === r.huanxi.beforeSig) return false;
			const elapsed = now() - r.huanxi.at;
			r.huanxi = null;
			const before = g.d6jueWanxiangling || 0;
			g.d6jueWanxiangling = Math.max(0, before - D6_HUANXI_COST);
			console.log(`[d6jue-map] 唤息已刷新地图(${how})，扣${D6_HUANXI_COST}，当前计算余额=${g.d6jueWanxiangling}`);
			d6AnalysisLog('map.huanxi_confirm', {
				cost: D6_HUANXI_COST,
				walletBefore: before,
				walletAfter: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
				how,
				elapsed,
			});
			return true;
		};

		// 唤息统一入口：点按钮，费用等地图刷新确认后再扣
		const clickHuanxi = (reason: string, time: number, mapSig: string): boolean => {
			const r = getRun();
			if (r.huanxi) {
				// 确认超时由 handleMapNodes 统一处理；确认期间不再点第二次，
				// 否则换图动画里重复点击会重复扣费。
				console.log('[d6jue-map] 上一次唤息还在确认中');
				return false;
			}
			if (time - (g.d6jueMapClickTime || 0) < 3000) {
				console.log('[d6jue-map] 唤息点击冷却中');
				return false;
			}
			thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
				[right, 1280, 720, 1125, 585, 1210, 645, 250],
			]));
			g.d6jueMapClickTime = time;
			const before = g.d6jueWanxiangling || 0;
			r.huanxi = {
				at: now(),
				beforeSig: mapSig,
				candidateSig: '',
				candidateAt: 0,
			};
			r.huanxiUsedSeq = getStepTracker().islandSeq;
			r.mapClickUnlockAt = 0;
			// 点唤息后约 200~350ms 弹出确认框：本轮直接短轮询确认，省掉回主循环等 func 2 的 ~0.7s。
			for (let confirmTry = 0; confirmTry < 4; confirmTry++) {
				thisScript.keepScreen();
				if (oper([OP.HUANXI_CONFIRM], '六道觉_唤息_确认')) break;
				if (confirmTry < 3) sleep(100);
			}
			console.log(`[d6jue-map] ${reason}，唤息-${D6_HUANXI_COST}（等待地图刷新确认，当前=${before}）`);
			d6AnalysisLog('map.huanxi', {
				reason,
				step: g.d6jueStepLeft || 0,
				walletBefore: before,
				walletAfter: before,
				cost: D6_HUANXI_COST,
				deducted: 0,
				pending: 1,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
			});
			if (before < D6_HUANXI_COST) {
				console.log(`[d6jue-map] OCR余额不足${D6_HUANXI_COST}，请检查最近一次OCR`);
			}
			return true;
		};

		const handleMapNodes = (doClick: boolean, initialHuanxiBright = false): boolean => {
			let time = now();
			let huanxiBright = initialHuanxiBright;
			const r = getRun();
			// 平时 700ms 轮询即可；唤息确认期间缩短到 250ms，让新行更早被看到。
			// 未变化帧会命中地图帧哈希缓存（约 1~2ms），不会每次都跑完整 NCC。
			const minPollGap = r.huanxi ? 250 : 700;
			if (time - (g.d6jueMapLogTime || 0) < minPollGap) return false;
			g.d6jueMapLogTime = time;
			// 唤息确认超时兜底：地图一直没刷新就不扣 300，避免卡住后续唤息。
			// 6s 覆盖换图动画；超时后候选签名一并清空，下一次唤息重新计时。
			if (r.huanxi && now() - r.huanxi.at > D6_HUANXI_TIMEOUT_MS) {
				const elapsed = now() - r.huanxi.at;
				r.huanxi = null;
				console.log('[d6jue-map] 唤息点击后地图未变化，不扣300');
				d6AnalysisLog('map.huanxi_unverified', {
					cost: D6_HUANXI_COST,
					reason: 'no_state_change',
					step: g.d6jueStepLeft || 0,
					elapsed,
				});
			}

			// 战后「获得奖励」/开局选完初始技能进图保护：淡入期先短等再首读，避开淡入帧 unknown。
			if (r.mapReadUnlockAt > 0) {
				const readRemain = r.mapReadUnlockAt - now();
				r.mapReadUnlockAt = 0;
				if (readRemain > 0 && readRemain <= D6_POST_REWARD_MAP_READ_MIN_MS) {
					sleep(readRemain);
					thisScript.keepScreen();
					const stillDarkPre = oper([OP.HUANXI_DARK], '六道觉_唤息_暗');
					const stillBrightPre = !stillDarkPre && oper([OP.HUANXI_BRIGHT], '六道觉_唤息_亮');
					if (!stillDarkPre && !stillBrightPre) {
						g.d6jueMapLogTime = 0;
						return false;
					}
					huanxiBright = stillBrightPre;
				}
			}

			// 最多在同轮内做 1 次“短等待 + 真实跨帧重读”复核：
			// 去掉旧的 1800ms 盲 TTL 缓存后，sleep(wait) 之后立刻 keepScreen() 重读小地图校验 rowKey，
			// 既真正防抖（过渡帧行号变化会重新计时），又省掉 return false 额外白等的 200ms loopDelay。
			let state: D6MapState | null = null;
			let huanxiSig = '';
			let rowKey = '';
			let retriedClick = false;
			for (let settleTry = 0; settleTry < 2; settleTry++) {
				time = now();
				state = readMapState();
				if (!state) {
					getStepTracker().observeMap({
						time,
						rowKey: '',
						valid: false,
						mapHash: r.lastMapHash,
					});
					syncStepState();
					return false;
				}
				// 游戏规则：孔雀国「绽放」只在第 5/10/15 关以单节点行出现，绝不会与其它节点同行。
				// 历史日志中多节点行的「绽放」（如 混沌/绽放）全部是把「宁息」误认所致，还会触发错误的 bloom_fix 步数跳变。
				if (state.reachable.length >= 2) {
					let remapped = false;
					for (let ri = 0; ri < state.reachable.length; ri++) {
						if (state.reachable[ri].type === '绽放') {
							state.reachable[ri].type = '宁息';
							remapped = true;
						}
					}
					if (remapped) {
						d6AnalysisLog('map.bloom_remap', {
							step: g.d6jueStepLeft || 0,
							nodes: state.reachable.map(n => n.type).join('/'),
						});
					}
				}
				// 唤息确认：新行签名要连续稳定才扣款。只看单帧变化会在换图动画的
				// 中间帧提前确认，导致一次唤息扣两次；具体判定放在 rowValid 计算之后。
				huanxiSig = huanxiSigOf(state);

				// unknown 说明岛屿图标没有匹配到任何模板：无法判断目标，本回合不点击主地图，
				// 记录一次节点信息后继续运行，等小地图刷新或人工处理。
				const afterRead = now();
				const unknownNodes = state.nodes.filter(n => n.type === 'unknown');
				const typeConflict = state.reachable.some(n => n.type === '神秘')
							&& state.reachable.some(n => n.type === '绽放');
				const rowValid = !typeConflict
							&& unknownNodes.length === 0
							&& state.reachable.length >= 1
							&& state.reachable.length <= 4;
				// 唤息确认：新行必须是有效行（无 unknown/冲突、1~4 个可达节点），
				// 且签名连续稳定 D6_HUANXI_CONFIRM_STABLE_MS 才扣款。
				// 过渡帧/识别不完整的帧不推进候选，避免换图动画中间帧被当成新行。
				if (r.huanxi) {
					if (huanxiSig === r.huanxi.beforeSig) {
						// 还是点击前那一行：中间帧回跳/点击未生效，候选作废
						r.huanxi.candidateSig = '';
						r.huanxi.candidateAt = 0;
					} else if (!rowValid) {
						r.huanxi.candidateSig = '';
						r.huanxi.candidateAt = 0;
					} else if (huanxiSig !== r.huanxi.candidateSig) {
						r.huanxi.candidateSig = huanxiSig;
						r.huanxi.candidateAt = now();
					} else if (now() - r.huanxi.candidateAt >= D6_HUANXI_CONFIRM_STABLE_MS) {
						confirmHuanxiDeduction(huanxiSig, 'stable');
					}
				}
				rowKey = d6StepRowKey(state);
				const bloom = state.reachable.length === 1 && state.reachable[0].type === '绽放';
				// boss 已把 left 置 0 后又出现完整地图：要么 boss 失败回到地图，要么新一局
				// 没有经过“开启”按钮。重新按未初始化状态接管，由计数器决定真实剩余步数。
				if (rowValid && getStepTracker().left <= 0 && getStepTracker().phase === 'map') {
					getStepTracker().reset(D6_TOTAL_STEPS, false, afterRead);
					syncStepState();
					d6AnalysisLog('step.init', { left: D6_TOTAL_STEPS, mode: 'map_after_zero' });
				}
				const mapUpdate = getStepTracker().observeMap({
					time: afterRead,
					rowKey: rowValid ? rowKey : '',
					valid: rowValid,
					mapHash: r.lastMapHash,
					bloom,
				});
				syncStepState();

				// weak_row 只是”画面行变了、没有岛屿证据”的兜底。先用计数器确认：
				// 计数器没下降说明这次点击没有消耗一步，必须回滚，按点击失败重试当前行。
				let weakReverted = false;
				if (mapUpdate.confirmed && mapUpdate.reason === 'weak_row') {
					// weak 行已经稳定，强制做一次新的计数器读取，不能沿用 pending 期间耗尽的缓存。
					r.stepCounterRead = null;
					const weakRead = readStepCounter(rowKey, false);
					if (weakRead.result && weakRead.result.confidence >= 0.8) {
						const weakCounterLeft = weakRead.result.value + 1;
						if (weakCounterLeft >= mapUpdate.leftBefore && getStepTracker().revertLastWeakStep()) {
							weakReverted = true;
							syncStepState();
							d6AnalysisLog('step.revert_weak', {
								leftBefore: mapUpdate.leftBefore,
								left: getStepTracker().left,
								step: getStepTracker().stepNo,
								seq: getStepTracker().islandSeq,
								counter: weakRead.result.value,
								digits: weakRead.result.digits,
								conf: Number(weakRead.result.confidence.toFixed(2)),
								elapsed: mapUpdate.elapsed,
								nodes: state.reachable.map(n => n.type).join('/'),
							});
							d6AnalysisLog('map.step_retry', {
								left: getStepTracker().left,
								step: getStepTracker().stepNo,
								seq: getStepTracker().islandSeq,
								nodes: state.reachable.map(n => n.type).join('/'),
								gap: mapUpdate.elapsed,
								reason: 'weak_counter_unchanged',
							});
						}
					} else {
						d6AnalysisLog('step.alert', {
							kind: 'weak_row_unverified',
							step: mapUpdate.stepNo,
							left: mapUpdate.left,
							elapsed: mapUpdate.elapsed,
						});
					}
				}

				if (mapUpdate.alerts.length > 0 && !weakReverted) {
					d6AnalysisLog('step.alert', {
						kind: mapUpdate.alerts.join(','),
						step: mapUpdate.stepNo,
						left: mapUpdate.left,
						nodes: state.reachable.map(n => n.type).join('/'),
					});
				}
				if (mapUpdate.confirmed && !weakReverted) {
					// 新行确认后强制重新读一次计数器，避免把 pending 期间读到的旧值缓存到新行。
					r.stepCounterRead = null;
					d6AnalysisLog('map.step_confirm', {
						left: mapUpdate.left,
						leftBefore: mapUpdate.leftBefore,
						step: mapUpdate.stepNo,
						seq: mapUpdate.islandSeq,
						reason: mapUpdate.reason,
						evidence: mapUpdate.evidence || mapUpdate.reason,
						elapsed: mapUpdate.elapsed,
						nodes: state.reachable.map(n => n.type).join('/'),
					});
					console.log(`[d6jue-map] 步数确认 +1（${mapUpdate.reason}），剩余${mapUpdate.left}步`);
				}
				retriedClick = mapUpdate.retry || weakReverted;
				if (mapUpdate.retry) {
					d6AnalysisLog('map.step_retry', {
						left: mapUpdate.left,
						step: mapUpdate.stepNo,
						seq: mapUpdate.islandSeq,
						nodes: state.reachable.map(n => n.type).join('/'),
						gap: mapUpdate.elapsed,
					});
					console.log('[d6jue-map] 点击未确认推进，重试同一行');
					r.stepCounterRead = null;
				}

				if (unknownNodes.length > 0) {
					// 主动唤息换图动画过渡帧常出现短暂 unknown，期间静默跳过等待下一帧，不弹 toast/写告警。
					if (r.huanxi) {
						r.unknownFirstAt = 0;
						r.unknownLastAt = 0;
						return false;
					}
					const unknownNow = now();
					if (r.unknownFirstAt === 0 || unknownNow - r.unknownLastAt > D6_UNKNOWN_CONT_GAP_MS) {
						r.unknownFirstAt = unknownNow;
						r.unknownNotified = false;
					}
					r.unknownLastAt = unknownNow;
					const unknownDuration = unknownNow - r.unknownFirstAt;
					if (!r.unknownNotified && unknownDuration >= D6_UNKNOWN_NOTIFY_MS) {
						const nodeText = state.nodes.map(n => `${d6MapColName(n.col)}${n.type}(ncc${n.score.toFixed(2)}${n.shapeScore ? `/形${n.shapeScore.toFixed(2)}` : ''},亮${n.meanLum.toFixed(0)},金${n.gold})`).join(' | ');
						const pinText = state.pin ? `${state.pin.x},${state.pin.y}` : '未识别';
						const detail = `持续${unknownDuration}ms 定位针=${pinText} 节点: ${nodeText}`;
						console.log(`[d6jue-map] 出现未知岛屿，暂停点击主地图；${detail}`);
						d6jueUnknownLog(`unknown-skip ${detail}`);
						d6AnalysisLog('map.unknown', {
							step: g.d6jueStepLeft || 0,
							duration: unknownDuration,
							nodes: state.nodes.map(n => `${d6MapColName(n.col)}${n.type}:${n.score.toFixed(2)}:${n.meanLum.toFixed(0)}:${n.gold}`).join('|'),
							pin: pinText,
							lei: g.d6jueLeiLevel || 0,
							power: g.d6juePowerLevel || 0,
						});
						thisScript.myToast(debugMode ? '六道觉：小地图出现未知岛屿，暂不点击主地图（记录见 d6jue_unknown.log）' : '六道觉：小地图出现未知岛屿，暂不点击主地图', 3000);
						r.unknownNotified = true;
					}
					return false;
				}
				if (typeConflict) {
					return false;
				}
				r.unknownNotified = false;
				r.unknownFirstAt = 0;
				r.unknownLastAt = 0;

				// 待确认期间：稳定地图上重读计数器，读数下降即可确认推进。
				if (getStepTracker().pending && rowValid && mapUpdate.settled) {
					const pendingRead = readStepCounter(rowKey, true);
					if (pendingRead.result) {
						const counterUpdate = getStepTracker().noteCounter(
							now(),
							pendingRead.result.value + 1,
							pendingRead.result.confidence,
							true,
							rowKey,
						);
						syncStepState();
						logStepCounterRead(counterUpdate, pendingRead.result);
					}
				}
				const needReturnSettle = getStepTracker().pending && mapUpdate.committed && rowValid && mapUpdate.waitMs > 0;
				const needRowSettle = !getStepTracker().pending && !mapUpdate.settled && rowValid && mapUpdate.waitMs > 0;
				if (needReturnSettle || needRowSettle) {
					let wait = Math.min(mapUpdate.waitMs, mapSettleMs);
					if (r.mapClickUnlockAt > 0) {
						const clickRemain = r.mapClickUnlockAt - now();
						if (clickRemain > 150 && clickRemain <= D6_SHOP_EXIT_FOUR4_CLICK_MIN_MS) {
							// 预留约 150ms 给随后的跨帧 map.read，使最终点击落在退场/回正保护之后。
							const needUnlockWait = clickRemain - 150;
							if (needUnlockWait > wait) {
								wait = Math.min(800, needUnlockWait);
							}
						}
					}
					sleep(wait);
					if (settleTry === 0) {
						thisScript.keepScreen();
						const stillDark = oper([OP.HUANXI_DARK], '六道觉_唤息_暗');
						const stillBright = !stillDark && oper([OP.HUANXI_BRIGHT], '六道觉_唤息_亮');
						if (stillDark || stillBright) {
							huanxiBright = stillBright;
							continue;
						}
					}
					g.d6jueMapLogTime = 0;
					return false;
				}
				if (getStepTracker().pending) return false;
				if (!mapUpdate.settled) return false;
				break;
			}
			if (!state) return false;

			// 正常地图行：读计数器做校验/中途接手初始化；不阻塞步数推进。
			{
				const counterRead = readStepCounter(rowKey, false);
				if (counterRead.result) {
					const counterUpdate = getStepTracker().noteCounter(
						now(),
						counterRead.result.value + 1,
						counterRead.result.confidence,
						true,
						rowKey,
					);
					syncStepState();
					logStepCounterRead(counterUpdate, counterRead.result);
				}
				if (getStepTracker().counterPending) {
					if (!counterRead.result && counterRead.exhausted) {
						// 重读预算用完仍没有第二个一致读数：放弃校准，回到地图推进为准。
						getStepTracker().cancelCounterCandidate();
						d6AnalysisLog('step.alert', {
							kind: 'counter_wait_exhausted',
							step: getStepTracker().stepNo,
							left: getStepTracker().left,
						});
					} else {
						// 偏低读数需要第二次确认；先不点击，避免用旧 stepLeft 给下一座岛分配 key。
						return false;
					}
				}
				if (!counterRead.result && !getStepTracker().initialized && !counterRead.exhausted) {
					// 中途接手：还不知道真实剩余步数，等计数器连续两次一致再点。
					return false;
				}
			}

			const powerLevel = g.d6juePowerLevel || 0;
			const leiLevel = g.d6jueLeiLevel || 0;
			// 万相铃按每岛固定收益计算，商店/选buff 的 OCR 在检查点校验并校准。
			// 这里的 wallet 用于实时唤息/找商店判断；同一座岛的重复命中不会重复加。
			const wallet = g.d6jueWanxiangling || 0;
			const powerReady = powerLevel > 2;
			const needLei = leiLevel === 0;
			const clearMet = powerReady && leiLevel > 0;
			// 只剩轰雷时，计算余额 >=300（买 200 + 至少刷 1 次 100）就把宁息提到最高，
			// 避免同行神秘把商店抢走；到店后按 OCR 精确值决定是否继续刷新/购买。
			const priority = needLei && powerReady && wallet >= D6_SHOP_LEI_PRICE + D6_SHOP_REFRESH_COST
				? MAP_PRIORITY_SHOP_HUNT
				: (clearMet ? MAP_PRIORITY_CLEARED : MAP_PRIORITY);
			const choice = pickD6MapChoice(state, priority);

			if (state.nodes.length === 0) {
				return false;
			}

			// 唤息规则：
			// 1. 通关条件已满足（力量>=3 且 轰雷>=1）时，当前行全是战斗节点（鏖战/混沌）且节点数<4：
			//    用富余万相铃主动唤息追加宁息商店秒退（唤息+宁息秒退 ~6.5s，显著快于打鏖战 ~11s / 混沌精英 ~12~23s）；
			//    同一岛屿序号最多唤息一次，防止异常重复唤息。
			// 2. 尚未凑齐力量但轰雷已满足时，单节点混沌依然唤息避开高风险精英；
			// 3. 只剩轰雷且临近迎战、当前行没有宁息：主动唤息找宁息商店（每局最多 1 次）。
			const currentSeq = getStepTracker().islandSeq;
			const canHuanxiThisRow = huanxiBright
				&& state.reachable.length >= 1
				&& state.reachable.length < 4
				&& wallet >= D6_HUANXI_COST
				&& r.huanxiUsedSeq !== currentSeq;
			const allCombatRow = state.reachable.every(n => n.type === '鏖战' || n.type === '混沌');
			const singleChaos = state.reachable.length === 1 && state.reachable[0].type === '混沌';
			if (canHuanxiThisRow && clearMet && allCombatRow) {
				return clickHuanxi('通关已满足，全战斗行唤息换宁息', time, huanxiSig);
			}
			if (canHuanxiThisRow && !clearMet && singleChaos && leiLevel > 0) {
				return clickHuanxi('轰雷已满足，下一层仅混沌单节点', time, huanxiSig);
			}

			const stepLeft = g.d6jueStepLeft || 0;
			const hasNingxi = state.reachable.some(n => n.type === '宁息');
			// 剩余 <=3 步时只求买到（W>=500）；4~5 步时要求唤息后还能三刷（300+200+100×3=800）
			const huanxiShopWallet = stepLeft <= 3 ? 500 : 800;
			if (
				needLei && powerReady && !g.d6jueCantClear && huanxiBright && !hasNingxi
				&& state.reachable.length < 4
				&& stepLeft > 0 && stepLeft <= 5
				&& (g.d6jueWanxiangling || 0) >= D6_HUANXI_COST
				&& wallet >= huanxiShopWallet
				&& (g.d6jueHuanxiShop || 0) < 1
			) {
				if (clickHuanxi(`仅剩轰雷且无宁息(剩余${stepLeft}步)，主动唤息找商店`, time, huanxiSig)) {
					g.d6jueHuanxiShop = (g.d6jueHuanxiShop || 0) + 1;
					return true;
				}
				return false;
			}

			if (!choice) {
				return false;
			}

			// 唤息还没生效时不要点旧行：否则会白白消耗一步，新行随后才刷出来。
			if (doClick && r.huanxi) {
				if (huanxiSig === r.huanxi.beforeSig) {
					return false;
				}
				// 即将点击新行，离开地图前完成扣款（稳定性检查可能赶不上这次点击）
				confirmHuanxiDeduction(huanxiSig, 'before_click');
			}

			if (doClick && getStepTracker().phase === 'map' && now() - (g.d6jueLastMapSigTime || 0) >= mapRetryMs) {
				const slotIndex = d6MapSlotIndex(choice.slot);
				const slotOper = slotIndex >= 0 && thisOperator[OP.MAP_SLOTS] && thisOperator[OP.MAP_SLOTS].oper
					? thisOperator[OP.MAP_SLOTS].oper[slotIndex]
					: null;
				if (!slotOper) {
					console.log(`[d6jue-map] 未找到主地图选择位: ${choice.slot}`);
					return false;
				}

				// 主场景横幅锚点：小地图只负责类型/顺序。
				// 首点直接使用固定选择位——实测固定位首点成功率 97.4%，
				// 而横幅锚点只有 81.8%，且每次检测要 3s+；只在固定位点击
				// 未生效后的重试里才做横幅定位（找不到仍回退固定位）。
				// 绽放固定位首点成功率 100%，不参与横幅重试。
				let anchor: D6BannerAnchor | null = null;
				let anchorMs = 0;
				let anchorScale = 1;
				if (retriedClick && choice.target.type !== '绽放') {
					const devRect = D6_MAP_SLOT_DEV_RECTS[slotIndex];
					if (devRect) {
						const anchorStart = now();
						try {
							// slotOper 已经过 helperBridge.regionClickTrans，是屏幕坐标；
							// 用它的宽度 / 开发坐标宽度得到屏幕缩放比例。
							const scale = (slotOper[2] - slotOper[0]) / (devRect[2] - devRect[0]);
							if (scale > 0.5 && scale < 4) {
								anchorScale = scale;
								const padLeft = 70;
								const padTop = 95;
								const padRight = 70;
								const padBottom = 45;
								const dx0 = Math.max(0, devRect[0] - padLeft);
								const dy0 = Math.max(0, devRect[1] - padTop);
								const dx1 = Math.min(1279, devRect[2] + padRight);
								const dy1 = Math.min(719, devRect[3] + padBottom);
								const helper = thisScript.helperBridge.helper;
								const bannerSr = helper.GetPoint(dx0, dy0, center);
								const bannerEr = helper.GetPoint(dx1, dy1, center);
								if (bannerSr.x < bannerEr.x && bannerSr.y < bannerEr.y) {
									const bitmap = helper.GetBitmap(bannerSr.x, bannerSr.y, bannerEr.x, bannerEr.y);
									if (bitmap) {
										try {
											let image = bitmapToImageData(bitmap);
											if (anchorScale > 1.08) {
												image = downsampleD6BannerImage(image, anchorScale);
											}
											const localCx = (slotOper[0] + slotOper[2]) / 2 - bannerSr.x;
											const localCy = (slotOper[1] + slotOper[3]) / 2 - bannerSr.y;
											const det = detectD6BannerAnchor(image, [
												localCx / anchorScale,
												localCy / anchorScale,
											]);
											if (det) {
												anchor = {
													...det,
													x: bannerSr.x + det.x * anchorScale,
													y: bannerSr.y + det.y * anchorScale,
												};
											}
										} finally {
											try {
												bitmap.recycle();
											} catch (e) {
												// 忽略回收异常
											}
										}
									}
								}
							}
						} catch (e) {
							console.log(`[d6jue-map] 横幅锚点识别异常: ${e}`);
						}
						anchorMs = now() - anchorStart;
					}
				}

				// 点击策略：
				// - 首点/无锚点重试：从标定的截断正态分布随机取一个点；
				// - 横幅锚点命中：点文字附近的小块（仍由 regionClick 加随机抖动）；
				// - 没有标定分布的 slot：保留原固定窄条。
				// 每次只点一个点，不做固定连击；重试次数由步数状态机的时间门控决定。
				let clickOper: number[][];
				let clickSource = 'fixed';
				let clickDevPoint: { x: number; y: number; cx: number; cy: number } | null = null;
				let anchorDevX = 0;
				let anchorDevY = 0;
				if (anchor) {
					const halfW = Math.max(D6_MAP_CLICK_HALF_W, Math.round(6 * anchorScale));
					const halfH = Math.max(8, Math.round(8 * anchorScale));
					clickOper = [[
						Math.round(anchor.x) - halfW,
						Math.round(anchor.y) - halfH,
						Math.round(anchor.x) + halfW,
						Math.round(anchor.y) + halfH,
						slotOper[4] || 500,
					]];
					clickSource = 'anchor';
					// 把真实横幅 x 缓存为后续随机分布的中心；只缓存 x，y 仍靠分布覆盖。
					const cacheRect = D6_MAP_SLOT_DEV_RECTS[slotIndex];
					const dist = D6_MAP_CLICK_DIST[slotIndex];
					if (cacheRect && dist && anchorScale > 0) {
						const devCx = (cacheRect[0] + cacheRect[2]) / 2;
						const devCy = (cacheRect[1] + cacheRect[3]) / 2;
						const screenCx = (slotOper[0] + slotOper[2]) / 2;
						const screenCy = (slotOper[1] + slotOper[3]) / 2;
						anchorDevX = devCx + (anchor.x - screenCx) / anchorScale;
						anchorDevY = devCy + (anchor.y - screenCy) / anchorScale;
						// 只接受离标定中心不超过 35px 的锚点，避免把远处的 UI 文字当成横幅缓存进来。
						if (isFinite(anchorDevX) && Math.abs(anchorDevX - dist.cx) <= 35) {
							const prev = r.anchorXCache[slotIndex];
							r.anchorXCache[slotIndex] = prev === undefined
								? anchorDevX
								: prev * 0.5 + anchorDevX * 0.5;
						}
					}
				} else {
					clickDevPoint = pickD6MapClickPoint(slotIndex, r.anchorXCache);
					if (clickDevPoint) {
						const screenPoint = thisScript.helperBridge.helper.GetPoint(clickDevPoint.x, clickDevPoint.y, center);
						clickOper = [[
							screenPoint.x - 1,
							screenPoint.y - 1,
							screenPoint.x + 1,
							screenPoint.y + 1,
							slotOper[4] || 500,
						]];
						clickSource = 'random';
					} else {
						// 没有标定分布的 slot（four-1/3/4）保留原固定窄条
						const clickCx = Math.round((slotOper[0] + slotOper[2]) / 2);
						clickOper = [[
							clickCx - D6_MAP_CLICK_HALF_W,
							slotOper[1],
							clickCx + D6_MAP_CLICK_HALF_W,
							slotOper[3],
							slotOper[4] || 500,
						]];
					}
				}
				const stepLeftBefore = g.d6jueStepLeft || 0;
				const stepNo = getStepTracker().stepNo;
				const islandSeq = getStepTracker().nextIslandSeq;
				// 岛屿 key 用独立自增序号：即使 stepLeft 短暂滞后/校正，同一座岛也不会复用旧 key。
				// 点击失败重试时 islandSeq 不变，本岛 +50 仍然只记一次。
				beginIsland(`step:${islandSeq}`);
				if (r.mapClickUnlockAt > 0) {
					const clickRemain = r.mapClickUnlockAt - now();
					r.mapClickUnlockAt = 0;
					if (clickRemain > 0 && clickRemain <= D6_SHOP_EXIT_FOUR4_CLICK_MIN_MS) {
						sleep(clickRemain);
						perfLog('map.click_settle', clickRemain, `prev=${r.lastSlot || '-'} cur=${choice.slot}`, true);
					}
				}
				thisScript.regionClick(clickOper);
				r.lastSlot = choice.slot;
				getStepTracker().noteClick(now(), rowKey, r.lastMapHash);
				syncStepState();
				g.d6jueLastMapSigTime = now();
				// 新点击开始一轮 pending 重读预算
				r.stepCounterRead = null;
				d6AnalysisLog('map.step', {
					step: stepNo,
					left: stepLeftBefore,
					seq: islandSeq,
					nodes: state.reachable.map(n => n.type).join('/'),
					target: choice.target.type,
					slot: choice.slot,
					clickSource,
					clickRetry: retriedClick ? 1 : 0,
					clickPx: Math.round((clickOper[0][0] + clickOper[0][2]) / 2),
					clickPy: Math.round((clickOper[0][1] + clickOper[0][3]) / 2),
					clickDevX: clickDevPoint ? clickDevPoint.x : Math.round(anchorDevX),
					clickDevY: clickDevPoint ? clickDevPoint.y : Math.round(anchorDevY),
					clickDistCx: clickDevPoint ? clickDevPoint.cx : 0,
					clickDistCy: clickDevPoint ? clickDevPoint.cy : 0,
					clickX1: clickOper[0][0],
					clickY1: clickOper[0][1],
					clickX2: clickOper[0][2],
					clickY2: clickOper[0][3],
					anchor: anchor ? 'banner' : 'fixed',
					anchorMs,
					anchorX: anchor ? Math.round(anchor.x) : 0,
					anchorY: anchor ? Math.round(anchor.y) : 0,
					anchorW: anchor ? Math.round(anchor.w) : 0,
					anchorH: anchor ? Math.round(anchor.h) : 0,
					anchorScore: anchor ? Number(anchor.score.toFixed(3)) : 0,
					mode: priority === MAP_PRIORITY_SHOP_HUNT ? 'hunt' : (clearMet ? 'cleared' : 'normal'),
					wallet: g.d6jueWanxiangling || 0,
					lei: leiLevel,
					power: powerLevel,
				});
				if (choice.target.type === '绽放' && stepLeftBefore > 0 && [5, 10, 15, 20].indexOf(stepNo) === -1) {
					console.log(`[d6jue-map] 绽放出现在第${stepNo}步（预期5/10/15/20），请检查步数记录`);
				}
				const clickText = clickSource === 'random' && clickDevPoint
					? `随机分布点=${clickDevPoint.x},${clickDevPoint.y}(中心${clickDevPoint.cx},${clickDevPoint.cy})`
					: (anchor
						? `横幅锚点=${Math.round(anchor.x)},${Math.round(anchor.y)}(${anchor.w}x${anchor.h},score=${anchor.score.toFixed(2)},${anchorMs}ms)`
						: `固定选择位(${anchorMs}ms)`);
				console.log(`[d6jue-map] 点击 ${choice.target.type}@${d6MapColName(choice.target.col)}，主地图选择位=${choice.slot}(${choice.index + 1}/${choice.count})，方式=${clickSource}${retriedClick ? '(重试)' : ''}，${clickText}，实际点=${Math.round((clickOper[0][0] + clickOper[0][2]) / 2)},${Math.round((clickOper[0][1] + clickOper[0][3]) / 2)}，剩余${stepLeftBefore}步（待确认）`);
				return true;
			}
			console.log('[d6jue-map] 点击冷却中');
			return false;
		};

		// 唤息确认期间优先处理确认弹窗与地图轮询：跳过前面的界面识别链，少绕 0.3~0.7s，
		// 让新行更早被看到、扣款确认更早完成。正常地图流程不受影响。
		if (g.d6jueRun && g.d6jueRun.huanxi) {
			if (oper([OP.HUANXI_CONFIRM], '六道觉_唤息_确认')) return true;
			const pendingDark = oper([OP.HUANXI_DARK], '六道觉_唤息_暗');
			const pendingBright = !pendingDark && oper([OP.HUANXI_BRIGHT], '六道觉_唤息_亮');
			if (pendingDark || pendingBright) {
				return handleMapNodes(true, pendingBright);
			}
		}

		// 重置本局统计与状态
		const startRun = () => {
			// 从点「开启」到本局出现第一个步数进展之间，都属于同一次开局：
			// 过渡帧/点击重试再次命中「开启」时只点击、不重复统计。
			// run.end 会把 d6jueStarted 置 false；已有进展时也允许重置，
			// 兼容漏掉结算后直接重新开局的场景。
			const prev = g.d6jueRun;
			if (g.d6jueStarted && !d6RunHasProgress(prev ? prev.stepTracker : null)) {
				const rCur = getRun();
				if (!rCur.startRepeatIgnored) {
					rCur.startRepeatIgnored = true;
					d6AnalysisLog('start.repeat_ignore', {
						times: g.d6jueTimes || 0,
						step: g.d6jueStepLeft || 0,
					});
				}
				return;
			}
			const nextRun = createRun(
				prev ? prev.mapSwitchLogged : false,
				prev ? prev.buffPatternWarned : false,
			);
			const tracker = new D6StepTracker({ totalSteps: D6_TOTAL_STEPS });
			tracker.reset(D6_TOTAL_STEPS, true, now());
			nextRun.stepTracker = tracker;
			g.d6jueRun = nextRun;
			g.d6jueStarted = true;
			g.d6jueLeiLevel = 0;
			g.d6juePowerLevel = 0;
			g.d6jueCantClear = false;
			g.d6jueShopRefresh = 0;
			g.d6jueWanxiangling = 0;
			g.d6jueStepLeft = D6_TOTAL_STEPS;
			g.d6jueHuanxiShop = 0;
			g.d6jueLastMapSigTime = 0;
			g.d6jueStepPending = false;
			syncStepState();
			g.d6jueCurrentBegin = now();
			g.d6jueBossStartTime = 0;
			if (!g.d6jueBegin) {
				g.d6jueBegin = now();
			}
			g.d6jueTimes = (g.d6jueTimes || 0) + 1;
			d6PruneArtifacts();
			d6AnalysisSetRun(now(), D6_LOGIC_VERSION);
			d6AnalysisLog('step.init', { left: D6_TOTAL_STEPS, mode: 'run_reset' });
			d6AnalysisLog('run.start', {
				ver: D6_LOGIC_VERSION,
				times: g.d6jueTimes || 0,
				step: g.d6jueStepLeft || 0,
				wallet: 0,
				lei: 0,
				power: 0,
			});
			if (debugMode) console.log(`[d6jue-analysis] 记录文件: ${d6AnalysisPath()}`);
		};

		// ---- 开局流程：确认-选择试炼式神 / 开启-上阵式神（放在开启前，避免同时命中时重复计数）----
		// 弹窗滑入动画期按钮提前变亮（实测 +2.27s 抢点易被吞、+2.48s 稳定生效），加 300ms retest 一次命中。
		if (oper([OP.CONFIRM_SHIKIGAMI], '六道觉_确认-选择试炼式神', 300)) return true;
		if (oper([OP.START_DEPLOY], '六道觉_开启-上阵式神')) return true;

		// ---- 开启-六道觉：重置本局统计 ----
		// 是否重置由 startRun 判断：开局后到第一个步数进展之间重复命中只算一次。
		if (oper([OP.START], '六道觉_开启-六道觉')) {
			startRun();
			return true;
		}

		// ---- 选择舞技 ----
		if (oper([OP.SELECT_DANCE], '六道觉_选择舞技')) return true;

		const armPostRewardProtect = () => {
			const t = now();
			const r = getRun();
			r.mapReadUnlockAt = t + D6_POST_REWARD_MAP_READ_MIN_MS;
			r.mapClickUnlockAt = t + D6_POST_REWARD_MAP_CLICK_MIN_MS;
		};
		// ---- 初始技能（开局 buff）：固定选最右侧 ----
		if (oper([OP.INIT_SKILL], '六道觉_初始技能界面')) {
			armPostRewardProtect();
			return true;
		}

		// ---- 获得奖励界面：优先点掉，避免奖励弹窗遮挡后续判定 ----
		if (oper([OP.REWARD], '六道觉_获得奖励界面')) {
			armPostRewardProtect();
			return true;
		}

		// 右下角「离开」（绽放 / 混沌秘宝）与主地图「唤息」位置重合：
		// 点击离开后同步轮询等待当前离开按钮和混沌标题退场结束，避免退场淡出帧误触发二次点击/精英或唤息。
		const waitRightLeaveGone = (desc: any, similar: number, extraMaxMs = 1000) => {
			const t0 = now();
			while (now() - t0 < extraMaxMs) {
				thisScript.keepScreen();
				const leaveVisible = thisScript.helperBridge.helper.CompareColorEx(desc, similar, false);
				const eliteVisible = thisScript.desc({
					id: 323,
					name: '六道觉_离场防重检测',
					operator: [thisOperator[OP.CHAOS_ELITE]],
				}, thisScript.scheme.commonConfig);
				if (!leaveVisible && !eliteVisible) break;
				sleep(120);
			}
		};

		// ---- 绽放之屿：右下角直接离开，不进入战斗 ----
		// 固定用 D6_BLOOM_SIMILAR（88）且去掉旧 retest=500：实机绽放点 (1073,693) 漂移 8~15，
		// 过去受高 colorSimilar 影响漏判并落入秘宝误抢；放宽到 88 后在秘宝图 diff=53 仍不误伤秘宝。
		const bloomOp = thisOperator[OP.BLOOM_LEAVE];
		if (bloomOp && bloomOp.desc && bloomOp.oper) {
			const bloomStart = now();
			const bloomMatched = thisScript.helperBridge.helper.CompareColorEx(
				bloomOp.desc,
				D6_BLOOM_SIMILAR,
				false,
			);
			if (bloomMatched) {
				noteStepIsland('六道觉_绽放_离开');
				thisScript.regionClick(bloomOp.oper);
				waitRightLeaveGone(bloomOp.desc, D6_BLOOM_SIMILAR);
				perfLog('oper 六道觉_绽放_离开', now() - bloomStart, `matched=true retest=0 similar=${D6_BLOOM_SIMILAR}`);
				console.log('[d6jue] 绽放离开按钮命中');
				addIslandGainOnce('绽放岛');
				return true;
			}
		}

		// ---- 神秘之屿：退出后 +50 ----
		if (oper([OP.MYSTERY_CONVERT], '六道觉_神秘_转换')) {
			addIslandGainOnce('神秘岛');
			return true;
		}
		if (oper([OP.MYSTERY_FORGE], '六道觉_神秘_仿造')) {
			addIslandGainOnce('神秘岛');
			return true;
		}

		// ---- 万象赐福使用 ----
		if (oper([OP.BLESSING_USE], '六道觉_万象赐福使用')) return true;

		// ---- 混沌之屿-幸运秘宝：优先于精英判定 ----
		// 秘宝专属点是离开按钮的渐变色，不是纯色；运行时全局 colorSimilar 可能设得很高（例如 100），
		// 用 thisScript.oper 会把 2~4 的通道差也判失败，导致秘宝漏判、精英按标题命中后反复点宝匣。
		// 这里固定用 88（与事件用例一致）直接比较，命中后点「离开」。
		const chestOp = thisOperator[OP.CHAOS_CHEST];
		if (chestOp && chestOp.desc && chestOp.oper) {
			const chestStart = now();
			const chestMatched = thisScript.helperBridge.helper.CompareColorEx(
				chestOp.desc,
				D6_CHEST_SIMILAR,
				false,
			);
			perfLog('oper 六道觉_混沌_幸运秘宝', now() - chestStart, `matched=${chestMatched} similar=${D6_CHEST_SIMILAR}`);
			if (chestMatched) {
				noteStepIsland('chest');
				thisScript.regionClick(chestOp.oper);
				waitRightLeaveGone(chestOp.desc, D6_CHEST_SIMILAR);
				addIslandGainOnce('混沌岛');
				d6AnalysisLog('map.chest_exit', {
					step: D6_TOTAL_STEPS - (g.d6jueStepLeft || 0) + 1,
					wallet: g.d6jueWanxiangling || 0,
					lei: g.d6jueLeiLevel || 0,
					power: g.d6juePowerLevel || 0,
				});
				console.log('[d6jue] 混沌秘宝命中，点击离开');
				return true;
			}
		}

		// ---- 通用挑战按钮：必须放在混沌精英之前 ----
		// 混沌精英选中后左上角「混沌之屿」标题仍然匹配 OP.CHAOS_ELITE；如果先走精英，
		// 会反复点精英，永远点不到右下角「挑战」。
		// 最后 1~2 步留给下面的首领专用 OP.BOSS_CHALLENGE/条件检查，避免绕过通关条件。
		if ((g.d6jueStepLeft || 0) > 2 && oper([OP.BATTLE_CHALLENGE], '六道觉_挑战')) {
			d6AnalysisLog('map.challenge_early', {
				step: D6_TOTAL_STEPS - (g.d6jueStepLeft || 0) + 1,
				left: g.d6jueStepLeft || 0,
				wallet: g.d6jueWanxiangling || 0,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
			});
			console.log('[d6jue] 通用挑战按钮命中，点击挑战');
			addIslandGainOnce('鏖战岛');
			return true;
		}

		// ---- 混沌之屿-精英：优先点击 ----
		if (oper([OP.CHAOS_ELITE], '六道觉_混沌_精英')) {
			// 精英选择后还会经过通用挑战按钮，每岛 +50 只记一次
			addIslandGainOnce('混沌精英岛');
			return true;
		}

		// ---- 商店购买确认：点击购买后必须确认成功，不能提前标记轰雷已获得 ----
		const exitShop = () => {
			const r = getRun();
			r.mapClickUnlockAt = now() + (r.lastSlot === 'four-4' ? D6_SHOP_EXIT_FOUR4_CLICK_MIN_MS : D6_SHOP_EXIT_CLICK_MIN_MS);
			thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
				[right, 1280, 720, 1200, 610, 1245, 660, 500],
			]));
			addIslandGainOnce('宁息岛');
			g.d6jueShopRefresh = 0;
			r.shopBuy = null;
			r.shopGridMissLogged = false;
			r.shopEnterTime = 0;
		};
		const completeShopBuy = (how: string) => {
			g.d6jueLeiLevel = 1;
			g.d6jueWanxiangling = Math.max(0, (g.d6jueWanxiangling || 0) - D6_SHOP_LEI_PRICE);
			getRun().shopBuy = null;
			console.log(`[d6jue-shop] 购买轰雷成功(${how})，当前计算余额=${g.d6jueWanxiangling}（等下一次OCR校验）`);
			d6AnalysisLog('shop.buy_success', {
				how,
				stock: (g.d6jueShopRefresh || 0) + 1,
				wallet: g.d6jueWanxiangling || 0,
				cost: D6_SHOP_LEI_PRICE,
				step: g.d6jueStepLeft || 0,
				lei: 1,
				power: g.d6juePowerLevel || 0,
			});
		};
		const failShopBuy = (reason: string) => {
			console.log(`[d6jue-shop] 购买轰雷失败(${reason})，退出商店且不标记轰雷`);
			d6AnalysisLog('shop.buy_failed', {
				reason,
				stock: (g.d6jueShopRefresh || 0) + 1,
				wallet: g.d6jueWanxiangling || 0,
				step: g.d6jueStepLeft || 0,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
			});
			exitShop();
		};
		const activeShopBuy = g.d6jueRun && g.d6jueRun.shopBuy;
		if (activeShopBuy) {
			const stage = activeShopBuy.stage || 1;
			const elapsed = now() - (activeShopBuy.at || 0);
			if (stage === 1) {
				if (elapsed >= 500) {
					const confirmDetected = thisScript.desc({
						id: 323,
						name: '六道觉_商店确认购买检测',
						operator: [thisOperator[OP.SHOP_CONFIRM_BUY]],
					}, thisScript.scheme.commonConfig);
					if (confirmDetected && thisOperator[OP.SHOP_CONFIRM_BUY] && thisOperator[OP.SHOP_CONFIRM_BUY].oper) {
						thisScript.regionClick(thisOperator[OP.SHOP_CONFIRM_BUY].oper);
						activeShopBuy.stage = 2;
						activeShopBuy.at = now();
						console.log('[d6jue-shop] 已点击确认购买，等待校验');
						return true;
					}
					// 没有确认弹窗的自动购买：图标消失视为成功
					if (!thisScript.findMultiColor('六道觉_商店_轰雷')) {
						completeShopBuy('auto');
						return true;
					}
					// 首点可能被开店过渡吞掉：1.5s 后仍未出确认框且轰雷图标还在，补点一次购买，避免直接超时弃买。
					if (elapsed >= 1500 && !activeShopBuy.retried && activeShopBuy.lastOper) {
						activeShopBuy.retried = true;
						thisScript.regionClick(activeShopBuy.lastOper);
						activeShopBuy.at = now();
						console.log('[d6jue-shop] 未见购买确认弹窗且轰雷仍在，补点一次购买');
						d6AnalysisLog('shop.buy_retry', {
							stock: (g.d6jueShopRefresh || 0) + 1,
							wallet: g.d6jueWanxiangling || 0,
							step: g.d6jueStepLeft || 0,
							lei: g.d6jueLeiLevel || 0,
						});
						return true;
					}
				}
				if (elapsed > 4000) {
					failShopBuy('confirm_timeout');
					return true;
				}
				return false;
			}
			// stage 2：已点确认，图标消失/商店关闭才判定成功
			if (elapsed >= 800) {
				if (!thisScript.findMultiColor('六道觉_商店_轰雷')) {
					completeShopBuy('confirm');
					return true;
				}
				if (elapsed > 3000) {
					failShopBuy('confirm_unverified');
					return true;
				}
			}
			return false;
		}

		// ---- 商店：找轰雷；找不到按万相铃/刷新次数刷新，否则退出 ----
		const shopDetected = thisScript.desc({
			id: 323,
			name: '六道觉_商店界面',
			operator: [thisOperator[OP.SHOP_SCREEN]],
		}, thisScript.scheme.commonConfig);
		if (shopDetected) {
			noteStepIsland('shop');
			const r = getRun();
			if (!r.shopEnterTime) {
				r.shopEnterTime = now();
				console.log('[d6jue-shop] 进入商店');
				d6AnalysisLog('shop.enter', {
					step: g.d6jueStepLeft || 0,
					wallet: g.d6jueWanxiangling || 0,
					lei: g.d6jueLeiLevel || 0,
					power: g.d6juePowerLevel || 0,
				});
			}
			const leiLevel = g.d6jueLeiLevel || 0;
			// 轰雷已满足且无待校验刷新扣费时直接退出商店，跳过约 250ms 的钱包 OCR。
			if (leiLevel < 1 || r.pendingCost) {
				readWanxianglingOcr('shop');
			}
			if (leiLevel < 1) {
				const wanxiangling = g.d6jueWanxiangling || 0;
				const lei = thisScript.findMultiColor('六道觉_商店_轰雷');
				if (lei) {
					// findMultiColor 返回设备坐标，先换算回 1280x720 开发坐标再套九宫格
					const screenBR = thisScript.helperBridge.helper.GetPoint(1280, 720, right);
					const devX = lei.x * 1280 / Math.max(1, screenBR.x);
					const devY = lei.y * 720 / Math.max(1, screenBR.y);
					const gridIndex = d6ShopGridIndex(devX, devY);
					if (wanxiangling >= D6_SHOP_LEI_PRICE && gridIndex >= 0) {
						const grid = D6_SHOP_BUY_GRID[gridIndex];
						const buyOper = thisScript.helperBridge.regionClickTrans([[
							grid[0], grid[1], grid[2], grid[3], grid[4], grid[5], grid[6], grid[7],
						]]);
						const buyRect = buyOper[0];
						const x1 = buyRect[0];
						const y1 = buyRect[1];
						const x2 = buyRect[2];
						const y2 = buyRect[3];
						// 购买前留一张商店截图（仅本地调试模式）
						if (debugMode) {
							try {
								const dir = context.getExternalFilesDir(null);
								if (dir) {
									const img = images.captureScreen();
									if (img) {
										const shot = `${dir.getAbsolutePath()}/d6jue_shop_${g.d6jueTimes || 0}_${g.d6jueStepLeft || 0}_${now()}.png`;
										images.save(img, shot);
										img.recycle();
										console.log(`[d6jue-shop] 商店截图: ${shot}`);
										d6AnalysisLog('shop.screenshot', { path: shot, step: g.d6jueStepLeft || 0, x: lei.x, y: lei.y, grid: gridIndex + 1 });
									}
								}
							} catch (e) {
								// 截图失败不影响购买
							}
						}
						// 九宫格购买区：只点图标下方名称/价格区，不点图标
						thisScript.regionClick(buyOper);
						r.shopBuy = {
							stage: 1,
							at: now(),
							lastOper: buyOper,
							retried: false,
						};
						console.log(`[d6jue-shop] 点击购买轰雷 九宫格${gridIndex + 1}(${Math.floor(gridIndex / 3) + 1}行${gridIndex % 3 + 1}列) ${x1},${y1},${x2},${y2}，等待确认，万相铃=${wanxiangling}`);
						d6AnalysisLog('shop.buy_click', {
							stock: (g.d6jueShopRefresh || 0) + 1,
							grid: gridIndex + 1,
							row: Math.floor(gridIndex / 3) + 1,
							col: gridIndex % 3 + 1,
							x: lei.x,
							y: lei.y,
							devX: devX.toFixed(1),
							devY: devY.toFixed(1),
							x1,
							y1,
							x2,
							y2,
							wallet: wanxiangling,
							step: g.d6jueStepLeft || 0,
							lei: g.d6jueLeiLevel || 0,
							power: g.d6juePowerLevel || 0,
						});
						return true;
					}
					if (wanxiangling < D6_SHOP_LEI_PRICE) {
						console.log(`[d6jue-shop] 找到轰雷但万相铃不足(${wanxiangling}<${D6_SHOP_LEI_PRICE})`);
						d6AnalysisLog('shop.hit_no_money', {
							stock: (g.d6jueShopRefresh || 0) + 1,
							wallet: wanxiangling,
							step: g.d6jueStepLeft || 0,
							lei: g.d6jueLeiLevel || 0,
						});
					} else if (!r.shopGridMissLogged) {
						r.shopGridMissLogged = true;
						console.log(`[d6jue-shop] 轰雷图标不在九宫格内(${devX.toFixed(1)},${devY.toFixed(1)})，跳过购买`);
						d6AnalysisLog('shop.buy_grid_miss', {
							x: lei.x,
							y: lei.y,
							devX: devX.toFixed(1),
							devY: devY.toFixed(1),
							grid: gridIndex,
							stock: (g.d6jueShopRefresh || 0) + 1,
							wallet: wanxiangling,
							step: g.d6jueStepLeft || 0,
							lei: g.d6jueLeiLevel || 0,
						});
					}
				}

				const refreshAvailable = thisScript.desc({
					id: 323,
					name: '六道觉_商店刷新检测',
					operator: [thisOperator[OP.SHOP_REFRESH]],
				}, thisScript.scheme.commonConfig);
				// 刷新后仍要保留 200 买轰雷：商店刷新 100/次
				const canKeepLeiPrice = wanxiangling - D6_SHOP_REFRESH_COST >= D6_SHOP_LEI_PRICE;
				if (refreshAvailable && canKeepLeiPrice && (g.d6jueShopRefresh || 0) < D6_SHOP_REFRESH_MAX) {
					thisScript.regionClick(thisScript.helperBridge.regionClickTrans([
						[center, 1280, 720, 595, 600, 640, 645, 1500],
					]));
					g.d6jueShopRefresh = (g.d6jueShopRefresh || 0) + 1;
					// 刷新费等下一次 OCR 校验
					beginPendingRefreshCost(D6_SHOP_REFRESH_COST, 'shop_refresh', wanxiangling);
					console.log(`[d6jue-shop] 未见轰雷，万相铃=${wanxiangling}，刷新第${g.d6jueShopRefresh}次(-${D6_SHOP_REFRESH_COST}，保留${D6_SHOP_LEI_PRICE}购买)，当前=${g.d6jueWanxiangling}（等OCR校验）`);
					d6AnalysisLog('shop.refresh', {
						stock: g.d6jueShopRefresh,
						walletBefore: wanxiangling,
						walletAfter: g.d6jueWanxiangling || 0,
						cost: D6_SHOP_REFRESH_COST,
						costPending: 1,
						step: g.d6jueStepLeft || 0,
						lei: g.d6jueLeiLevel || 0,
					});
					return true;
				}
				// 刚进店时刷新按钮可能还没稳定渲染，给一次重试，避免误判为无法刷新
				if (!refreshAvailable && now() - r.shopEnterTime < 900) {
					console.log('[d6jue-shop] 刷新按钮未识别，等待界面稳定后重试');
					return false;
				}
				// 诊断（仅本地调试模式）：钱够、没轰雷且没有刷新按钮时留一张商店截图
				if (debugMode && wanxiangling >= D6_SHOP_LEI_PRICE) {
					try {
						const dir = context.getExternalFilesDir(null);
						if (dir) {
							const img = images.captureScreen();
							if (img) {
								const shot = `${dir.getAbsolutePath()}/d6jue_shop_nohit_${g.d6jueTimes || 0}_${g.d6jueStepLeft || 0}_${now()}.png`;
								images.save(img, shot);
								img.recycle();
								console.log(`[d6jue-shop] 无货退出截图: ${shot}`);
								d6AnalysisLog('shop.nohit_shot', {
									path: shot,
									step: g.d6jueStepLeft || 0,
									wallet: wanxiangling,
									refresh: refreshAvailable ? 1 : 0,
									refreshCount: g.d6jueShopRefresh || 0,
									canKeep: canKeepLeiPrice ? 1 : 0,
								});
							}
						}
					} catch (e) {
						// 截图失败不影响退出
					}
				}
				console.log(`[d6jue-shop] 未见轰雷且无法刷新(万相铃=${wanxiangling}，刷新${g.d6jueShopRefresh || 0}次，刷新识别=${refreshAvailable ? 1 : 0})，退出商店`);
				d6AnalysisLog('shop.exit', {
					reason: 'no_hit',
					stock: (g.d6jueShopRefresh || 0) + 1,
					wallet: wanxiangling,
					step: g.d6jueStepLeft || 0,
					lei: g.d6jueLeiLevel || 0,
					power: g.d6juePowerLevel || 0,
					refresh: refreshAvailable ? 1 : 0,
					refreshCount: g.d6jueShopRefresh || 0,
					canKeep: canKeepLeiPrice ? 1 : 0,
				});
			} else {
				console.log('[d6jue-shop] 轰雷已满足，退出商店');
				d6AnalysisLog('shop.exit', {
					reason: 'lei_done',
					stock: (g.d6jueShopRefresh || 0) + 1,
					wallet: g.d6jueWanxiangling || 0,
					step: g.d6jueStepLeft || 0,
					lei: leiLevel,
					power: g.d6juePowerLevel || 0,
				});
			}
			exitShop();
			return true;
		}

		// ---- 选事件：识别到唤息即处理，目标完全由小地图决定 ----
		// 唤息只在“选择下一层节点”阶段出现（暗=不可刷新，亮=可刷新），是阶段指示器；
		// 是否真的有可选节点仍由 handleMapNodes 的小地图识别做最终判定。
		const huanxiDark = oper([OP.HUANXI_DARK], '六道觉_唤息_暗');
		const huanxiBright = !huanxiDark && oper([OP.HUANXI_BRIGHT], '六道觉_唤息_亮');
		if (huanxiDark || huanxiBright) {
			// 小地图无法确定目标时不点任何其他节点
			return handleMapNodes(true, huanxiBright);
		}

		// ---- 首领挑战：条件不足时结束脚本 ----
		const bossDetected = thisScript.desc({
			id: 323,
			name: '六道觉_首领挑战检测',
			operator: [thisOperator[OP.BOSS_CHALLENGE]],
		}, thisScript.scheme.commonConfig);
		if (bossDetected) {
			// 首领是最后一回合：直接置 0，不依赖点击确认。
			const bossHadPending = !!g.d6jueStepPending;
			const tracker = g.d6jueRun && (g.d6jueRun.stepTracker as D6StepTracker | null);
			if (tracker) {
				tracker.noteBoss();
				syncStepState();
			}
			g.d6jueStepLeft = 0;
			g.d6jueStepPending = false;
			if (bossHadPending) {
				d6AnalysisLog('map.step_confirm', { left: g.d6jueStepLeft, nodes: 'boss', reason: 'boss' });
			}
			const powerLevel = g.d6juePowerLevel || 0;
			const leiLevel = g.d6jueLeiLevel || 0;
			d6AnalysisLog('boss.enter', {
				step: g.d6jueStepLeft || 0,
				power: powerLevel,
				lei: leiLevel,
				wallet: g.d6jueWanxiangling || 0,
				cantClear: !!g.d6jueCantClear,
			});
			if (powerLevel <= 2 || leiLevel <= 0 || g.d6jueCantClear) {
				const flag = g.d6jueCantClear ? '（无法通关标记=T）' : '';
				const msg = `通关条件不足${flag}：力量等级=${powerLevel} 轰雷等级=${leiLevel}，结束脚本`;
				console.log('[d6jue] ' + msg);
				d6AnalysisLog('run.end', {
					result: 'boss_fail',
					reason: g.d6jueCantClear ? 'cant_clear' : 'condition',
					step: g.d6jueStepLeft || 0,
					power: powerLevel,
					lei: leiLevel,
					wallet: g.d6jueWanxiangling || 0,
				});
				thisScript.myToast(msg);
				thisScript.rerun('__停止脚本__');
				return true;
			}
			if (!g.d6jueBossStartTime) g.d6jueBossStartTime = now();
			thisScript.oper({ id: 323, name: '六道觉_首领挑战', operator: [thisOperator[OP.BOSS_CHALLENGE]] });
			return true;
		}

		// ---- 挑战按钮：放在鏖战前，避免挑战界面仍带着地图点位时误点怪物 ----
		// 首领专用 OP.BOSS_CHALLENGE 未命中时，用通用挑战按钮兜底：
		// 1. 挑战界面出现只作为“已进岛”证据，步数仍由下一次稳定地图/计数器下降确认；
		// 2. 最后一步且条件不足时，不再点通用挑战，直接停止。
		if ((g.d6jueStepLeft || 0) <= 2) {
			const challengeDetected = thisScript.desc({
				id: 323,
				name: '六道觉_挑战检测',
				operator: [thisOperator[OP.BATTLE_CHALLENGE]],
			}, thisScript.scheme.commonConfig);
			if (challengeDetected) {
				noteStepIsland('challenge_detect');
				const power = g.d6juePowerLevel || 0;
				const lei = g.d6jueLeiLevel || 0;
				const cantClear = !!g.d6jueCantClear;
				const rChallenge = getRun();
				if (!rChallenge.bossDetectLogged) {
					rChallenge.bossDetectLogged = true;
					d6AnalysisLog('boss.detect', {
						step: g.d6jueStepLeft || 0,
						power,
						lei,
						cantClear,
						boss50: 0,
						challenge20: 1,
					});
					console.log(`[d6jue-boss] 首领专用desc未命中，但通用挑战按钮命中(剩余${g.d6jueStepLeft || 0}步，力量=${power} 轰雷=${lei} 无法通关=${cantClear})`);
				}
				if ((g.d6jueStepLeft || 0) <= 0 && (power <= 2 || lei <= 0 || cantClear)) {
					const flag = cantClear ? '（无法通关标记=T）' : '';
					const msg = `已到首领且通关条件不足${flag}：力量=${power} 轰雷=${lei}，结束脚本`;
					console.log('[d6jue] ' + msg);
					d6AnalysisLog('boss.guard', {
						step: g.d6jueStepLeft || 0,
						power,
						lei,
						cantClear,
					});
					thisScript.myToast(msg);
					thisScript.rerun('__停止脚本__');
					return true;
				}
				// 通用挑战在最后一行可能只是普通战斗（本局 0 步时出现过），
				// 不能在这里启动首领 60 秒计时；计时只在真正命中 OP.BOSS_CHALLENGE 时启动。
			}
		}
		if (oper([OP.BATTLE_CHALLENGE], '六道觉_挑战')) {
			addIslandGainOnce('鏖战岛');
			return true;
		}

		// ---- 鏖战-选择怪物：进入鏖战之屿后点右侧敌人；主地图节点由 OP.MAP_SLOTS 固定选择位处理 ----
		if (oper([OP.BATTLE_SELECT_MONSTER], '六道觉_鏖战_选择怪物')) {
			addIslandGainOnce('鏖战岛');
			return true;
		}

		// ---- 舞技强化-选择强化：优先于刷新门禁，避免选强化界面被当成舞技强化入口 ----
		if (oper([OP.SKILL_UPGRADE_PICK], '六道觉_舞技强化-选择强化')) {
			if (buffSelectLocked()) return true;
			const powerBefore = g.d6juePowerLevel || 0;
			g.d6juePowerLevel = powerBefore + 1;
			const rSkill = getRun();
			rSkill.buffLastPickAt = now();
			// 复用进入舞技强化前采样的 buff 卡面，供混沌精英第 1 轮选完强化切回第 2 轮卡面时提前解锁
			lockBuffSelect(D6_SKILL_SELECT_LOCK_MS, rSkill.preSkillBuffSample);
			rSkill.preSkillBuffSample = null;
			resetBuffScreenState();
			addBuffGainOnce('舞技强化选择');
			d6AnalysisLog('skill.pick', {
				powerBefore,
				powerAfter: g.d6juePowerLevel,
				wallet: g.d6jueWanxiangling || 0,
				lei: g.d6jueLeiLevel || 0,
				island: rSkill.islandKey,
				step: g.d6jueStepLeft || 0,
			});
			return true;
		}

		// ---- 舞技强化/buff选择：右下角「刷新」表示该界面（亮/暗都识别）----
		const refreshDark = oper([OP.BUFF_REFRESH_DARK], '六道觉_舞技强化_刷新_暗');
		if (oper([OP.BUFF_REFRESH], '六道觉_舞技强化_刷新') || refreshDark) {
			addIslandGainOnce('战斗岛');
			const rBuff = getRun();
			// 新 buff 界面先等入场动画结束；同一界面的后续轮次（刷新后）不重复等
			const prevBs = rBuff.buffScreen;
			const buffScreenGap = prevBs && prevBs.lastSeenAt ? now() - prevBs.lastSeenAt : Infinity;
			const isNewBuffScreen = buffScreenGap > D6_BUFF_SCREEN_GAP_MS;
			if (isNewBuffScreen) resetBuffScreenState();
			const bs = getBuffScreen();
			bs.lastSeenAt = now();
			let isBuffContinuation = false;
			if (!bs.settled) {
				// 混沌精英第二组卡：buff 界面没有退场，只是换了一组卡；选卡锁已经
				// 覆盖换卡动画，再等 0.7s 入场是纯空等。普通新界面仍按原逻辑等入场。
				const continuation = rBuff.buffLastPickAt > 0
						&& now() - rBuff.buffLastPickAt <= D6_BUFF_CONTINUATION_MS;
				isBuffContinuation = continuation;
				if (continuation) {
					// 混沌精英两轮选卡只给一次 +100（在第 2 轮选完后到账）；进入第 2 轮时回退第 1 轮预加，
					// 使第 2 轮刷新费用校验的 walletBefore 与游戏内真实余额一致，且整岛总计仅 +100。
					if (rBuff.islandBuffGainDone) {
						g.d6jueWanxiangling = Math.max(0, (g.d6jueWanxiangling || 0) - D6_ISLAND_BUFF_GAIN);
						rBuff.islandBuffGainDone = false;
					}
					d6AnalysisLog('buff.continuation', {
						gap: now() - rBuff.buffLastPickAt,
						refresh: bs.refreshCount,
						lei: g.d6jueLeiLevel || 0,
						power: g.d6juePowerLevel || 0,
						wallet: g.d6jueWanxiangling || 0,
						step: g.d6jueStepLeft || 0,
					});
				} else {
					waitBuffCardsStable('enter', D6_BUFF_ENTER_MIN_MS, null, () => {
						readWanxianglingOcr('buff');
						getBuffScreen().walletOcrSkipUntil = now() + 3000;
					});
				}
				bs.settled = true;
				thisScript.keepScreen(); // 让下面的 selectLei 用稳定后的卡面帧
			}
			// 混沌精英第二组：第一张卡的钱包还没结算，选卡前 OCR 既慢（约300ms），
			// 又会把 internal wallet sync 回旧值；这一轮跳过，下一次入场/刷新再校准。
			if (!isBuffContinuation) readWanxianglingOcr('buff');
			const powerLevel = g.d6juePowerLevel || 0;
			const leiLevel = g.d6jueLeiLevel || 0;
			const powerSelectable = powerLevel < 10;
			// 余额不足但仍有剩余次数时，游戏刷新按钮仍为亮蓝色（refreshDark=false），
			// 点击只弹“万相铃不足”；因此必须同时校验余额、未扣费熔断和单屏上限。
			const canRefreshBuff = !refreshDark
					&& (g.d6jueWanxiangling || 0) >= D6_BUFF_REFRESH_COST
					&& bs.refreshFailCount < 1
					&& bs.refreshCount < D6_BUFF_REFRESH_MAX_PER_SCREEN;
			const enterSkillUpgrade = (logMsg: string): boolean => {
				const preSample = readBuffCardsSample();
				if (!oper([OP.SKILL_UPGRADE], '六道觉_舞技强化')) return false;
				rBuff.preSkillBuffSample = preSample;
				resetBuffScreenState();
				console.log(logMsg);
				return true;
			};

			if (powerLevel <= 2) {
				// 优先满足通关：力量≤2，轰雷=0时优先轰雷，否则力量；力量卡不可用时再选其他可用buff
				if (leiLevel === 0 && selectLei()) return true;
				if (powerSelectable && enterSkillUpgrade(`[d6jue] 力量等级=${powerLevel}，继续舞技强化`)) return true;
				if (selectAllowedBuff()) return true;
			} else if (powerSelectable) {
				if (leiLevel === 0) {
					// 力量3~9、轰雷0：轰雷卡 → 刷新找轰雷 → 舞技强化 → 其他可用buff
					if (selectLei()) return true;
					if (canRefreshBuff) {
						refreshBuffSelection();
						return true;
					}
					if (enterSkillUpgrade(`[d6jue] 力量等级=${powerLevel}，无轰雷且刷新不可用，选择舞技强化`)) return true;
					if (selectAllowedBuff()) return true;
				} else {
					// 力量3~9、轰雷>=1：可用buff（轰雷与普通buff同优先级） → 力量 → 亮色刷新
					if (selectAllowedBuff()) return true;
					if (enterSkillUpgrade(`[d6jue] 力量等级=${powerLevel}，继续舞技强化`)) return true;
					if (canRefreshBuff) {
						refreshBuffSelection();
						return true;
					}
				}
			} else {
				// 力量已满（>=10）
				if (leiLevel === 0) {
					// 还缺轰雷：轰雷优先；没有则亮色刷新；暗色选可用buff
					if (selectLei()) return true;
					if (canRefreshBuff) {
						refreshBuffSelection();
						return true;
					}
					if (selectAllowedBuff()) return true;
				} else {
					// 力量与轰雷都不能再选：可用buff → 亮色刷新
					if (selectAllowedBuff()) return true;
					if (canRefreshBuff) {
						refreshBuffSelection();
						return true;
					}
				}
			}

			console.log('[d6jue-buff] 无可用buff，随机选择');

			// 死局：力量满、轰雷满、无法刷新，且三张全是已知黑名单
			// 此时没有能通关的选择，随机强制拿一张，并标记本局无法通关
			if (powerLevel >= 10 && leiLevel >= 3 && !canRefreshBuff) {
				const cards = scanBuffCards();
				const onlyBlacklist = cards.length === 3
					&& cards.every(card => !!card.name && D6_BUFF_BLACKLIST.includes(card.name));
				if (onlyBlacklist) {
					const pick = cards[Math.floor(Math.random() * cards.length)];
					return forceClickBuffCard(pick.index, pick.name);
				}
			}

			if (selectRandomAllowedBuff()) return true;
			return false;
		}

		// ---- 战斗失败：放弃前行 / 确定放弃 ----
		// 失败后不能继续按“通关”结算：记录 boss_fail、清掉首领计时并停止脚本。
		// OP.BATTLE_FAIL_GIVEUP 后同步短等并点掉可能出现的二次确认弹窗，确保单轮完成收尾。
		const recordBattleFail = (stage: string) => {
			d6AnalysisLog('battle.fail', {
				stage,
				step: g.d6jueStepLeft || 0,
				power: g.d6juePowerLevel || 0,
				lei: g.d6jueLeiLevel || 0,
			});
			g.d6jueBossStartTime = 0;
			g.d6jueStarted = false;
			d6AnalysisLog('run.end', {
				result: 'boss_fail',
				reason: 'battle_fail',
				stage,
				step: g.d6jueStepLeft || 0,
				power: g.d6juePowerLevel || 0,
				lei: g.d6jueLeiLevel || 0,
				wallet: g.d6jueWanxiangling || 0,
				seconds: Math.floor((now() - (g.d6jueCurrentBegin || now())) / 1000),
			});
			const msg = '首领战失败，脚本停止';
			console.log('[d6jue] ' + msg);
			thisScript.myToast(msg);
			// 给“放弃前行/确定放弃”的点击和退场动画留时间，避免失败弹窗停留在屏幕上
			sleep(1500);
			thisScript.rerun('__停止脚本__');
		};
		if (oper([OP.BATTLE_FAIL_GIVEUP], '六道觉_战斗失败_放弃前行')) {
			for (let confirmTry = 0; confirmTry < 4; confirmTry++) {
				sleep(250);
				thisScript.keepScreen();
				if (oper([OP.BATTLE_FAIL_CONFIRM], '六道觉_战斗失败_确定放弃')) break;
			}
			recordBattleFail('giveup');
			return true;
		}
		if (oper([OP.BATTLE_FAIL_CONFIRM], '六道觉_战斗失败_确定放弃')) {
			recordBattleFail('confirm');
			return true;
		}

		// ---- 结算：统计、推送、切换方案（放在最后，先关掉奖励弹窗再统计）----
		if (oper([OP.SETTLE_DONE], '六道觉_结算_完成')) {
			// 一轮已经跑完：清空首领计时，避免结算/奖励界面停留时被 60 秒超时误停。
			g.d6jueBossStartTime = 0;
			thisConf.overTimes = Math.floor(Number(thisConf.overTimes) || 0);
			const time = now();
			const currentCost = Math.floor((time - (g.d6jueCurrentBegin || time)) / 1000); // 秒
			d6AnalysisLog('run.end', {
				result: 'clear',
				step: g.d6jueStepLeft || 0,
				wallet: g.d6jueWanxiangling || 0,
				lei: g.d6jueLeiLevel || 0,
				power: g.d6juePowerLevel || 0,
				seconds: currentCost,
				huanxiShop: g.d6jueHuanxiShop || 0,
			});
			const cost = ((time - (g.d6jueBegin || time)) / 1000 / 60).toFixed(2); // 分
			const costAvg = Math.floor((time - (g.d6jueBegin || time)) / 1000 / (g.d6jueTimes || 1)); // 秒
			let toLog = `通关次数: ${g.d6jueTimes || 0}次, 本次通关时间: ${currentCost}秒, 平均通关时间: ${costAvg}秒, 总通关时间: ${cost}分`;
			if (thisConf.overTimes && g.d6jueTimes >= thisConf.overTimes) {
				toLog = `[${thisScript.schemeHistory.map(item => item.schemeName).join('、')}]已够次数，请查看。` + toLog;
			}
			thisScript.myToast(toLog);
			if (thisConf.pushResult) {
				thisScript.doPush(thisScript, {
					text: toLog,
					before() {
						thisScript.myToast('正在上传数据');
					}
				});
				sleep(2000);
			}
			if (thisConf.overTimes && g.d6jueTimes >= thisConf.overTimes) {
				g.d6jueStarted = false;
				thisScript.rerun(thisConf.next_scheme);
				sleep(3000);
				return true;
			}
			// 本局结束
			g.d6jueStarted = false;
			return true;
		}

		return false;
	}
}

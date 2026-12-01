/**
 * 六道觉（323，孔雀国）右上角小地图识别与地图结构推断。
 *
 * 复用 @/common/d6Map 的公共检测与通用模板（鏖战/混沌/神秘），本文件仅保留：
 * 1. 孔雀国独有亮色实机模板（宁息 / 绽放）；
 * 2. 宁息/绽放的图例梯度方向形状补判（用于实机模板未覆盖的变体）；
 * 3. 默认按孔雀国区域、阈值与模板调用公共引擎的兼容包装。
 *
 * 修改识别逻辑后必须运行 `npm run test:d6jue-map`，用例见 tools/d6jueMap/test/。
 */

import {
	analyzeD6Map as analyzeCommonD6Map,
	readD6MapIcons as readCommonD6MapIcons,
	debugD6MapNodes as debugCommonD6MapNodes,
	warmUpD6Map as warmUpCommonD6Map,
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
} from '@/common/d6Map';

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
	D6_MINIMAP_DEV_REGION,
	D6_MAP_SLOTS,
	d6MapSlotFor,
	pickD6MapChoice,
	d6MapSlotIndex,
	d6MapColName,
} from '@/common/d6Map';

export interface D6JueMinimapOptions extends D6MinimapOptions {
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
 * 与 d6Map 内置公共模板（鏖战/混沌/神秘）合并使用。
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
			extraTemplates: D6JUE_EXTRA_TEMPLATES,
			shapeFallback: classifyUnknownShape,
		};
	}
	const opt = (options || {}) as D6JueMinimapOptions;
	return {
		region: opt.region,
		brightMeanDefault: opt.brightMeanDefault,
		brightMeanMin: opt.brightMeanMin,
		brightMeanMax: opt.brightMeanMax,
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
 * 复用 @/common/d6Map，并默认启用孔雀国模板（宁息/绽放）与图例形状补判。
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

/** 调试用，返回识别候选与定位针。 */
export function debugD6MapNodes(
	image: D6MapImageData,
	options?: D6JueMinimapOptions | D6MinimapRegion,
): { nodes: D6MapNode[]; pin: D6MapPin | null } | null {
	return debugCommonD6MapNodes(image, withD6JueOptions(options));
}

/**
 * 预热孔雀国小地图识别。
 */
export function warmUpD6Map(options?: D6JueMinimapOptions | D6MinimapRegion): void {
	warmUpCommonD6Map(withD6JueOptions(options));
}

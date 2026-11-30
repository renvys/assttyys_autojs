#!/usr/bin/env node
/**
 * 六道双倍掉落（万相赐福）弹窗实机截图回归。
 *
 * 默认扫描 MuMu共享文件夹中的当日双倍截图和本地茨木负样本；可用
 * D6_BLESSING_SCREENSHOT_DIRS 指定其他目录（Windows 用分号分隔）。
 * 运行：node tools/d6jueMap/test/runBlessingTests.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { PNG } = require('pngjs');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(repoRoot, 'src/common/d6Blessing.ts'), 'utf8');
const js = ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
}).outputText;
const mod = new Module('d6Blessing.ts', module);
mod.filename = path.join(repoRoot, 'src/common/d6Blessing.ts.js');
mod.paths = Module._nodeModulePaths(repoRoot);
const origRequire = mod.require.bind(mod);
mod.require = id => id === '@/interface/IFunc' ? {} : origRequire(id);
mod._compile(js, mod.filename);
const { createD6BlessingOperator, matchesD6BlessingDialog } = mod.exports;

const screenshotDirs = (process.env.D6_BLESSING_SCREENSHOT_DIRS || [
	path.join(os.homedir(), 'Documents/MuMu共享文件夹/Screenshots'),
	path.join(repoRoot, 'tools/d6ciLocal/images'),
].join(path.delimiter)).split(path.delimiter).filter(Boolean);
const knownPositiveNames = new Set([
	'MuMu-20261121-205846-488.png',
	'MuMu-20261121-205848-801.png',
	'MuMu-20261121-205849-561.png',
	'MuMu-20261128-142309-188.png',
	'MuMu-20261128-142309-752.png',
	'MuMu-20261128-142310-883.png',
]);
const cases = [];
for (const dir of screenshotDirs) {
	if (!fs.existsSync(dir)) continue;
	for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.png'))) {
		const imagePath = path.join(dir, name);
		let image;
		try {
			image = PNG.sync.read(fs.readFileSync(imagePath));
		} catch (e) {
			continue;
		}
		if (image.width !== 1280 || image.height !== 720) continue;
		const fromToday = /^MuMu-20261130-21(53|54|55)\d{2}-\d+\.png$/.test(name)
			&& dir.replace(/\\/g, '/').includes('MuMu共享文件夹/Screenshots');
		const positive = fromToday || knownPositiveNames.has(name);
		const layout = (fromToday && /^MuMu-20261130-2154/.test(name)) ? 'xiang' : 'center';
		cases.push({ imagePath, name, image, positive, layout });
	}
}

assert(cases.some(item => item.positive), '未找到 2026-11-30 双倍弹窗截图；可设置 D6_BLESSING_SCREENSHOT_DIRS');
const maxDiff = (a, b) => Math.max(...a.map((value, index) => Math.abs(value - b[index])));
const getPixel = image => (x, y) => {
	if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
	const i = (y * image.width + x) * 4;
	return [image.data[i], image.data[i + 1], image.data[i + 2]];
};

for (const layout of ['center', 'xiang']) {
	const operator = createD6BlessingOperator(layout);
	const [x1, y1, x2, y2] = layout === 'xiang' ? [681, 432, 793, 459] : [674, 432, 786, 459];
	assert.strictEqual(operator.desc[0], 1280);
	assert.strictEqual(operator.desc[1], 720);
	assert.deepStrictEqual(operator.oper[0].slice(0, 7), [1, 1280, 720, x1, y1, x2, y2]);
	assert.strictEqual(operator.notForCnt, true);
}

let positives = 0;
let negatives = 0;
const failures = [];
for (const item of cases) {
	const actual = matchesD6BlessingDialog(getPixel(item.image), item.layout);
	if (item.positive) positives++;
	else negatives++;
	if (actual !== item.positive) failures.push(`${item.name}: expected ${item.positive}, got ${actual}`);
}

// 香行域按钮整体右移 7px：确认专属点击区域能覆盖三岛样本中的按钮。
const xiangCases = cases.filter(item => item.positive && item.layout === 'xiang');
assert(xiangCases.length > 0, '未找到香行域双倍弹窗截图');
const checkButton = (image, rect, color) => {
	const [x1, y1, x2, y2] = rect;
	let matching = 0;
	for (let y = y1; y <= y2; y++) {
		for (let x = x1; x <= x2; x++) {
			const actual = getPixel(image)(x, y);
			if (actual && maxDiff(actual, color) <= 3) matching++;
		}
	}
	return matching;
};
for (const item of cases.filter(testCase => testCase.positive)) {
	const rect = item.layout === 'xiang' ? [681, 432, 793, 459] : [674, 432, 786, 459];
	const count = checkButton(item.image, rect, [243, 178, 94]);
	if (count < 500) failures.push(`${item.name}: 使用按钮色像素过少（${count}）`);
}

console.log(`[d6-blessing-test] ${positives} positive, ${negatives} negative, ${failures.length} failed`);
if (failures.length) {
	for (const failure of failures.slice(0, 30)) console.log(`FAIL ${failure}`);
	process.exit(1);
}
console.log('PASS 截图模板匹配、香行域偏移和点击区域');

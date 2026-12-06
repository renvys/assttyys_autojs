const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const repoRoot = path.resolve(__dirname, '..');
const ts = require(path.join(repoRoot, 'node_modules/typescript'));
const sourcePath = path.join(repoRoot, 'src/common/debugRuntime.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const js = ts.transpileModule(source, {
	compilerOptions: {
		module: ts.ModuleKind.CommonJS,
		target: ts.ScriptTarget.ES2017,
	},
}).outputText;
const mod = new Module('debugRuntime-test', module);
mod.filename = sourcePath + '.js';
mod.paths = Module._nodeModulePaths(path.dirname(mod.filename));
mod._compile(js, mod.filename);

const { createDebugReloadBootstrap, stopPreviousDebugEngines } = mod.exports;
let passed = 0;

function engine(id, cwd, onStop) {
	return {
		id,
		cwd: () => cwd,
		forceStop: () => onStop(),
	};
}

function test(name, fn) {
	fn();
	passed++;
	console.log(`PASS ${name}`);
}

test('stops old engines from the same project directory only', () => {
	let stopped = 0;
	const current = engine(1, '/debug_runtime', () => { stopped += 10; });
	const oldProject = engine(2, '/debug_runtime/', () => { stopped++; });
	const otherProject = engine(3, '/another_project', () => { stopped += 100; });

	assert.strictEqual(stopPreviousDebugEngines(current, [current, oldProject, otherProject], '/debug_runtime'), 1);
	assert.strictEqual(stopped, 1);
});

test('normalizes Windows separators and directory suffixes', () => {
	let stopped = 0;
	const current = engine(1, 'D:\\debug_runtime\\', () => { stopped += 10; });
	const oldProject = engine(2, 'D:\\debug_runtime', () => { stopped++; });

	assert.strictEqual(stopPreviousDebugEngines(current, [current, oldProject], 'D:/debug_runtime/'), 1);
	assert.strictEqual(stopped, 1);
});

test('does not stop a duplicate reference or an engine with the current id', () => {
	let stopped = 0;
	const current = engine(1, '/debug_runtime', () => { stopped++; });
	const sameId = engine(1, '/debug_runtime', () => { stopped++; });

	assert.strictEqual(stopPreviousDebugEngines(current, [current, sameId], '/debug_runtime'), 0);
	assert.strictEqual(stopped, 0);
});

test('stops reload-staging engines but preserves the controller engine', () => {
	let stopped = 0;
	const current = engine(5, '/debug_runtime', () => {});
	const oldProject = engine(2, '/debug_runtime', () => { stopped++; });
	const staleStage = engine(3, '/debug_runtime.reload.old', () => { stopped++; });
	const controller = engine(4, '/debug_runtime.reload_controller', () => { stopped += 100; });

	assert.strictEqual(stopPreviousDebugEngines(current, [oldProject, staleStage, controller, current], '/debug_runtime', 4), 2);
	assert.strictEqual(stopped, 2);
});

test('builds a controller that swaps the directory only after new UI is ready', () => {
	const bootstrap = createDebugReloadBootstrap(11, '/debug_runtime.reload.1', '/debug_runtime', 'reload_store', 'hash');

	assert(bootstrap.indexOf("oldEngine.forceStop()") < bootstrap.indexOf("files.move(runtimePath, backupPath)"));
	assert(bootstrap.indexOf("handoff.ready") < bootstrap.indexOf("files.removeDir(backupPath)"));
	assert(bootstrap.includes("engines.execScriptFile(runtimePath + '/dist/auto.js'"));
	assert(bootstrap.includes("files.move(backupPath, runtimePath)"));
});

test('fails closed when the current engine id is unavailable', () => {
	let stopped = 0;
	const current = { getId: () => { throw new Error('unavailable'); } };
	const oldProject = engine(2, '/debug_runtime', () => { stopped++; });
	const originalWarn = console.warn;
	console.warn = () => {};
	try {
		assert.strictEqual(stopPreviousDebugEngines(current, [oldProject], '/debug_runtime'), 0);
		assert.strictEqual(stopped, 0);
	} finally {
		console.warn = originalWarn;
	}
});

test('continues after one old engine cannot be stopped', () => {
	let stopped = 0;
	const current = engine(3, '/debug_runtime', () => {});
	const broken = engine(1, '/debug_runtime', () => { throw new Error('stop failed'); });
	const oldProject = engine(2, '/debug_runtime', () => { stopped++; });
	const originalWarn = console.warn;
	console.warn = () => {};
	try {
		assert.strictEqual(stopPreviousDebugEngines(current, [broken, oldProject], '/debug_runtime'), 1);
		assert.strictEqual(stopped, 1);
	} finally {
		console.warn = originalWarn;
	}
});

console.log(`\n${passed} debug runtime tests passed`);

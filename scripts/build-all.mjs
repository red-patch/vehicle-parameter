import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const viteBin = resolve(rootDir, 'node_modules/vite/bin/vite.js');
const tscBin = resolve(rootDir, 'node_modules/typescript/bin/tsc');
const mcpScript = resolve(rootDir, 'scripts/build-mcp.mjs');

const skipTypecheck = process.env.VPW_SKIP_TYPECHECK === '1';

const tasks = [
    {
        name: 'desktop',
        label: '桌面端 Vite',
        cmd: process.execPath,
        args: [viteBin, 'build'],
    },
    {
        name: 'mobile',
        label: '移动端 Vite',
        cmd: process.execPath,
        args: [viteBin, 'build', '--config', 'vite.mobile.config.ts'],
    },
    {
        name: 'mcp',
        label: 'MCP Server',
        cmd: process.execPath,
        args: [mcpScript],
    },
];

if (skipTypecheck) {
    console.log('ℹ️ VPW_SKIP_TYPECHECK=1：跳过 tsc -b 类型检查');
} else {
    tasks.push({
        name: 'typecheck',
        label: 'TypeScript (tsc -b)',
        cmd: process.execPath,
        args: [tscBin, '-b'],
    });
}

for (const task of tasks) {
    if (!existsSync(task.args[0])) {
        console.error(`❌ 缺少构建入口文件：${task.args[0]}（任务：${task.label}）`);
        process.exit(1);
    }
}

function runTask(task) {
    return new Promise((resolveTask, rejectTask) => {
        const started = performance.now();
        let stdout = '';
        let stderr = '';

        const child = spawn(task.cmd, task.args, {
            cwd: rootDir,
            env: process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });

        child.on('error', (err) => {
            const elapsedMs = performance.now() - started;
            rejectTask({ task, elapsedMs, code: -1, stdout, stderr, err });
        });

        child.on('close', (code) => {
            const elapsedMs = performance.now() - started;
            if (code === 0) {
                resolveTask({ task, elapsedMs, stdout, stderr });
            } else {
                rejectTask({ task, elapsedMs, code: code ?? 1, stdout, stderr });
            }
        });
    });
}

const fmtSec = (ms) => `${(ms / 1000).toFixed(2)}s`;

const wallStart = performance.now();
console.log(`🚀 并行构建前端产物（${tasks.length} 路）：${tasks.map((t) => t.name).join(' + ')}`);

const results = await Promise.allSettled(tasks.map(runTask));
const wallMs = performance.now() - wallStart;

let hasFailure = false;
for (const res of results) {
    if (res.status === 'fulfilled') {
        const { task, elapsedMs } = res.value;
        console.log(`  ✓ ${task.label.padEnd(20)} ${fmtSec(elapsedMs)}`);
    } else {
        hasFailure = true;
        const { task, elapsedMs, code, stdout, stderr, err } = res.reason;
        console.error(`\n❌ ${task.label} 失败（exit ${code}，耗时 ${fmtSec(elapsedMs)}）`);
        if (err) console.error(err.message);
        if (stdout.trim()) console.error(`--- stdout ---\n${stdout.trim()}`);
        if (stderr.trim()) console.error(`--- stderr ---\n${stderr.trim()}`);
    }
}

if (hasFailure) {
    console.error(`\n❌ 并行构建失败（总耗时 ${fmtSec(wallMs)}）`);
    process.exit(1);
}

console.log(`✨ 前端并行构建完成（墙钟总耗时 ${fmtSec(wallMs)}）`);

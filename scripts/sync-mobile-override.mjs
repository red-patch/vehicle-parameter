#!/usr/bin/env node
/**
 * 将 src-tauri/mobile-dist/ 原子同步到本机 Tauri appDataDir/mobile-dist-override/，
 * 供正在运行的正式版 VPW.app / Dev 零 Rust 编译、零重启热加载最新移动端静态资源。
 *
 * 用法：
 *   node scripts/sync-mobile-override.mjs          同步 src-tauri/mobile-dist → mobile-dist-override
 *   node scripts/sync-mobile-override.mjs --clear  移除外部覆盖，恢复二进制内嵌版本
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_IDENTIFIER = 'com.vehicle.parameter';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDist = path.join(repoRoot, 'src-tauri', 'mobile-dist');

function resolveAppDataDir() {
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', APP_IDENTIFIER);
    }
    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
        return path.join(appData, APP_IDENTIFIER);
    }
    const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    return path.join(xdg, APP_IDENTIFIER);
}

const appDataDir = resolveAppDataDir();
const targetDir = path.join(appDataDir, 'mobile-dist-override');
const args = process.argv.slice(2);

if (args.includes('--clear')) {
    if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        console.log(`✅ 已清除外部覆盖目录：${targetDir}`);
        console.log('   手机查看服务将立即回退使用二进制内嵌移动端版本。');
    } else {
        console.log(`ℹ️ 无外部覆盖目录（${targetDir} 不存在），已处于内嵌版本。`);
    }
    process.exit(0);
}

if (!fs.existsSync(path.join(srcDist, 'index.html'))) {
    console.error(`❌ 未找到构建产物：${path.join(srcDist, 'index.html')}`);
    console.error('   请先执行 npm run build:mobile');
    process.exit(1);
}

fs.mkdirSync(appDataDir, { recursive: true });
const stamp = Date.now();
const tmpDir = path.join(appDataDir, `.mobile-dist-override.tmp.${stamp}`);
const bakDir = path.join(appDataDir, `.mobile-dist-override.bak.${stamp}`);

try {
    fs.cpSync(srcDist, tmpDir, { recursive: true });
    if (fs.existsSync(targetDir)) {
        fs.renameSync(targetDir, bakDir);
    }
    fs.renameSync(tmpDir, targetDir);
    if (fs.existsSync(bakDir)) {
        fs.rmSync(bakDir, { recursive: true, force: true });
    }
} catch (err) {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    if (!fs.existsSync(targetDir) && fs.existsSync(bakDir)) {
        fs.renameSync(bakDir, targetDir);
    }
    console.error('❌ 同步移动端覆盖目录失败：', err instanceof Error ? err.message : err);
    process.exit(1);
}

let versionText = '?';
const versionFile = path.join(targetDir, 'version.json');
if (fs.existsSync(versionFile)) {
    try {
        const info = JSON.parse(fs.readFileSync(versionFile, 'utf-8'));
        versionText = `v${info.version} · ${info.buildId}`;
    } catch {
        // ignore parse failure
    }
}

console.log(`✅ 已热更新移动端静态资源 → ${targetDir}`);
console.log(`   当前生效版本：${versionText}（无需重编 Rust 或重启 VPW，手机刷新即刻生效）`);

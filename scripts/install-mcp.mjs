import { execFileSync } from 'node:child_process';
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const mcpEntry = resolve(rootDir, 'mcp/dist/vpw-mcp.mjs');
const skillSourceDir = resolve(rootDir, 'skills/vpw-data');

const ALL_TARGETS = ['skill', 'claude-code', 'codex', 'antigravity', 'cursor', 'alma'];

function parseArgs(argv) {
    const opts = {
        dryRun: false,
        copySkill: false,
        allowGovernance: false,
        governanceScope: 'tier1',
        agents: null,
        libraryPath: undefined,
        remoteUrl: undefined,
        remoteToken: undefined,
        help: false,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const next = () => {
            const v = argv[i + 1];
            if (!v || v.startsWith('--')) throw new Error(`参数 ${arg} 缺少取值`);
            i += 1;
            return v;
        };

        if (arg === '--dry-run') opts.dryRun = true;
        else if (arg === '--copy-skill') opts.copySkill = true;
        else if (arg === '--allow-governance') opts.allowGovernance = true;
        else if (arg === '--governance-scope') opts.governanceScope = next();
        else if (arg === '--agents') opts.agents = next().split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        else if (arg === '--library') opts.libraryPath = resolve(next());
        else if (arg === '--url') opts.remoteUrl = next();
        else if (arg === '--token') opts.remoteToken = next();
        else if (arg === '-h' || arg === '--help') opts.help = true;
        else throw new Error(`未知参数: ${arg}`);
    }
    return opts;
}

function buildMcpArgs(opts) {
    const args = [mcpEntry];
    if (opts.remoteUrl) {
        args.push('--url', opts.remoteUrl);
        if (opts.remoteToken) args.push('--token', opts.remoteToken);
    } else if (opts.libraryPath) {
        args.push('--library', opts.libraryPath);
    }
    if (opts.allowGovernance) {
        args.push('--allow-governance', '--governance-scope', opts.governanceScope || 'tier1');
    }
    return args;
}

function backupFile(filePath) {
    if (!existsSync(filePath)) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const bak = `${filePath}.bak.${ts}`;
    copyFileSync(filePath, bak);
    return bak;
}

function installSkill(home, opts) {
    const targetDir = join(home, '.agents', 'skills', 'vpw-data');
    if (opts.dryRun) {
        console.log(`[dry-run] skill -> ${targetDir} (${opts.copySkill ? 'copy' : 'symlink'} from ${skillSourceDir})`);
        return;
    }
    mkdirSync(dirname(targetDir), { recursive: true });
    if (existsSync(targetDir) || (() => { try { lstatSync(targetDir); return true; } catch { return false; } })()) {
        rmSync(targetDir, { recursive: true, force: true });
    }
    if (opts.copySkill) {
        cpSync(skillSourceDir, targetDir, { recursive: true });
        console.log(`✅ 已复制 Skill 到 ${targetDir}`);
    } else {
        symlinkSync(skillSourceDir, targetDir, 'dir');
        console.log(`✅ 已软链 Skill: ${targetDir} -> ${skillSourceDir}`);
    }
}

function mergeJsonMcpConfig(filePath, keyName, serverName, serverEntry, opts) {
    let existing = {};
    if (existsSync(filePath)) {
        try {
            existing = JSON.parse(readFileSync(filePath, 'utf8'));
        } catch (err) {
            console.log(`⚠️ 跳过 ${filePath}（JSON 解析失败: ${err instanceof Error ? err.message : String(err)}）`);
            return false;
        }
    }
    const next = {
        ...existing,
        [keyName]: {
            ...(existing[keyName] && typeof existing[keyName] === 'object' ? existing[keyName] : {}),
            [serverName]: serverEntry,
        },
    };
    if (opts.dryRun) {
        console.log(`[dry-run] 将合并写入 ${filePath} -> ${keyName}.${serverName}:`);
        console.log(JSON.stringify(serverEntry, null, 2));
        return true;
    }
    mkdirSync(dirname(filePath), { recursive: true });
    const bak = backupFile(filePath);
    writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf8');
    console.log(`✅ 已写入 ${filePath}${bak ? `（备份: ${bak}）` : ''}`);
    return true;
}

function printSnippets(mcpArgs) {
    const jsonSnippet = {
        mcpServers: {
            vpw: {
                command: 'node',
                args: mcpArgs,
            },
        },
    };
    const tomlArgs = mcpArgs.map(a => JSON.stringify(a)).join(', ');
    console.log('\n📋 通用 JSON 配置片段（Claude Code / Cursor / Antigravity / Alma）:');
    console.log(JSON.stringify(jsonSnippet, null, 2));
    console.log('\n📋 Codex (~/.codex/config.toml) 配置片段:');
    console.log(`[mcp_servers.vpw]\ncommand = "node"\nargs = [${tomlArgs}]\n`);
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        console.log(`VPW MCP & Skill 一键安装脚本

用法:
  npm run mcp:install -- [选项]

选项:
  --dry-run                  预览安装路径与配置片段，不改动任何文件
  --agents <list>            指定目标（${ALL_TARGETS.join(',')}），默认自动检测本机已存在客户端
  --library <path>           显式写入资产库路径（默认不写死，自动发现）
  --url <url> --token <tok>  配置为远程只读模式
  --allow-governance         启用受控治理写工具（仅本地模式）
  --governance-scope <scope> tier1（默认）或 tier1,tier2
  --copy-skill               复制而非软链 skills/vpw-data 到 ~/.agents/skills/vpw-data
`);
        process.exit(0);
    }

    if (!existsSync(mcpEntry)) {
        if (opts.dryRun) {
            console.log(`[dry-run] 未检测到 ${mcpEntry}，正式执行时将先运行 npm run build:mcp`);
        } else {
            console.log('未检测到构建产物，正在执行 npm run build:mcp...');
            execFileSync('npm', ['run', 'build:mcp'], { cwd: rootDir, stdio: 'inherit' });
        }
    }

    const home = homedir();
    const mcpArgs = buildMcpArgs(opts);
    const serverEntry = { command: 'node', args: mcpArgs };

    const targets = new Set(
        opts.agents ?? ALL_TARGETS.filter(t => {
            if (t === 'skill') return true;
            if (t === 'claude-code') return existsSync(join(home, '.claude.json')) || existsSync(join(home, '.claude'));
            if (t === 'codex') return existsSync(join(home, '.codex'));
            if (t === 'antigravity') return existsSync(join(home, '.gemini', 'antigravity'));
            if (t === 'cursor') return existsSync(join(home, '.cursor'));
            return false;
        }),
    );

    if (targets.has('skill')) {
        installSkill(home, opts);
    }
    if (targets.has('claude-code')) {
        mergeJsonMcpConfig(join(home, '.claude.json'), 'mcpServers', 'vpw', serverEntry, opts);
    }
    if (targets.has('cursor')) {
        mergeJsonMcpConfig(join(home, '.cursor', 'mcp.json'), 'mcpServers', 'vpw', serverEntry, opts);
    }
    if (targets.has('antigravity')) {
        const agyCfg = join(home, '.gemini', 'antigravity', 'mcp_config.json');
        if (existsSync(agyCfg) || opts.agents?.includes('antigravity')) {
            mergeJsonMcpConfig(agyCfg, 'mcpServers', 'vpw', serverEntry, opts);
        } else {
            console.log(`ℹ️ Antigravity 未检测到 ${agyCfg}，请使用下方 JSON 片段在 MCP 设置中添加。`);
        }
    }
    if (targets.has('codex')) {
        const codexCfg = join(home, '.codex', 'config.toml');
        console.log(`ℹ️ Codex 配置文件 ${codexCfg} 请按下方 TOML 片段手动合并（避免破坏既有 TOML 注释与格式）。`);
    }
    if (targets.has('alma')) {
        console.log('ℹ️ Alma 请在 MCP 设置中添加下方 JSON 片段，Skill 已可通过 ~/.agents/skills/vpw-data 读取。');
    }

    printSnippets(mcpArgs);
}

main();

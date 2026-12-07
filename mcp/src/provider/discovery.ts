import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const VPW_APP_IDENTIFIER = 'com.vehicle.parameter';

export interface DiscoveryResult {
    libraryPath: string;
    source: 'cli' | 'env' | 'app_behavior' | 'session';
    appDataDir: string;
}

/** 获取各平台下 VPW 桌面端 appDataDir */
export function resolveVpwAppDataDir(
    platform: NodeJS.Platform = process.platform,
    home: string = homedir(),
    env: NodeJS.ProcessEnv = process.env,
): string {
    if (platform === 'darwin') {
        return join(home, 'Library', 'Application Support', VPW_APP_IDENTIFIER);
    }
    if (platform === 'win32') {
        const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
        return join(appData, VPW_APP_IDENTIFIER);
    }
    const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
    return join(configHome, VPW_APP_IDENTIFIER);
}

function isExistingDir(dirPath: string | undefined | null): dirPath is string {
    if (!dirPath || !dirPath.trim()) return false;
    try {
        return existsSync(dirPath) && statSync(dirPath).isDirectory();
    } catch {
        return false;
    }
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
    try {
        if (!existsSync(filePath)) return null;
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/**
 * 解析资产库路径优先级：
 * 1. --library CLI 显式指定
 * 2. VPW_LIBRARY_PATH 环境变量
 * 3. appDataDir/app_behavior.json -> lastLibraryPath
 * 4. appDataDir/session.json -> assetLibraryPath
 */
export function discoverLibraryPath(options: {
    cliLibraryPath?: string;
    env?: NodeJS.ProcessEnv;
    appDataDir?: string;
} = {}): DiscoveryResult {
    const env = options.env ?? process.env;
    const appDataDir = options.appDataDir ?? resolveVpwAppDataDir(process.platform, homedir(), env);

    const explicit = options.cliLibraryPath?.trim();
    if (explicit) {
        const abs = resolve(explicit);
        if (!isExistingDir(abs)) {
            throw new Error(`指定的资产库目录不存在或不可访问: ${abs}`);
        }
        return { libraryPath: abs, source: 'cli', appDataDir };
    }

    const fromEnv = env.VPW_LIBRARY_PATH?.trim();
    if (fromEnv) {
        const abs = resolve(fromEnv);
        if (!isExistingDir(abs)) {
            throw new Error(`环境变量 VPW_LIBRARY_PATH 指向的目录不存在: ${abs}`);
        }
        return { libraryPath: abs, source: 'env', appDataDir };
    }

    const behavior = readJsonSafe(join(appDataDir, 'app_behavior.json'));
    const fromBehavior = typeof behavior?.lastLibraryPath === 'string' ? behavior.lastLibraryPath.trim() : '';
    if (fromBehavior && isExistingDir(fromBehavior)) {
        return { libraryPath: resolve(fromBehavior), source: 'app_behavior', appDataDir };
    }

    const session = readJsonSafe(join(appDataDir, 'session.json'));
    const fromSession = typeof session?.assetLibraryPath === 'string' ? session.assetLibraryPath.trim() : '';
    if (fromSession && isExistingDir(fromSession)) {
        return { libraryPath: resolve(fromSession), source: 'session', appDataDir };
    }

    throw new Error(
        [
            '未能自动发现 VPW 资产库目录。',
            `已检查配置目录: ${appDataDir}`,
            '请先在 VPW 桌面端打开过一次资产库，或通过 --library <路径> / VPW_LIBRARY_PATH 显式指定资产库根目录。',
        ].join('\n'),
    );
}

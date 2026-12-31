import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ADAS_SCENE_SCHEMA_VERSION,
  AdasSceneSchema,
  MAX_SINGLE_ASSET_BYTES,
  MAX_TOTAL_ASSETS_BYTES,
  ScenarioCategorySchema,
  getAdasSceneJsonSchema,
  isPresetScenarioId,
  isValidAssetFileName,
  isValidScenarioId,
  normalizeAssetFileName,
} from '../../../src/utils/adasScenario/schema';
import { discoverLibraryPath, resolveVpwAppDataDir } from '../provider/discovery';
import type { VpwDataProvider, VpwLabProvider } from '../provider/types';
import { GOVERNED_WRITE_ANNOTATIONS, READ_ONLY_ANNOTATIONS, errResult, okResult } from './helpers';

export const ADAS_SCENARIOS_SUBDIR = 'adas-scenarios';

export interface PresetSummaryMeta {
  id: string;
  title: string;
  category: z.infer<typeof ScenarioCategorySchema>;
  oddTags: string[];
}

const BUILTIN_PRESET_SUMMARIES: readonly PresetSummaryMeta[] = [
  {
    id: 'preset-parking-posture',
    title: '泊入姿态：垂直冲外 / 垂直冲内 / 水平',
    category: 'parking',
    oddTags: ['园区内部路', '垂直车位', '水平车位', '精准停靠'],
  },
  {
    id: 'preset-angled-cross-lane',
    title: '斜向堵路与跨车道泊入（扫掠包络冲突）',
    category: 'parking',
    oddTags: ['跨车道泊入', '斜向车位', '扫掠包络', '对向博弈'],
  },
  {
    id: 'preset-departure-fallback',
    title: '停车区无位兜底、泊出条件与 POI 三选一',
    category: 'parking',
    oddTags: ['无位兜底', '泊出发车', 'POI 决策', '步骤动画'],
  },
  {
    id: 'preset-narrow-curbside',
    title: '窄路通行净余量与靠边精度（动态阈值红线）',
    category: 'narrow_road',
    oddTags: ['窄路会车', '靠边停靠', '动态阈值', '盲区可视化'],
  },
  {
    id: 'preset-roundabout-yield',
    title: '双车道环岛：入环让行与汇入动画（长尾标杆）',
    category: 'roundabout',
    oddTags: ['公开道路', '双车道环岛', '交互让行', '步骤动画'],
  },
  {
    id: 'preset-mapping-fence-diff',
    title: '高精图倒车区规划围栏（修图前后并排对比）',
    category: 'mapping',
    oddTags: ['倒车区制图', '规划围栏', '高精图边界', '并排对比'],
  },
];

export const ADAS_SCENE_PROMPT_GUIDE = [
  'VPW Scene DSL v1 编写指南：',
  '1. 右手米制平面直角坐标系（单位 m，+X 向右，+Y 向上，headingDeg 以 +X 为 0° 逆时针递增）。',
  '2. 场景 id 必须匹配 ^[a-z0-9][a-z0-9_-]{0,63}$ 且严禁使用内置预设前缀 "preset-" 或 Windows 保留名。',
  '3. 所有 5 类图元均以 type 为判别键：roads (straight/intersection/roundabout/curve/zone)、facilities (parkingBay/poi/signal/gate/stopLine/crosswalk)、actors (ego/agent/obstacle)、trajectories (polyline/arc/bezier)、annotations (dimension/callout/conflict)。',
  '4. $expr 仅允许纯算术 +-*/() 与白名单命名空间 param.* / ego.* / metric.*，禁止函数调用与 eval。',
  '5. 写入自定义场景后，VPW 桌面端在窗口聚焦或切入「智驾场景」页时会自动检测变更并刷新。',
].join('\n');

export async function resolveMcpAdasScenariosDir(provider?: VpwDataProvider): Promise<string> {
  if (provider) {
    const info = await provider.getLibraryInfo();
    if (info.libraryPath?.trim()) {
      return join(resolve(info.libraryPath.trim()), ADAS_SCENARIOS_SUBDIR);
    }
  }
  try {
    const discovered = discoverLibraryPath();
    return join(discovered.libraryPath, ADAS_SCENARIOS_SUBDIR);
  } catch {
    return join(resolveVpwAppDataDir(), ADAS_SCENARIOS_SUBDIR);
  }
}

function assertSubPath(rootDir: string, targetPath: string): void {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(targetPath);
  const rel = relative(absRoot, absTarget);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`PATH_TRAVERSAL: 目标路径越出根目录 (${targetPath})`);
  }
}

function atomicWriteFileSync(rootDir: string, targetPath: string, data: string | Uint8Array): void {
  assertSubPath(rootDir, targetPath);
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tmpName = `.tmp.${Date.now()}.${randomBytes(4).toString('hex')}`;
  const tmpPath = join(dir, tmpName);
  assertSubPath(rootDir, tmpPath);

  try {
    writeFileSync(tmpPath, data);
    try {
      renameSync(tmpPath, targetPath);
    } catch {
      if (!existsSync(tmpPath)) {
        throw new Error(`原子写入临时文件丢失: ${tmpPath}`);
      }
      if (existsSync(targetPath)) {
        rmSync(targetPath, { force: true });
      }
      renameSync(tmpPath, targetPath);
    }
  } finally {
    try {
      if (existsSync(tmpPath)) {
        rmSync(tmpPath, { force: true });
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

function decodeAttachmentDataUrl(dataUrl: string): Buffer | null {
  const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  return buf.byteLength > 0 ? buf : null;
}

// ==================== Pure Tool Handlers (Directly Testable) ====================

export interface ListAdasScenariosArgs {
  category?: z.infer<typeof ScenarioCategorySchema>;
  oddTag?: string;
  includePresets?: boolean;
}

export function handleListAdasScenarios(scenariosDir: string, args: ListAdasScenariosArgs = {}) {
  const scenarios: Array<{
    id: string;
    title: string;
    category: string;
    oddTags: string[];
    isPreset: boolean;
    updatedAt: string | null;
    assetCount: number;
  }> = [];

  if (existsSync(scenariosDir)) {
    const entries = readdirSync(scenariosDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.tmp.')) continue;
      if (!isValidScenarioId(entry.name) || isPresetScenarioId(entry.name)) continue;

      const scenePath = join(scenariosDir, entry.name, 'scene.json');
      try {
        assertSubPath(scenariosDir, scenePath);
        if (!existsSync(scenePath)) continue;
        const parsed = AdasSceneSchema.safeParse(JSON.parse(readFileSync(scenePath, 'utf8')));
        if (!parsed.success) continue;
        const st = statSync(scenePath);
        scenarios.push({
          id: parsed.data.id,
          title: parsed.data.title,
          category: parsed.data.category,
          oddTags: parsed.data.oddTags,
          isPreset: false,
          updatedAt: st.mtime.toISOString(),
          assetCount: parsed.data.assets?.length ?? 0,
        });
      } catch {
        // Skip unreadable entries
      }
    }
  }

  if (args.includePresets) {
    for (const preset of BUILTIN_PRESET_SUMMARIES) {
      scenarios.push({
        id: preset.id,
        title: preset.title,
        category: preset.category,
        oddTags: [...preset.oddTags],
        isPreset: true,
        updatedAt: null,
        assetCount: 0,
      });
    }
  }

  const filtered = scenarios.filter((item) => {
    if (args.category && item.category !== args.category) return false;
    if (args.oddTag && !item.oddTags.includes(args.oddTag)) return false;
    return true;
  });

  return {
    scenariosDir,
    count: filtered.length,
    scenarios: filtered,
  };
}

export function handleGetAdasScenario(scenariosDir: string, id: string) {
  if (!isValidScenarioId(id)) {
    return {
      ok: false as const,
      code: 'INVALID_ID' as const,
      message: `非法场景 ID: "${id}"`,
    };
  }

  const presetMeta = BUILTIN_PRESET_SUMMARIES.find((p) => p.id === id);
  if (presetMeta) {
    return {
      ok: false as const,
      code: 'NOT_FOUND' as const,
      message: `内置预设 "${id}" 由桌面端内置提供，磁盘自定义目录中无独立 scene.json（可在桌面端另存为自定义副本后读取）`,
    };
  }

  const sceneDir = join(scenariosDir, id);
  const scenePath = join(sceneDir, 'scene.json');
  assertSubPath(scenariosDir, scenePath);
  if (!existsSync(scenePath)) {
    return {
      ok: false as const,
      code: 'NOT_FOUND' as const,
      message: `未找到场景 "${id}"`,
    };
  }

  const parsed = AdasSceneSchema.safeParse(JSON.parse(readFileSync(scenePath, 'utf8')));
  if (!parsed.success) {
    return {
      ok: false as const,
      code: 'INVALID_SCHEMA' as const,
      message: '磁盘上的 scene.json 校验失败',
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.') || '$',
        message: i.message,
      })),
    };
  }

  const assetsDir = join(sceneDir, 'assets');
  const assetFiles: string[] = [];
  if (existsSync(assetsDir)) {
    for (const entry of readdirSync(assetsDir, { withFileTypes: true })) {
      if (entry.isFile() && !entry.name.startsWith('.tmp.') && isValidAssetFileName(entry.name.toLowerCase())) {
        assetFiles.push(entry.name);
      }
    }
    assetFiles.sort();
  }

  return {
    ok: true as const,
    data: {
      scene: parsed.data,
      isPreset: false,
      assetFiles,
    },
  };
}

export function handleGetAdasSceneSchema() {
  return {
    schemaVersion: ADAS_SCENE_SCHEMA_VERSION,
    jsonSchema: getAdasSceneJsonSchema(),
    promptGuide: ADAS_SCENE_PROMPT_GUIDE,
  };
}

export interface SaveAdasScenarioAttachment {
  fileName: string;
  base64DataUrl: string;
  kind: 'ai_render' | 'real_photo' | 'system_ui';
  title: string;
}

export interface SaveAdasScenarioArgs {
  scene: unknown;
  overwrite?: boolean;
  attachments?: SaveAdasScenarioAttachment[];
}

export function handleSaveAdasScenario(scenariosDir: string, args: SaveAdasScenarioArgs) {
  if (!args.scene || typeof args.scene !== 'object' || Array.isArray(args.scene)) {
    return {
      ok: false as const,
      code: 'INVALID_SCHEMA' as const,
      message: 'scene 必须是合法的 JSON 对象',
      issues: [{ path: '$', message: 'Expected object' }],
    };
  }

  const rawScene = { ...(args.scene as Record<string, unknown>) };
  const rawId = typeof rawScene.id === 'string' ? rawScene.id : '';
  if (!isValidScenarioId(rawId)) {
    return {
      ok: false as const,
      code: 'INVALID_ID' as const,
      message: `非法场景 ID: "${rawId}"`,
    };
  }
  if (isPresetScenarioId(rawId)) {
    return {
      ok: false as const,
      code: 'PRESET_READONLY' as const,
      message: `内置预设 ID "${rawId}" 为只读，禁止通过 MCP 写入或覆盖`,
    };
  }

  // Normalize asset filenames inside scene before schema validation
  if (Array.isArray(rawScene.assets)) {
    rawScene.assets = rawScene.assets.map((item) => {
      if (item && typeof item === 'object' && 'fileName' in item && typeof item.fileName === 'string') {
        return { ...item, fileName: normalizeAssetFileName(item.fileName) };
      }
      return item;
    });
  }

  const parsed = AdasSceneSchema.safeParse(rawScene);
  if (!parsed.success) {
    return {
      ok: false as const,
      code: 'INVALID_SCHEMA' as const,
      message: '场景 DSL 未通过 Zod v4 Schema 校验',
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.') || '$',
        message: i.message,
      })),
    };
  }

  const validScene = { ...parsed.data };
  const sceneDir = join(scenariosDir, validScene.id);
  const scenePath = join(sceneDir, 'scene.json');
  assertSubPath(scenariosDir, scenePath);

  if (existsSync(scenePath) && !args.overwrite) {
    return {
      ok: false as const,
      code: 'ALREADY_EXISTS' as const,
      message: `场景 "${validScene.id}" 已存在；如需覆盖请传入 overwrite: true`,
    };
  }

  // Validate & decode attachments (R5-03: reuse MAX_SINGLE_ASSET_BYTES / MAX_TOTAL_ASSETS_BYTES)
  const decodedAttachments: Array<{
    fileName: string;
    bytes: Buffer;
    kind: SaveAdasScenarioAttachment['kind'];
    title: string;
  }> = [];
  let totalAttachmentBytes = 0;

  for (const att of args.attachments ?? []) {
    const normalizedName = normalizeAssetFileName(att.fileName);
    if (!isValidAssetFileName(normalizedName)) {
      return {
        ok: false as const,
        code: 'INVALID_FILENAME' as const,
        message: `非法附件文件名: "${att.fileName}"`,
      };
    }
    const bytes = decodeAttachmentDataUrl(att.base64DataUrl);
    if (!bytes) {
      return {
        ok: false as const,
        code: 'INVALID_SCHEMA' as const,
        message: `附件 "${att.fileName}" 不是有效的 PNG/JPEG/WebP Base64 Data URL`,
      };
    }
    if (bytes.byteLength > MAX_SINGLE_ASSET_BYTES) {
      return {
        ok: false as const,
        code: 'ASSET_TOO_LARGE' as const,
        message: `附件 "${normalizedName}" 超出 10MB 单文件上限`,
      };
    }
    totalAttachmentBytes += bytes.byteLength;
    if (totalAttachmentBytes > MAX_TOTAL_ASSETS_BYTES) {
      return {
        ok: false as const,
        code: 'ASSET_TOO_LARGE' as const,
        message: '附件总大小超出 20MB 上限',
      };
    }
    decodedAttachments.push({
      fileName: normalizedName,
      bytes,
      kind: att.kind,
      title: att.title,
    });
  }

  // Merge attachment refs into validScene.assets if not already referenced
  const existingAssetRefs = [...(validScene.assets ?? [])];
  const existingNames = new Set(existingAssetRefs.map((a) => a.fileName));
  for (const att of decodedAttachments) {
    if (!existingNames.has(att.fileName)) {
      existingAssetRefs.push({
        id: `mcp-asset-${randomBytes(3).toString('hex')}`,
        kind: att.kind,
        title: att.title,
        fileName: att.fileName,
        createdAt: new Date().toISOString(),
      });
      existingNames.add(att.fileName);
    }
  }
  if (existingAssetRefs.length > 0) {
    validScene.assets = existingAssetRefs;
  }

  // Atomic writes for attachments and scene.json
  const savedAssets: string[] = [];
  if (decodedAttachments.length > 0) {
    const assetsDir = join(sceneDir, 'assets');
    for (const att of decodedAttachments) {
      const assetPath = join(assetsDir, att.fileName);
      atomicWriteFileSync(scenariosDir, assetPath, att.bytes);
      savedAssets.push(att.fileName);
    }
  }

  atomicWriteFileSync(scenariosDir, scenePath, JSON.stringify(validScene, null, 2));

  return {
    ok: true as const,
    data: {
      savedId: validScene.id,
      scenePath,
      savedAssets,
    },
  };
}

// ==================== MCP Tool Registration ====================

export interface RegisterAdasScenarioToolsOptions {
  allowLabWrites?: boolean;
}

export function registerAdasScenarioTools(
  server: McpServer,
  provider: VpwDataProvider & Partial<VpwLabProvider>,
  options?: RegisterAdasScenarioToolsOptions,
): void {
  const allowLabWrites = options?.allowLabWrites ?? provider.mode === 'local';

  server.registerTool(
    'list_adas_scenarios',
    {
      title: '列出智驾可视化场景',
      description: '读取本地或远程 adas-scenarios 中的自定义智驾场景，可选包含 6 个内置标杆预设摘要。',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        category: ScenarioCategorySchema.optional().describe('按场景分类筛选'),
        oddTag: z.string().optional().describe('按 ODD 标签筛选'),
        includePresets: z.boolean().optional().describe('是否包含 6 个内置标杆预设摘要'),
      },
    },
    async (args) => {
      try {
        if (provider.mode === 'remote' && typeof provider.listAdasScenariosRaw === 'function') {
          const entries = await provider.listAdasScenariosRaw();
          const scenarios: Array<{
            id: string;
            title: string;
            category: string;
            oddTags: string[];
            isPreset: boolean;
            updatedAt: string | null;
            assetCount: number;
          }> = [];
          for (const entry of entries) {
            const parsed = AdasSceneSchema.safeParse(entry.scene);
            if (!parsed.success) continue;
            scenarios.push({
              id: parsed.data.id,
              title: parsed.data.title,
              category: parsed.data.category,
              oddTags: parsed.data.oddTags,
              isPreset: false,
              updatedAt: entry.updatedAt,
              assetCount: parsed.data.assets?.length ?? 0,
            });
          }
          if (args.includePresets) {
            for (const preset of BUILTIN_PRESET_SUMMARIES) {
              scenarios.push({
                id: preset.id,
                title: preset.title,
                category: preset.category,
                oddTags: [...preset.oddTags],
                isPreset: true,
                updatedAt: null,
                assetCount: 0,
              });
            }
          }
          const filtered = scenarios.filter((item) => {
            if (args.category && item.category !== args.category) return false;
            if (args.oddTag && !item.oddTags.includes(args.oddTag)) return false;
            return true;
          });
          return okResult({
            mode: 'remote',
            count: filtered.length,
            scenarios: filtered,
          });
        }
        const dir = await resolveMcpAdasScenariosDir(provider);
        return okResult(handleListAdasScenarios(dir, args));
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'get_adas_scenario',
    {
      title: '读取单个智驾场景 DSL',
      description: '按 scenario-id 读取本地或远程 adas-scenarios/<id>/scene.json 及其附件文件名列表。',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        id: z.string().describe('场景唯一 ID（匹配 ^[a-z0-9][a-z0-9_-]{0,63}$）'),
      },
    },
    async ({ id }) => {
      try {
        if (provider.mode === 'remote' && typeof provider.getAdasScenarioRaw === 'function') {
          if (!isValidScenarioId(id)) {
            return errResult(`非法场景 ID: "${id}"`, { code: 'INVALID_ID' });
          }
          if (isPresetScenarioId(id)) {
            return errResult(`内置预设 "${id}" 由桌面端内置提供，远程自定义目录中无独立 scene.json`, {
              code: 'NOT_FOUND',
            });
          }
          const found = await provider.getAdasScenarioRaw(id);
          if (!found) {
            return errResult(`未找到场景 "${id}"`, { code: 'NOT_FOUND' });
          }
          const parsed = AdasSceneSchema.safeParse(found.scene);
          if (!parsed.success) {
            return errResult('远程 scene.json 校验失败', {
              code: 'INVALID_SCHEMA',
              issues: parsed.error.issues.map((i) => ({
                path: i.path.join('.') || '$',
                message: i.message,
              })),
            });
          }
          return okResult({
            scene: parsed.data,
            isPreset: false,
            assetFiles: found.assetFiles,
          });
        }
        const dir = await resolveMcpAdasScenariosDir(provider);
        const res = handleGetAdasScenario(dir, id);
        if (!res.ok) {
          return errResult(res.message, { code: res.code, ...('issues' in res ? { issues: res.issues } : {}) });
        }
        return okResult(res.data);
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'get_adas_scene_schema',
    {
      title: '获取 Scene DSL v1 JSON Schema',
      description: '返回由 Zod v4 原生导出的 Scene DSL v1 JSON Schema 与编写提示词指南，便于 Agent 生成合规智驾场景。',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {},
    },
    async () => okResult(handleGetAdasSceneSchema()),
  );

  server.registerTool(
    'save_adas_scenario',
    {
      title: '保存智驾场景 DSL 与附件',
      description: '校验并原子写入自定义智驾场景（本地支持附带图片；远程需启用 --allow-lab-writes 且仅支持 scene.json，遵循 ADR-0007），内置 preset-* ID 只读拦截。',
      annotations: GOVERNED_WRITE_ANNOTATIONS,
      inputSchema: {
        scene: z.unknown().describe('符合 Scene DSL v1 的完整场景对象'),
        overwrite: z.boolean().optional().describe('场景已存在时是否允许覆盖（默认 false）'),
        expectedUpdatedAt: z.string().optional().describe('远程写入可选乐观锁时间戳'),
        attachments: z
          .array(
            z.object({
              fileName: z.string(),
              base64DataUrl: z.string(),
              kind: z.enum(['ai_render', 'real_photo', 'system_ui']),
              title: z.string(),
            }),
          )
          .optional()
          .describe('可选随场景落盘的 PNG/JPEG/WebP 附件（仅本地模式；单文件 ≤10MB，总计 ≤20MB）'),
      },
    },
    async (args) => {
      if (provider.mode === 'remote') {
        if (!allowLabWrites || typeof provider.saveAdasScenarioRaw !== 'function') {
          return errResult('远程模式当前未启用实验室写入，请使用 --allow-lab-writes 启动（ADR-0007）', {
            code: 'REMOTE_READONLY',
          });
        }
        if (args.attachments && args.attachments.length > 0) {
          return errResult('远程 ADR-0007 接口当前仅支持同步 scene.json，暂不支持上传图片附件', {
            code: 'REMOTE_ATTACHMENTS_UNSUPPORTED',
          });
        }
        if (!args.scene || typeof args.scene !== 'object' || Array.isArray(args.scene)) {
          return errResult('scene 必须是合法的 JSON 对象', { code: 'INVALID_SCHEMA' });
        }
        const rawScene = { ...(args.scene as Record<string, unknown>) };
        const rawId = typeof rawScene.id === 'string' ? rawScene.id : '';
        if (!isValidScenarioId(rawId)) {
          return errResult(`非法场景 ID: "${rawId}"`, { code: 'INVALID_ID' });
        }
        if (isPresetScenarioId(rawId)) {
          return errResult(`内置预设 ID "${rawId}" 为只读，禁止通过 MCP 写入或覆盖`, {
            code: 'PRESET_READONLY',
          });
        }
        const parsed = AdasSceneSchema.safeParse(rawScene);
        if (!parsed.success) {
          return errResult('场景 DSL 未通过 Zod v4 Schema 校验', {
            code: 'INVALID_SCHEMA',
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join('.') || '$',
              message: i.message,
            })),
          });
        }
        try {
          const existing = typeof provider.getAdasScenarioRaw === 'function'
            ? await provider.getAdasScenarioRaw(parsed.data.id)
            : null;
          if (existing && !args.overwrite) {
            return errResult(`场景 "${parsed.data.id}" 已存在；如需覆盖请传入 overwrite: true`, {
              code: 'ALREADY_EXISTS',
            });
          }
          const expectedUpdatedAt = args.expectedUpdatedAt
            ?? (typeof existing?.scene?.updatedAt === 'string' ? existing.scene.updatedAt : undefined);
          const saved = await provider.saveAdasScenarioRaw(
            parsed.data.id,
            parsed.data as unknown as Record<string, unknown>,
            { expectedUpdatedAt },
          );
          return okResult({
            savedId: parsed.data.id,
            mode: 'remote',
            updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null,
            savedAssets: [],
          });
        } catch (err) {
          return errResult(err instanceof Error ? err.message : String(err));
        }
      }

      if (!allowLabWrites) {
        return errResult('当前 MCP 实例已禁用实验室写能力（--no-lab-writes）', {
          code: 'LAB_WRITES_DISABLED',
        });
      }
      try {
        const dir = await resolveMcpAdasScenariosDir(provider);
        const res = handleSaveAdasScenario(dir, args);
        if (!res.ok) {
          return errResult(res.message, {
            code: res.code,
            ...('issues' in res ? { issues: res.issues } : {}),
          });
        }
        return okResult(res.data);
      } catch (err) {
        return errResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  if (allowLabWrites) {
    server.registerTool(
      'delete_adas_scenario',
      {
        title: '软删除智驾场景',
        description: '将指定自定义智驾场景移入 adas-scenarios/.trash/ 目录（软删除），拦截内置 preset-* ID。',
        annotations: GOVERNED_WRITE_ANNOTATIONS,
        inputSchema: {
          id: z.string().describe('待删除的自定义场景 ID'),
        },
      },
      async ({ id }) => {
        if (isPresetScenarioId(id)) {
          return errResult(`内置预设 ID "${id}" 为只读，禁止删除`, { code: 'PRESET_READONLY' });
        }
        if (!isValidScenarioId(id)) {
          return errResult(`非法场景 ID: "${id}"`, { code: 'INVALID_ID' });
        }
        try {
          if (typeof provider.deleteAdasScenarioRaw !== 'function') {
            return errResult('当前 Provider 未实现 deleteAdasScenarioRaw');
          }
          const res = await provider.deleteAdasScenarioRaw(id);
          return okResult({
            ok: res.ok,
            deleted: res.deleted,
            id,
            note: res.deleted ? '已移入 .trash/ 软删除目录' : '目标场景不存在或已被删除',
          });
        } catch (err) {
          return errResult(err instanceof Error ? err.message : String(err));
        }
      },
    );
  }
}

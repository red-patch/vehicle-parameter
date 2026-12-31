import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    buildCompareReportHtml,
    buildCargoOrthoSvg,
    buildSingleSchemeReportHtml,
    buildStandaloneInteractiveHtml,
} from '../../../src/utils/cargoBox/exports';
import {
    BUILTIN_CARGO_TEMPLATES,
    instantiateSchemeFromTemplate,
} from '../../../src/utils/cargoBox/templates';
import {
    CARGO_BOX_SCHEMA_VERSION,
    type CargoProject,
    type CargoScheme,
    type CargoViewMode,
    type EnvObject,
} from '../../../src/utils/cargoBox/types';
import {
    appendAutoVersionSnapshot,
    applySchemePatch,
    evaluateCargoSchemeSummary,
    summarizeCargoScheme,
    type BoxPatchSpec,
    type DoorSpec,
    type MemberSpec,
    type SchemePatchPayload,
} from '../domain/cargoSemantic';
import {
    isSafeLabId,
    type VpwDataProvider,
    type VpwLabProvider,
} from '../provider/types';
import { GOVERNED_WRITE_ANNOTATIONS, READ_ONLY_ANNOTATIONS, errResult, okResult } from './helpers';

const AxisTriplePartialSchema = z.object({
    length: z.number().positive().optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
});

const WallThicknessPartialSchema = z.object({
    front: z.number().min(0).optional(),
    rear: z.number().min(0).optional(),
    left: z.number().min(0).optional(),
    right: z.number().min(0).optional(),
    floor: z.number().min(0).optional(),
    roof: z.number().min(0).optional(),
});

const BoxPatchZodSchema = z.object({
    driveMode: z.enum(['inner', 'outer', 'measured']).optional().describe('尺寸驱动模式'),
    inner: AxisTriplePartialSchema.optional().describe('主体内尺寸（mm）'),
    outer: AxisTriplePartialSchema.optional().describe('外尺寸（mm）'),
    measuredInner: AxisTriplePartialSchema.optional().describe('实测内尺寸（mm）'),
    measuredOuter: AxisTriplePartialSchema.optional().describe('实测外尺寸（mm）'),
    modelingBasis: z.object({
        x: z.enum(['inner', 'outer']).optional(),
        y: z.enum(['inner', 'outer']).optional(),
        z: z.enum(['inner', 'outer']).optional(),
    }).optional(),
    uniformThicknessMm: z.number().min(0).optional().describe('统一设置六面壁厚（mm）'),
    thickness: WallThicknessPartialSchema.optional().describe('按面覆盖壁厚（mm）'),
    floorHeightMm: z.number().min(0).optional().describe('内地板离地高度（mm）'),
    compartments: z.array(z.object({
        id: z.string(),
        label: z.string(),
        xStartMm: z.number(),
        xEndMm: z.number(),
    })).optional(),
});

const DoorSpecZodSchema = z.object({
    id: z.string().optional(),
    code: z.string().optional(),
    label: z.string().optional(),
    face: z.enum(['left', 'right', 'rear', 'front', 'roof']),
    doorType: z.enum([
        'swing_single',
        'swing_double',
        'sliding',
        'roller',
        'flip_up',
        'drop_down',
        'gullwing',
    ]),
    hAnchor: z.enum(['front', 'rear', 'left', 'right', 'center', 'outer_front', 'outer_rear', 'outer_left', 'outer_right']).optional(),
    hOffsetMm: z.number().optional(),
    vAnchor: z.enum(['floor', 'roof', 'center', 'outer_bottom', 'outer_top']).optional(),
    vOffsetMm: z.number().optional(),
    widthMm: z.number().positive().optional(),
    heightMm: z.number().positive().optional(),
    frame: z.object({
        leftMm: z.number().min(0).optional(),
        rightMm: z.number().min(0).optional(),
        topMm: z.number().min(0).optional(),
        bottomMm: z.number().min(0).optional(),
        sillHeightMm: z.number().min(-200).max(200).optional().describe('门沿/门槛相对货台高度（mm）；负值为门沿下沉（不扣净高），正值为上凸门槛'),
        innerProtrusionMm: z.number().min(0).optional(),
    }).optional(),
    leafThicknessMm: z.number().positive().optional(),
    hingeSide: z.enum(['front', 'rear', 'left', 'right', 'top', 'bottom']).optional(),
    hingeOffsetMm: z.number().optional(),
    openDirection: z.enum(['outward', 'inward']).optional(),
    maxOpenAngleDeg: z.number().min(0).optional(),
    maxTravelMm: z.number().min(0).optional(),
    roofParticipationMm: z.number().min(0).optional(),
    gullwingHingeAtOuterRoof: z.boolean().optional(),
    slideDirection: z.union([z.literal(1), z.literal(-1)]).optional(),
    rollerHousing: z.object({
        type: z.enum(['internal_top', 'external_top']),
        depthMm: z.number().positive(),
        heightMm: z.number().positive(),
    }).optional(),
    openRatio: z.number().min(0).max(1).optional(),
    groupId: z.string().optional(),
    unfoldRef: z.enum(['inner', 'outer']).optional(),
    minEdgeMarginMm: z.number().min(0).optional(),
    hidden: z.boolean().optional(),
});

const MemberSpecZodSchema = z.object({
    id: z.string().optional(),
    label: z.string().optional(),
    kind: z.enum([
        'cargo_rail',
        'bumper_strip',
        'rib',
        'pillar',
        'wheel_arch',
        'front_bump',
        'roof_beam',
        'evaporator',
        'frame_protrusion',
        'raised_floor',
        'partition',
        'custom_box',
        'sloped_prism',
    ]),
    side: z.enum(['left', 'right', 'both', 'center', 'free']).optional(),
    xBinding: z.enum(['fixed', 'full_length', 'flush_front', 'flush_rear']).optional(),
    xStartMm: z.number().optional(),
    xEndMm: z.number().optional(),
    yStartMm: z.number().optional(),
    yEndMm: z.number().optional(),
    depthMm: z.number().positive().optional(),
    zBottomMm: z.number().optional(),
    heightMm: z.number().positive().optional(),
    count: z.number().int().positive().optional(),
    verticalGapMm: z.number().min(0).optional(),
    isIrregular: z.boolean().optional(),
    slopeCutMm: z.number().min(0).optional(),
    hidden: z.boolean().optional(),
});

const EnvObjectZodSchema = z.object({
    id: z.string(),
    label: z.string(),
    kind: z.enum([
        'person',
        'pallet',
        'cage',
        'carton',
        'shelf',
        'box',
        'wall',
        'neighbor_vehicle',
        'dock_edge',
        'ceiling_limit',
    ]),
    xMm: z.number(),
    yMm: z.number(),
    zMm: z.number(),
    lengthMm: z.number().positive(),
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    isObstacle: z.boolean(),
    hidden: z.boolean().optional(),
});

const DRAWING_VIEW_ENUM = z.enum([
    'summary',
    'right',
    'left',
    'rear',
    'front',
    'top',
    'unfold',
    'section_x',
    'section_y',
    'section_z',
]);

function assertLabProvider(provider: VpwDataProvider & Partial<VpwLabProvider>): VpwLabProvider {
    if (
        typeof provider.loadCargoWorkspace !== 'function'
        || typeof provider.saveCargoProject !== 'function'
        || typeof provider.saveCargoScheme !== 'function'
        || typeof provider.deleteCargoScheme !== 'function'
    ) {
        throw new Error('当前 Provider 未实现货箱工作区读写接口（VpwLabProvider）');
    }
    return provider as VpwLabProvider;
}

function writeTextFileAtomic(outputPath: string, content: string): { outputPath: string; bytes: number } {
    const absPath = resolve(outputPath);
    if (absPath.includes('\0')) {
        throw new Error('非法输出文件路径');
    }
    const dir = dirname(absPath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${absPath}.tmp.${process.pid}.${randomBytes(3).toString('hex')}`;
    writeFileSync(tmp, content, 'utf8');
    try {
        renameSync(tmp, absPath);
    } catch (err) {
        if (existsSync(tmp)) {
            try {
                unlinkSync(tmp);
            } catch {
                // ignore
            }
        }
        throw err;
    }
    return {
        outputPath: absPath,
        bytes: Buffer.byteLength(content, 'utf8'),
    };
}

function parseSvgSize(svg: string): { width: number | null; height: number | null } {
    const m = svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
    if (!m) return { width: null, height: null };
    return { width: Number(m[1]), height: Number(m[2]) };
}

async function resolveSchemeFromWorkspace(
    lab: VpwLabProvider,
    schemeId: string,
    projectId?: string,
): Promise<{
    projects: CargoProject[];
    schemes: CargoScheme[];
    scheme: CargoScheme | null;
    project: CargoProject | null;
    ambiguous?: Array<{ projectId: string; schemeId: string; name: string }>;
}> {
    const ws = await lab.loadCargoWorkspace();
    const matches = ws.schemes.filter(
        s => s.id === schemeId && (!projectId || s.projectId === projectId),
    );
    if (matches.length === 0) {
        return { projects: ws.projects, schemes: ws.schemes, scheme: null, project: null };
    }
    if (matches.length > 1) {
        return {
            projects: ws.projects,
            schemes: ws.schemes,
            scheme: null,
            project: null,
            ambiguous: matches.map(m => ({ projectId: m.projectId, schemeId: m.id, name: m.name })),
        };
    }
    const scheme = matches[0];
    const project = ws.projects.find(p => p.id === scheme.projectId) ?? null;
    return { projects: ws.projects, schemes: ws.schemes, scheme, project };
}

export interface RegisterCargoBoxToolsOptions {
    allowLabWrites: boolean;
}

export function registerCargoBoxTools(
    server: McpServer,
    provider: VpwDataProvider & Partial<VpwLabProvider>,
    options: RegisterCargoBoxToolsOptions,
): void {
    // 1. 内置模板清单（零磁盘 IO）
    server.registerTool(
        'vpw_cargo_list_templates',
        {
            title: '列出货箱内置模板',
            description: '返回 8 套内置货箱模板（空白、尾对开、双小飞翼+管货槽、整翼、上掀下翻、多格取货门等）的 ID 与规格概要。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {},
        },
        async () => okResult({
            count: BUILTIN_CARGO_TEMPLATES.length,
            templates: BUILTIN_CARGO_TEMPLATES.map(t => ({
                id: t.id,
                name: t.name,
                description: t.description,
                innerMm: t.box.innerInput,
                doorCount: t.doors.length,
                doors: t.doors.map(d => ({ code: d.code, label: d.label, face: d.face, doorType: d.doorType })),
                memberCount: t.members.length,
                targetVolumeM3: t.measurement?.targetVolumeM3 ?? null,
            })),
        }),
    );

    // 2. 项目与方案列表
    server.registerTool(
        'vpw_cargo_list_projects',
        {
            title: '列出货箱项目与方案',
            description: '读取本地或远程货箱设计工作区中的项目与方案精简摘要（支持按 projectId 或关键词筛选）。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
                projectId: z.string().optional().describe('只返回指定项目下的方案'),
                query: z.string().optional().describe('按项目名或方案名关键词模糊筛选'),
            },
        },
        async ({ projectId, query }) => {
            try {
                const lab = assertLabProvider(provider);
                const ws = await lab.loadCargoWorkspace();
                const q = query?.trim().toLowerCase();
                const projects = ws.projects.filter(p => {
                    if (projectId && p.id !== projectId) return false;
                    if (!q) return true;
                    return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
                });
                const schemes = ws.schemes
                    .filter(s => {
                        if (projectId && s.projectId !== projectId) return false;
                        if (!q) return true;
                        return (
                            s.name.toLowerCase().includes(q)
                            || s.id.toLowerCase().includes(q)
                            || (s.sourceNote || '').toLowerCase().includes(q)
                        );
                    })
                    .map(summarizeCargoScheme);
                return okResult({
                    mode: provider.mode,
                    projectCount: projects.length,
                    schemeCount: schemes.length,
                    projects: projects.map(p => ({
                        id: p.id,
                        name: p.name,
                        description: p.description,
                        updatedAt: p.updatedAt,
                        schemeIds: p.schemeIds,
                    })),
                    schemes,
                });
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 3. 读取单个方案
    server.registerTool(
        'vpw_cargo_get_scheme',
        {
            title: '读取单个货箱方案',
            description: '按 schemeId（可选 projectId）读取货箱方案摘要与工程体检结果；需要底层 JSON 时传 includeFullJson=true。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
                schemeId: z.string().describe('方案 ID'),
                projectId: z.string().optional().describe('所属项目 ID（跨项目重名时必填）'),
                includeEvaluation: z.boolean().optional().describe('是否附带容积/净口/碰撞体检（默认 true）'),
                includeFullJson: z.boolean().optional().describe('是否返回完整底层 CargoScheme JSON（默认 false）'),
            },
        },
        async ({ schemeId, projectId, includeEvaluation, includeFullJson }) => {
            try {
                const lab = assertLabProvider(provider);
                const resolved = await resolveSchemeFromWorkspace(lab, schemeId, projectId);
                if (resolved.ambiguous) {
                    return errResult(`存在多个同名方案 "${schemeId}"，请指定 projectId`, {
                        candidates: resolved.ambiguous,
                    });
                }
                if (!resolved.scheme) {
                    return errResult(`未找到货箱方案 "${schemeId}"${projectId ? `（项目 ${projectId}）` : ''}`);
                }
                const payload: Record<string, unknown> = {
                    summary: summarizeCargoScheme(resolved.scheme),
                };
                if (includeEvaluation !== false) {
                    payload.evaluation = evaluateCargoSchemeSummary(resolved.scheme);
                }
                if (includeFullJson) {
                    payload.scheme = resolved.scheme;
                }
                return okResult(payload);
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 4. 纯计算体检（不落盘）
    server.registerTool(
        'vpw_cargo_evaluate',
        {
            title: '货箱方案工程体检（不落盘）',
            description: '对已有方案（可选叠加临时 patch）或基于模板的假设方案执行纯计算体检：几何校验、6 口径容积、最大内接长方体、门洞净口、开门碰撞扫描。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
                schemeId: z.string().optional().describe('已有方案 ID'),
                projectId: z.string().optional(),
                templateId: z.string().optional().describe('不传 schemeId 时使用的内置模板 ID（默认 tpl-blank）'),
                patch: z.object({
                    name: z.string().optional(),
                    targetVolumeM3: z.number().nullable().optional(),
                    box: BoxPatchZodSchema.optional(),
                    upsertDoors: z.array(DoorSpecZodSchema).optional(),
                    removeDoorIds: z.array(z.string()).optional(),
                    replaceDoors: z.array(DoorSpecZodSchema).optional(),
                    upsertMembers: z.array(MemberSpecZodSchema).optional(),
                    removeMemberIds: z.array(z.string()).optional(),
                    replaceMembers: z.array(MemberSpecZodSchema).optional(),
                    upsertEnvObjects: z.array(EnvObjectZodSchema).optional(),
                    removeEnvObjectIds: z.array(z.string()).optional(),
                }).optional().describe('可选叠加的高层试算改动（不修改原方案）'),
                angleStepDeg: z.number().min(2).max(30).optional().describe('碰撞扫描角度步长（默认 10°）'),
                includeCuboid: z.boolean().optional().describe('是否计算最大内接长方体（默认 true）'),
            },
        },
        async (args) => {
            try {
                let scheme: CargoScheme;
                if (args.schemeId) {
                    const lab = assertLabProvider(provider);
                    const resolved = await resolveSchemeFromWorkspace(lab, args.schemeId, args.projectId);
                    if (resolved.ambiguous) {
                        return errResult(`存在多个同名方案 "${args.schemeId}"，请指定 projectId`, {
                            candidates: resolved.ambiguous,
                        });
                    }
                    if (!resolved.scheme) {
                        return errResult(`未找到货箱方案 "${args.schemeId}"`);
                    }
                    scheme = resolved.scheme;
                } else {
                    const tplId = args.templateId ?? 'tpl-blank';
                    const tpl = BUILTIN_CARGO_TEMPLATES.find(t => t.id === tplId);
                    if (!tpl) {
                        return errResult(`未找到内置模板 "${tplId}"`);
                    }
                    scheme = instantiateSchemeFromTemplate(tpl, 'dry-run', tpl.name, 'dry-run');
                }
                if (args.patch) {
                    scheme = applySchemePatch(scheme, args.patch as SchemePatchPayload);
                }
                return okResult({
                    dryRun: true,
                    summary: summarizeCargoScheme(scheme),
                    evaluation: evaluateCargoSchemeSummary(scheme, {
                        angleStepDeg: args.angleStepDeg,
                        includeCuboid: args.includeCuboid,
                    }),
                });
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 5. 直接渲染矢量 SVG 工程图
    server.registerTool(
        'vpw_cargo_render_drawing',
        {
            title: '导出货箱矢量 SVG 工程图',
            description: '复用 VPW 纯 TS 渲染器生成与桌面端同源的矢量 SVG（summary 总图含三剖面与门洞表，或正投影/展开/单剖面）；传 outputPath 直接落盘避免撑爆上下文。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
                schemeId: z.string().optional().describe('已有方案 ID'),
                projectId: z.string().optional(),
                templateId: z.string().optional().describe('不传 schemeId 时使用的内置模板 ID'),
                view: DRAWING_VIEW_ENUM.optional().describe('图纸视图（默认 summary 总图）'),
                style: z.enum(['realistic', 'drawing']).optional().describe('出图风格（默认 drawing 工程线条）'),
                preset: z.enum(['clean', 'basic', 'detailed', 'custom']).optional().describe('标注详细度（默认 detailed）'),
                isDark: z.boolean().optional().describe('是否暗色底（默认 false 亮色打印底）'),
                slicePositionMm: z.number().optional().describe('单剖面视图的剖切位置（mm）'),
                showChassis: z.boolean().optional().describe('正投影是否叠显底盘（默认跟随方案配置）'),
                outputPath: z.string().optional().describe('若提供则直接原子写入本地 SVG 文件'),
                includeSvg: z.boolean().optional().describe('在返回 JSON 中包含完整 SVG 文本（未传 outputPath 时默认 true，传 outputPath 时默认 false）'),
            },
        },
        async (args) => {
            try {
                let scheme: CargoScheme;
                if (args.schemeId) {
                    const lab = assertLabProvider(provider);
                    const resolved = await resolveSchemeFromWorkspace(lab, args.schemeId, args.projectId);
                    if (resolved.ambiguous) {
                        return errResult(`存在多个同名方案 "${args.schemeId}"，请指定 projectId`, {
                            candidates: resolved.ambiguous,
                        });
                    }
                    if (!resolved.scheme) {
                        return errResult(`未找到货箱方案 "${args.schemeId}"`);
                    }
                    scheme = resolved.scheme;
                } else {
                    const tplId = args.templateId ?? 'tpl-sample-dual-wing';
                    const tpl = BUILTIN_CARGO_TEMPLATES.find(t => t.id === tplId);
                    if (!tpl) return errResult(`未找到内置模板 "${tplId}"`);
                    scheme = instantiateSchemeFromTemplate(tpl, 'preview', tpl.name, 'preview');
                }

                const view: Exclude<CargoViewMode, '3d'> = args.view ?? 'summary';
                const axis = view === 'section_x' ? 'x' : view === 'section_y' ? 'y' : view === 'section_z' ? 'z' : null;
                const svg = buildCargoOrthoSvg(scheme, view, {
                    isDark: args.isDark ?? false,
                    preset: args.preset ?? 'detailed',
                    style: args.style ?? 'drawing',
                    showChassis: args.showChassis ?? scheme.chassisPreview.enabled,
                    slice: axis && args.slicePositionMm !== undefined
                        ? { axis, positionMm: args.slicePositionMm }
                        : undefined,
                });
                const dims = parseSvgSize(svg);
                const svgBytes = Buffer.byteLength(svg, 'utf8');
                const result: Record<string, unknown> = {
                    schemeId: scheme.id,
                    schemeName: scheme.name,
                    view,
                    width: dims.width,
                    height: dims.height,
                    svgBytes,
                };
                if (args.outputPath) {
                    const saved = writeTextFileAtomic(args.outputPath, svg);
                    result.outputPath = saved.outputPath;
                    if (args.includeSvg) result.svg = svg;
                } else if (args.includeSvg !== false) {
                    result.svg = svg;
                }
                return okResult(result);
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 6. 导出 HTML 报告 / 对比报告 / 离线 3D HTML
    server.registerTool(
        'vpw_cargo_export_report',
        {
            title: '导出货箱 HTML 报告或离线 3D 页面',
            description: '生成单方案打印级 HTML 报告（single_html）、多方案对比 HTML（compare_html）或单文件可拖拽旋转离线 3D HTML（interactive_3d_html）。',
            annotations: READ_ONLY_ANNOTATIONS,
            inputSchema: {
                format: z.enum(['single_html', 'compare_html', 'interactive_3d_html']),
                schemeIds: z.array(z.string()).min(1).describe('目标方案 ID 列表（single_html 取首个）'),
                projectId: z.string().optional(),
                syncOpenRatio: z.number().min(0).max(1).optional().describe('对比报告同步门扇开度（0~1）'),
                outputPath: z.string().optional().describe('若提供则直接原子写入本地 HTML 文件'),
                includeHtml: z.boolean().optional().describe('是否在返回中包含 HTML 原文（未传 outputPath 时默认 true）'),
            },
        },
        async (args) => {
            try {
                const lab = assertLabProvider(provider);
                const ws = await lab.loadCargoWorkspace();
                const picked: CargoScheme[] = [];
                for (const id of args.schemeIds) {
                    const hit = ws.schemes.find(s => s.id === id && (!args.projectId || s.projectId === args.projectId));
                    if (!hit) {
                        return errResult(`未找到货箱方案 "${id}"${args.projectId ? `（项目 ${args.projectId}）` : ''}`);
                    }
                    picked.push(hit);
                }

                const html = args.format === 'single_html'
                    ? buildSingleSchemeReportHtml(picked[0])
                    : args.format === 'compare_html'
                        ? buildCompareReportHtml(picked, args.syncOpenRatio ?? 0)
                        : buildStandaloneInteractiveHtml(picked);

                const result: Record<string, unknown> = {
                    format: args.format,
                    schemeIds: picked.map(s => s.id),
                    htmlBytes: Buffer.byteLength(html, 'utf8'),
                };
                if (args.outputPath) {
                    const saved = writeTextFileAtomic(args.outputPath, html);
                    result.outputPath = saved.outputPath;
                    if (args.includeHtml) result.html = html;
                } else if (args.includeHtml !== false) {
                    result.html = html;
                }
                return okResult(result);
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    if (!options.allowLabWrites) {
        return;
    }

    // 7. 创建新货箱方案（B 类直接写回，支持 dryRun 与阻断级几何校验）
    server.registerTool(
        'vpw_cargo_create_scheme',
        {
            title: '新建货箱设计方案',
            description: '基于内置模板或已有方案克隆，叠加高层工程参数（尺寸、门洞简写、构件简写、目标容积），经几何校验与碰撞试算后写入 VPW（若 projectId 不存在将自动创建项目）。',
            annotations: GOVERNED_WRITE_ANNOTATIONS,
            inputSchema: {
                projectId: z.string().optional().describe('项目 ID（默认 proj-default，匹配 ^[a-zA-Z0-9_-]{1,64}$）'),
                projectName: z.string().optional().describe('新建项目时的显示名称'),
                schemeId: z.string().optional().describe('新方案 ID（留空自动生成）'),
                name: z.string().describe('方案名称'),
                sourceNote: z.string().optional().describe('方案备注/来源'),
                templateId: z.string().optional().describe('起始内置模板 ID（默认 tpl-blank）'),
                cloneFromSchemeId: z.string().optional().describe('从已有方案克隆（优先于 templateId）'),
                targetVolumeM3: z.number().nullable().optional(),
                box: BoxPatchZodSchema.optional(),
                doors: z.array(DoorSpecZodSchema).optional().describe('覆盖/设定门洞列表（高层简写）'),
                members: z.array(MemberSpecZodSchema).optional().describe('覆盖/设定内部构件列表（高层简写）'),
                envObjects: z.array(EnvObjectZodSchema).optional(),
                dryRun: z.boolean().optional().describe('仅试算体检不落盘（默认 false）'),
                allowInvalidDraft: z.boolean().optional().describe('存在阻断级几何错误时是否仍允许保存草稿（默认 false）'),
            },
        },
        async (args) => {
            try {
                const lab = assertLabProvider(provider);
                const projectId = (args.projectId?.trim() || 'proj-default');
                if (!isSafeLabId(projectId)) {
                    return errResult(`非法项目 ID: "${projectId}"（仅允许字母/数字/-/_，长度 1~64，且不能以 preset- 开头）`);
                }
                const schemeId = args.schemeId?.trim()
                    || `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
                if (!isSafeLabId(schemeId)) {
                    return errResult(`非法方案 ID: "${schemeId}"（仅允许字母/数字/-/_，长度 1~64，且不能以 preset- 开头）`);
                }

                const ws = await lab.loadCargoWorkspace();
                let baseScheme: CargoScheme;
                if (args.cloneFromSchemeId) {
                    const src = ws.schemes.find(s => s.id === args.cloneFromSchemeId);
                    if (!src) return errResult(`未找到待克隆方案 "${args.cloneFromSchemeId}"`);
                    const now = new Date().toISOString();
                    baseScheme = {
                        ...structuredClone(src),
                        id: schemeId,
                        projectId,
                        name: args.name.trim(),
                        sourceNote: args.sourceNote ?? `克隆自 ${src.name}`,
                        createdAt: now,
                        updatedAt: now,
                        versions: [],
                    };
                } else {
                    const tplId = args.templateId ?? 'tpl-blank';
                    const tpl = BUILTIN_CARGO_TEMPLATES.find(t => t.id === tplId);
                    if (!tpl) return errResult(`未找到内置模板 "${tplId}"`);
                    baseScheme = instantiateSchemeFromTemplate(tpl, projectId, args.name.trim(), schemeId);
                    if (args.sourceNote !== undefined) baseScheme.sourceNote = args.sourceNote;
                }

                const patch: SchemePatchPayload = {
                    name: args.name.trim(),
                    sourceNote: args.sourceNote,
                    targetVolumeM3: args.targetVolumeM3,
                    box: args.box as BoxPatchSpec | undefined,
                    replaceDoors: args.doors as DoorSpec[] | undefined,
                    replaceMembers: args.members as MemberSpec[] | undefined,
                    upsertEnvObjects: args.envObjects as EnvObject[] | undefined,
                };
                const nextScheme = applySchemePatch(baseScheme, patch);
                const evaluation = evaluateCargoSchemeSummary(nextScheme);

                if (evaluation.validation.errorCount > 0 && !args.allowInvalidDraft) {
                    return errResult('货箱方案存在阻断级几何错误，已拦截保存（请修正参数或传入 allowInvalidDraft: true）', {
                        validation: evaluation.validation,
                    });
                }

                if (args.dryRun) {
                    return okResult({
                        saved: false,
                        dryRun: true,
                        summary: summarizeCargoScheme(nextScheme),
                        evaluation,
                    });
                }

                const existingProject = ws.projects.find(p => p.id === projectId);
                const now = new Date().toISOString();
                if (!existingProject) {
                    const newProj: CargoProject = {
                        schemaVersion: CARGO_BOX_SCHEMA_VERSION,
                        id: projectId,
                        name: args.projectName?.trim() || (projectId === 'proj-default' ? '默认项目' : projectId),
                        description: '由 MCP 创建',
                        createdAt: now,
                        updatedAt: now,
                        schemeIds: [schemeId],
                    };
                    await lab.saveCargoProject(newProj);
                } else if (!existingProject.schemeIds.includes(schemeId)) {
                    await lab.saveCargoProject(
                        {
                            ...existingProject,
                            schemeIds: [schemeId, ...existingProject.schemeIds],
                        },
                        { expectedUpdatedAt: existingProject.updatedAt },
                    );
                }

                const saved = await lab.saveCargoScheme(nextScheme);
                return okResult({
                    saved: true,
                    projectId: saved.projectId,
                    schemeId: saved.id,
                    updatedAt: saved.updatedAt,
                    summary: summarizeCargoScheme(saved),
                    evaluation,
                });
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 8. 增量修改方案（自动存版本快照 + 乐观锁）
    server.registerTool(
        'vpw_cargo_patch_scheme',
        {
            title: '增量调整货箱方案',
            description: '对已有货箱方案做语义化增量调参（箱体尺寸、新增/修改/删除门洞与构件、目标容积等）。写入前自动保存旧版快照到 versions（保留最近 20 条），并携带乐观锁防止覆盖桌面端刚修改的版本。',
            annotations: GOVERNED_WRITE_ANNOTATIONS,
            inputSchema: {
                schemeId: z.string().describe('目标方案 ID'),
                projectId: z.string().optional(),
                expectedUpdatedAt: z.string().optional().describe('可选乐观锁时间戳（默认自动使用本次读取值）'),
                snapshotNote: z.string().optional().describe('自动快照说明'),
                name: z.string().optional(),
                sourceNote: z.string().optional(),
                targetVolumeM3: z.number().nullable().optional(),
                box: BoxPatchZodSchema.optional(),
                upsertDoors: z.array(DoorSpecZodSchema).optional(),
                removeDoorIds: z.array(z.string()).optional(),
                replaceDoors: z.array(DoorSpecZodSchema).optional(),
                upsertMembers: z.array(MemberSpecZodSchema).optional(),
                removeMemberIds: z.array(z.string()).optional(),
                replaceMembers: z.array(MemberSpecZodSchema).optional(),
                upsertEnvObjects: z.array(EnvObjectZodSchema).optional(),
                removeEnvObjectIds: z.array(z.string()).optional(),
                dryRun: z.boolean().optional().describe('仅试算体检不落盘（默认 false）'),
                allowInvalidDraft: z.boolean().optional(),
            },
        },
        async (args) => {
            try {
                const lab = assertLabProvider(provider);
                const resolved = await resolveSchemeFromWorkspace(lab, args.schemeId, args.projectId);
                if (resolved.ambiguous) {
                    return errResult(`存在多个同名方案 "${args.schemeId}"，请指定 projectId`, {
                        candidates: resolved.ambiguous,
                    });
                }
                if (!resolved.scheme) {
                    return errResult(`未找到货箱方案 "${args.schemeId}"`);
                }

                const prev = resolved.scheme;
                const patched = applySchemePatch(prev, {
                    name: args.name,
                    sourceNote: args.sourceNote,
                    targetVolumeM3: args.targetVolumeM3,
                    box: args.box as BoxPatchSpec | undefined,
                    upsertDoors: args.upsertDoors as DoorSpec[] | undefined,
                    removeDoorIds: args.removeDoorIds,
                    replaceDoors: args.replaceDoors as DoorSpec[] | undefined,
                    upsertMembers: args.upsertMembers as MemberSpec[] | undefined,
                    removeMemberIds: args.removeMemberIds,
                    replaceMembers: args.replaceMembers as MemberSpec[] | undefined,
                    upsertEnvObjects: args.upsertEnvObjects as EnvObject[] | undefined,
                    removeEnvObjectIds: args.removeEnvObjectIds,
                });

                const evaluation = evaluateCargoSchemeSummary(patched);
                if (evaluation.validation.errorCount > 0 && !args.allowInvalidDraft) {
                    return errResult('修改后的货箱方案存在阻断级几何错误，已拦截保存（请修正参数或传入 allowInvalidDraft: true）', {
                        validation: evaluation.validation,
                    });
                }

                if (args.dryRun) {
                    return okResult({
                        saved: false,
                        dryRun: true,
                        summary: summarizeCargoScheme(patched),
                        evaluation,
                    });
                }

                const withSnapshot = appendAutoVersionSnapshot(prev, patched, args.snapshotNote);
                const saved = await lab.saveCargoScheme(withSnapshot, {
                    expectedUpdatedAt: args.expectedUpdatedAt ?? prev.updatedAt,
                });
                return okResult({
                    saved: true,
                    projectId: saved.projectId,
                    schemeId: saved.id,
                    updatedAt: saved.updatedAt,
                    versionCount: saved.versions.length,
                    summary: summarizeCargoScheme(saved),
                    evaluation,
                });
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );

    // 9. 软删除方案（移入 .trash/）
    server.registerTool(
        'vpw_cargo_delete_scheme',
        {
            title: '软删除货箱方案',
            description: '将指定货箱方案移入 cargo-box/.trash/ 目录（软删除，永不物理硬删），并同步更新所属项目 schemeIds。',
            annotations: GOVERNED_WRITE_ANNOTATIONS,
            inputSchema: {
                projectId: z.string(),
                schemeId: z.string(),
            },
        },
        async ({ projectId, schemeId }) => {
            try {
                if (!isSafeLabId(projectId) || !isSafeLabId(schemeId)) {
                    return errResult(`非法项目或方案 ID: "${projectId}/${schemeId}"`);
                }
                const lab = assertLabProvider(provider);
                const ws = await lab.loadCargoWorkspace();
                const delRes = await lab.deleteCargoScheme(projectId, schemeId);
                const project = ws.projects.find(p => p.id === projectId);
                if (project && project.schemeIds.includes(schemeId)) {
                    await lab.saveCargoProject(
                        {
                            ...project,
                            schemeIds: project.schemeIds.filter(id => id !== schemeId),
                        },
                        { expectedUpdatedAt: project.updatedAt },
                    ).catch(() => undefined);
                }
                return okResult({
                    ok: delRes.ok,
                    deleted: delRes.deleted,
                    projectId,
                    schemeId,
                    note: delRes.deleted ? '已移入 .trash/ 软删除目录' : '目标方案不存在或已被删除',
                });
            } catch (err) {
                return errResult(err instanceof Error ? err.message : String(err));
            }
        },
    );
}

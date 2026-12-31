import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

function readPackageVersion(): string {
    try {
        const raw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8');
        const parsed = JSON.parse(raw) as { version?: string };
        return typeof parsed.version === 'string' && parsed.version.trim()
            ? parsed.version.trim()
            : '0.0.0';
    } catch {
        return '0.0.0';
    }
}

function makeBuildId(isBuild: boolean): string {
    if (!isBuild) return 'dev';
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/**
 * `npm run dev:mobile:mock`（仅本地开发调试用，不影响 `build:mobile` 生产产物）：
 * 注入高仿真商用车参数只读 API（含长车型名、多主机厂、120+ 参数分组、历史版本与配对流程），
 * 方便在浏览器 390×844 手机视口下直接热更新打磨 UI 与交互，且不消耗桌面端真实配对码。
 */
function mobileMockApi(): Plugin {
    let paired = true;
    const mockDockScenarios = new Map<string, Record<string, unknown>>();
    const mockCargoProjects = new Map<string, Record<string, unknown>>();
    const mockCargoSchemes = new Map<string, Record<string, unknown>>();
    const mockAdasScenes = new Map<string, Record<string, unknown>>();
    const manufacturers = [
        '吉利四川商用车有限公司',
        '上汽大通汽车有限公司',
        '重庆瑞驰汽车实业有限公司',
        '鑫源汽车有限公司',
        '北汽福田汽车股份有限公司',
        '陕西汽车集团股份有限公司',
    ];
    const batteries = ['宁德时代新能源科技股份有限公司', '国轩高科股份有限公司', '亿纬动力有限公司'];
    const caps = ['41.86 kWh', '50.23 kWh', '86.55 kWh', '100.07 kWh', '120.27 kWh'];
    const families = ['远程星享 V6E', '远程超级 VAN', '大拿 V1', '瑞驰 EC75', '智云 S300', '鑫源 E3L'];

    const mockAssets = Array.from({ length: 48 }, (_, i) => {
        const mfr = manufacturers[i % manufacturers.length];
        const bat = batteries[i % batteries.length];
        const cap = caps[i % caps.length];
        const fam = families[i % families.length];
        const model = `DNC503${i + 1}XXYBEVGR${(i % 5) + 1}`;
        const productName = `${fam} ${bat.slice(0, 4)} ${cap.replace(' kWh', '')} ${model} ${i % 3 === 0 ? '高顶长轴明窗版' : '标准厢式物流版'}`;
        const fileName = `${productName}.json`;
        return {
            fileName,
            productName,
            updatedAt: `2026-11-${String(22 - (i % 18)).padStart(2, '0')}T10:30:00.000Z`,
            totalParams: 142,
            filledParams: 92 + (i % 46),
            announceNos: [`38${8 - (i % 6)}批`, `ZQC${202600 + i}`],
            vehicleModel: model,
            hasAdmissionInfo: i % 4 !== 0,
            approvalStatus: i % 4 !== 0 ? '已审核' : null,
            manufacturerRaw: mfr,
            batteryBrandRaw: bat,
            capacityRaw: cap,
            admissionLevelRaw: i % 2 === 0 ? 'I 类标准' : 'II 类标准',
            admissionNos: [`ZR2026${String(1000 + i)}`],
        };
    });

    const mockMeta: Record<string, { status: string }> = {
        [mockAssets[5].fileName]: { status: 'superseded' },
        [mockAssets[12].fileName]: { status: 'superseded' },
    };

    const mockTags: Record<string, string[]> = {
        [mockAssets[0].fileName]: ['核心主力', '2026 招标基准'],
        [mockAssets[1].fileName]: ['重点竞品', '快充版'],
        [mockAssets[2].fileName]: ['长续航'],
    };

    const buildDetail = (fileName: string) => {
        const idx = Math.max(0, mockAssets.findIndex((a) => a.fileName === fileName));
        const a = mockAssets[idx] ?? mockAssets[0];
        return {
            version: '1.0',
            productName: a.productName,
            createdAt: '2026-09-12T08:00:00.000Z',
            updatedAt: a.updatedAt,
            parameters: [
                { id: '1', group: '整车基本参数', name: '车辆型号', value: a.vehicleModel },
                { id: '2', group: '整车基本参数', name: '整车生产企业', value: a.manufacturerRaw },
                { id: '3', group: '整车基本参数', name: '公告批次', value: a.announceNos[0] },
                { id: '4', group: '整车基本参数', name: '车辆类别', value: '纯电动厢式运输车' },
                { id: '5', group: '整车基本参数', name: '驱动形式', value: idx % 2 === 0 ? '后置后驱' : '前置前驱' },
                { id: '6', group: '整车基本参数', name: '最高车速（km/h）', value: idx % 2 === 0 ? '100' : '90' },
                { id: '7', group: '尺寸与质量', name: '外廓尺寸长×宽×高（mm）', value: `${4845 + (idx % 4) * 210}×1730×${1985 + (idx % 3) * 140}` },
                { id: '8', group: '尺寸与质量', name: '货厢内部尺寸（mm）', value: `${2800 + (idx % 4) * 220}×1600×1320` },
                { id: '9', group: '尺寸与质量', name: '货厢容积（m³）', value: (5.9 + (idx % 5) * 0.7).toFixed(1) },
                { id: '10', group: '尺寸与质量', name: '轴距（mm）', value: String(3100 + (idx % 3) * 150) },
                { id: '11', group: '尺寸与质量', name: '总质量（kg）', value: idx % 2 === 0 ? '3495' : '3070' },
                { id: '12', group: '尺寸与质量', name: '整备质量（kg）', value: String(1620 + (idx % 6) * 45) },
                { id: '13', group: '尺寸与质量', name: '额定载质量（kg）', value: String(1450 + (idx % 4) * 90) },
                { id: '14', group: '三电核心系统', name: '动力电池包厂商', value: a.batteryBrandRaw },
                { id: '15', group: '三电核心系统', name: '动力电池类型', value: '磷酸铁锂蓄电池' },
                { id: '16', group: '三电核心系统', name: '动力电池包电量（kWh）', value: a.capacityRaw },
                { id: '17', group: '三电核心系统', name: 'CLTC 综合工况续航（km）', value: String(285 + (idx % 5) * 40) },
                { id: '18', group: '三电核心系统', name: '驱动电机峰值功率（kW）', value: idx % 2 === 0 ? '70' : '60' },
                { id: '19', group: '三电核心系统', name: '驱动电机峰值扭矩（N·m）', value: idx % 2 === 0 ? '220' : '200' },
                { id: '20', group: '三电核心系统', name: '快充时间（20%–80%）', value: idx % 3 === 0 ? '30 min（2C 快充）' : '42 min' },
                { id: '21', group: '三电核心系统', name: '质保政策', value: '电池 8 年或 40 万公里，整车 3 年或 10 万公里' },
                { id: '22', group: '底盘与安全配置', name: '前/后制动器类型', value: '前盘后鼓（带 ABS+EBD）' },
                { id: '23', group: '底盘与安全配置', name: '轮胎规格', value: '195/70R15LT 12PR' },
                { id: '24', group: '底盘与安全配置', name: '悬架形式', value: '前麦弗逊独立悬架 / 后 5 片钢板弹簧' },
                { id: '25', group: '底盘与安全配置', name: '主驾安全气囊', value: idx % 2 === 0 ? '标配' : '选装' },
                { id: '26', group: '底盘与安全配置', name: '倒车影像与雷达', value: '标配高清倒车影像 + 后 3 探头雷达' },
                { id: '27', group: '准入信息', name: '准入编号', value: a.admissionNos[0] },
                { id: '28', group: '准入信息', name: '审批状态', value: a.approvalStatus ?? '' },
                { id: '29', group: '准入信息', name: '产品等级标准', value: a.admissionLevelRaw },
            ],
        };
    };

    return {
        name: 'vpw-mobile-mock-api',
        apply: (_config, { command, mode }) => command === 'serve' && mode === 'mock',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const rawUrl = req.url ?? '/';
                const [pathname] = rawUrl.split('?');
                if (pathname === '/version.json') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-store');
                    res.end(
                        JSON.stringify({
                            version: readPackageVersion(),
                            buildId: 'dev',
                            builtAtMs: Date.now(),
                        }),
                    );
                    return;
                }
                if (!pathname.startsWith('/api/')) {
                    next();
                    return;
                }
                const sendJson = (code: number, data: unknown) => {
                    res.statusCode = code;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.end(JSON.stringify(data));
                };
                if (pathname === '/api/health') {
                    sendJson(200, { ok: true, deviceCount: 1, hasMobileUi: true });
                    return;
                }
                if (pathname === '/api/pair' && req.method === 'POST') {
                    paired = true;
                    sendJson(200, { ok: true });
                    return;
                }
                if (pathname === '/api/mock/unpair') {
                    paired = false;
                    sendJson(200, { ok: true });
                    return;
                }
                if (!paired) {
                    sendJson(401, { error: '未配对或凭证已失效' });
                    return;
                }
                if (pathname === '/api/auth/status') {
                    sendJson(200, {
                        authenticated: true,
                        device: { id: 'mock-dev-01', name: 'Ethan 的 iPhone', createdAtMs: Date.now() - 86400000 },
                        capabilities: { labWrites: true },
                    });
                    return;
                }
                if (pathname === '/api/bootstrap' && req.method === 'GET') {
                    sendJson(200, {
                        authenticated: true,
                        device: { id: 'mock-dev-01', name: 'Ethan 的 iPhone', createdAtMs: Date.now() - 86400000 },
                        capabilities: { labWrites: true },
                        assets: mockAssets,
                        meta: mockMeta,
                        tags: mockTags,
                        tagGroups: {},
                        facets: { vocab: {}, values: {} },
                        fieldGroups: {
                            groups: [
                                {
                                    id: 'bid-core',
                                    name: '投标核心字段',
                                    fields: [
                                        '车辆型号',
                                        '整车生产企业',
                                        '外廓尺寸长×宽×高（mm）',
                                        '货厢容积（m³）',
                                        '额定载质量（kg）',
                                        '动力电池包厂商',
                                        '动力电池包电量（kWh）',
                                        'CLTC 综合工况续航（km）',
                                        '快充时间（20%–80%）',
                                    ],
                                },
                                {
                                    id: 'quality-check',
                                    name: '质量验车字段',
                                    fields: [
                                        '车辆型号',
                                        '轮胎规格',
                                        '前/后制动器类型',
                                        '主驾安全气囊',
                                        '倒车影像与雷达',
                                        '质保政策',
                                    ],
                                },
                            ],
                        },
                        workspace: {
                            products: [mockAssets[0].productName, mockAssets[1].productName, mockAssets[2].productName],
                            updatedAtMs: Date.now(),
                        },
                    });
                    return;
                }
                if (pathname === '/api/assets/batch' && req.method === 'GET') {
                    const params = new URLSearchParams(rawUrl.split('?')[1] ?? '');
                    const files = [...new Set(params.getAll('file').filter(Boolean))];
                    const items: Record<string, unknown> = {};
                    const missing: string[] = [];
                    for (const file of files) {
                        if (mockAssets.some((a) => a.fileName === file)) {
                            items[file] = buildDetail(file);
                        } else {
                            missing.push(file);
                        }
                    }
                    sendJson(200, { items, missing });
                    return;
                }
                if (pathname === '/api/assets') {
                    sendJson(200, mockAssets);
                    return;
                }
                if (pathname.startsWith('/api/assets/')) {
                    const file = decodeURIComponent(pathname.slice('/api/assets/'.length));
                    sendJson(200, buildDetail(file));
                    return;
                }
                if (pathname === '/api/meta') {
                    sendJson(200, mockMeta);
                    return;
                }
                if (pathname === '/api/tags') {
                    sendJson(200, { tags: mockTags, tagGroups: {} });
                    return;
                }
                if (pathname === '/api/perf/ping') {
                    sendJson(200, { ok: true, serverTimeMs: Date.now(), cacheWarm: true });
                    return;
                }
                if (pathname === '/api/workspace') {
                    sendJson(200, {
                        products: [mockAssets[0].productName, mockAssets[1].productName, mockAssets[2].productName],
                        updatedAtMs: Date.now(),
                    });
                    return;
                }
                const readMockBody = (cb: (obj: Record<string, unknown>) => void) => {
                    const chunks: Buffer[] = [];
                    req.on('data', (chunk: Buffer) => chunks.push(chunk));
                    req.on('end', () => {
                        try {
                            cb(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>);
                        } catch {
                            sendJson(400, { error: '请求体不是合法 JSON' });
                        }
                    });
                };
                if (pathname === '/api/dock-fit/scenarios' && req.method === 'GET') {
                    sendJson(200, [...mockDockScenarios.values()]);
                    return;
                }
                if (pathname.startsWith('/api/dock-fit/scenarios/') && (req.method === 'PUT' || req.method === 'DELETE')) {
                    if (req.headers['x-vpw-client'] !== '1') {
                        sendJson(403, { error: '缺少安全请求头 X-VPW-Client' });
                        return;
                    }
                    const id = decodeURIComponent(pathname.slice('/api/dock-fit/scenarios/'.length));
                    if (req.method === 'DELETE') {
                        sendJson(200, { ok: true, deleted: mockDockScenarios.delete(id) });
                        return;
                    }
                    readMockBody((obj) => {
                        const saved = { ...obj, id, schemaVersion: 1 };
                        mockDockScenarios.set(id, saved);
                        sendJson(200, saved);
                    });
                    return;
                }
                if (pathname === '/api/cargo-box/projects' && req.method === 'GET') {
                    sendJson(200, {
                        projects: [...mockCargoProjects.values()],
                        schemes: [...mockCargoSchemes.values()],
                    });
                    return;
                }
                const cargoMatch = pathname.match(/^\/api\/cargo-box\/projects\/([^/]+)(?:\/schemes\/([^/]+))?$/);
                if (cargoMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
                    if (req.headers['x-vpw-client'] !== '1') {
                        sendJson(403, { error: '缺少安全请求头 X-VPW-Client' });
                        return;
                    }
                    const projectId = decodeURIComponent(cargoMatch[1]);
                    const schemeId = cargoMatch[2] ? decodeURIComponent(cargoMatch[2]) : null;
                    if (schemeId && req.method === 'DELETE') {
                        sendJson(200, { ok: true, deleted: mockCargoSchemes.delete(schemeId) });
                        return;
                    }
                    if (!schemeId && req.method === 'PUT') {
                        readMockBody((obj) => {
                            const saved = { ...obj, id: projectId, schemaVersion: 1 };
                            mockCargoProjects.set(projectId, saved);
                            sendJson(200, saved);
                        });
                        return;
                    }
                    if (schemeId && req.method === 'PUT') {
                        readMockBody((obj) => {
                            const saved = { ...obj, id: schemeId, projectId, schemaVersion: 1 };
                            mockCargoSchemes.set(schemeId, saved);
                            sendJson(200, saved);
                        });
                        return;
                    }
                }
                if (pathname === '/api/adas-scenario/scenarios' && req.method === 'GET') {
                    sendJson(200, [...mockAdasScenes.values()]);
                    return;
                }
                if (pathname.startsWith('/api/adas-scenario/scenarios/') && (req.method === 'PUT' || req.method === 'DELETE')) {
                    if (req.headers['x-vpw-client'] !== '1') {
                        sendJson(403, { error: '缺少安全请求头 X-VPW-Client' });
                        return;
                    }
                    const id = decodeURIComponent(pathname.slice('/api/adas-scenario/scenarios/'.length));
                    if (req.method === 'DELETE') {
                        sendJson(200, { ok: true, deleted: mockAdasScenes.delete(id) });
                        return;
                    }
                    readMockBody((obj) => {
                        const saved = { ...obj, id };
                        mockAdasScenes.set(id, saved);
                        sendJson(200, saved);
                    });
                    return;
                }
                if (pathname === '/api/field-groups') {
                    sendJson(200, {
                        groups: [
                            {
                                id: 'bid-core',
                                name: '投标核心字段',
                                fields: [
                                    '车辆型号',
                                    '整车生产企业',
                                    '外廓尺寸长×宽×高（mm）',
                                    '货厢容积（m³）',
                                    '额定载质量（kg）',
                                    '动力电池包厂商',
                                    '动力电池包电量（kWh）',
                                    'CLTC 综合工况续航（km）',
                                    '快充时间（20%–80%）',
                                ],
                            },
                            {
                                id: 'quality-check',
                                name: '质量验车字段',
                                fields: [
                                    '车辆型号',
                                    '轮胎规格',
                                    '前/后制动器类型',
                                    '主驾安全气囊',
                                    '倒车影像与雷达',
                                    '质保政策',
                                ],
                            },
                        ],
                    });
                    return;
                }
                if (pathname === '/api/announcements') {
                    sendJson(200, [
                        {
                            jsonFile: 'ZQC202600_第388批.json',
                            announceNo: 'ZQC202600',
                            batch: '第388批',
                            vehicleName: '远程星享 V6E 纯电动厢式运输车',
                            importedAt: '2026-11-18T08:30:00.000Z',
                            sourceUrl: null,
                            hasPdf: true,
                            pdfFile: 'ZQC202600_第388批.pdf',
                            paramCount: 28,
                            orphan: false,
                        },
                        {
                            jsonFile: 'ZQC202601_第387批.json',
                            announceNo: 'ZQC202601',
                            batch: '第387批',
                            vehicleName: '大拿 V1 纯电动多用途乘用车',
                            importedAt: '2026-11-10T11:20:00.000Z',
                            sourceUrl: null,
                            hasPdf: true,
                            pdfFile: 'ZQC202601_第387批.pdf',
                            paramCount: 24,
                            orphan: false,
                        },
                    ]);
                    return;
                }
                if (pathname.startsWith('/api/announcements/record/')) {
                    sendJson(200, {
                        announceNo: 'ZQC202600',
                        batch: '第388批',
                        vehicleName: '远程星享 V6E 纯电动厢式运输车',
                        parameters: [
                            { name: '产品型号', value: 'DNC5031XXYBEVGR1' },
                            { name: '企业名称', value: '吉利四川商用车有限公司' },
                            { name: '总质量（kg）', value: '3495' },
                            { name: '整备质量（kg）', value: '1620' },
                            { name: '储能装置种类', value: '磷酸铁锂蓄电池' },
                            { name: '单体生产企业', value: '宁德时代新能源科技股份有限公司' },
                        ],
                    });
                    return;
                }
                if (pathname === '/api/regulations') {
                    sendJson(200, {
                        configured: true,
                        sidecar: {
                            records: [
                                {
                                    standardNo: 'GB 1589',
                                    year: '2016',
                                    title: '汽车、挂车及汽车列车外廓尺寸、轴荷及质量限值',
                                    level: '强制性国标',
                                    domains: ['整车尺寸与质量', '公告准入'],
                                    publishedAt: '2016-07-26',
                                    effectiveAt: '2016-07-26',
                                    status: '现行',
                                    replaces: ['GB 1589-2004'],
                                    fileName: 'GB 1589-2016.pdf',
                                    note: '轻卡/微面公告尺寸与总质量红线依据',
                                },
                                {
                                    standardNo: 'GB 38031',
                                    year: '2025',
                                    title: '电动汽车用动力蓄电池安全要求',
                                    level: '强制性国标',
                                    domains: ['动力电池', '热失控安全'],
                                    publishedAt: '2025-03-28',
                                    effectiveAt: '2026-07-01',
                                    status: '现行',
                                    replaces: ['GB 38031-2020'],
                                    fileName: 'GB 38031-2025.pdf',
                                    note: '新增底部撞击与快充循环后安全测试要求',
                                },
                                {
                                    standardNo: 'GB/T 18386.1',
                                    year: '2021',
                                    title: '电动汽车能量消耗量和续驶里程试验方法 第1部分：轻型汽车',
                                    level: '推荐性国标',
                                    domains: ['能耗与续航'],
                                    publishedAt: '2021-03-09',
                                    effectiveAt: '2021-10-01',
                                    status: '现行',
                                    replaces: ['GB/T 18386-2017'],
                                    fileName: null,
                                    note: 'CLTC 工况续航测试依据',
                                },
                            ],
                        },
                    });
                    return;
                }
                sendJson(404, { error: 'Not found' });
            });
        },
    };
}

/**
 * 构建期向 `sw.js` 注入两级缓存清单与 `labs-manifest.json`：
 * - Tier 1（核心壳预缓存）：HTML、图标、入口 JS/CSS、`FieldSurveyView` chunk，保持移动首屏秒开；
 * - Tier 2（实验室运行时缓存）：`MobileLabHost`、`vendor-antd`、`vendor-three` 及全部实验室异步 chunk，
 *   首次点开按需缓存，并导出 `labs-manifest.json` 供「一键离线预载」消费。
 */
function mobileSwPrecache(versionInfo: { version: string; buildId: string; builtAtMs: number }): Plugin {
    let resolvedOutDir = path.resolve(__dirname, 'src-tauri/mobile-dist');
    const baseShellAssets = new Set<string>([
        './',
        './index.html',
        './manifest.webmanifest',
        './icon.svg',
        './apple-touch-icon.png',
        './icon-192.png',
        './icon-512.png',
        './maskable-512.png',
    ]);
    const shellAssetEntries = new Set<string>();

    const isTier1AssetFile = (relFile: string): boolean => {
        const clean = path.posix.basename(relFile);
        return (
            clean.startsWith('index-') ||
            clean.startsWith('FieldSurveyView-') ||
            clean.startsWith('surveyDockBridge-')
        );
    };

    return {
        name: 'vpw-mobile-sw-precache',
        apply: 'build',
        configResolved(config) {
            resolvedOutDir = path.resolve(config.root, config.build.outDir);
        },
        generateBundle(_options, bundle) {
            for (const [fileName, chunk] of Object.entries(bundle)) {
                if (fileName === 'sw.js' || fileName.endsWith('.map')) continue;
                if (chunk.type === 'chunk' && chunk.isEntry) {
                    shellAssetEntries.add(`./${fileName.replace(/^\.?\//, '')}`);
                    const meta = (chunk as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata;
                    if (meta?.importedCss) {
                        for (const css of meta.importedCss) {
                            shellAssetEntries.add(`./${css.replace(/^\.?\//, '')}`);
                        }
                    }
                } else if (isTier1AssetFile(fileName)) {
                    shellAssetEntries.add(`./${fileName.replace(/^\.?\//, '')}`);
                }
            }
        },
        closeBundle() {
            const swPath = path.join(resolvedOutDir, 'sw.js');
            if (!fs.existsSync(swPath)) return;

            const shellList = new Set<string>([...baseShellAssets, ...shellAssetEntries]);
            const labList: Array<{ path: string; bytes: number }> = [];

            const assetsDir = path.join(resolvedOutDir, 'assets');
            if (fs.existsSync(assetsDir)) {
                for (const entry of fs.readdirSync(assetsDir)) {
                    if (entry.endsWith('.map')) continue;
                    const rel = `./assets/${entry}`;
                    if (shellList.has(rel) || isTier1AssetFile(entry)) {
                        shellList.add(rel);
                    } else {
                        const stat = fs.statSync(path.join(assetsDir, entry));
                        labList.push({ path: rel, bytes: stat.size });
                    }
                }
            }

            const sortedShell = [...shellList].sort();
            const sortedLabs = labList.sort((a, b) => a.path.localeCompare(b.path));
            const sortedLabPaths = sortedLabs.map((f) => f.path);

            // public 图标、清单和入口没有文件名指纹，同名替换也必须更新离线缓存。
            const shellHash = createHash('sha256').update(sortedShell.join('|'));
            for (const file of sortedShell) {
                if (file !== './' && !file.startsWith('./assets/')) {
                    shellHash.update(fs.readFileSync(path.join(resolvedOutDir, file)));
                }
            }
            const shellCacheName = `vpw-mobile-shell-${shellHash.digest('hex').slice(0, 16)}`;

            const labsHash = createHash('sha256').update(
                sortedLabs.map((f) => `${f.path}:${f.bytes}`).join('|'),
            );
            const labsCacheName = `vpw-mobile-labs-${labsHash.digest('hex').slice(0, 16)}`;

            const labsManifest = {
                cacheName: labsCacheName,
                totalBytes: sortedLabs.reduce((acc, f) => acc + f.bytes, 0),
                files: sortedLabs,
            };
            fs.writeFileSync(
                path.join(resolvedOutDir, 'labs-manifest.json'),
                JSON.stringify(labsManifest, null, 2),
                'utf-8',
            );

            // version.json 仅用于服务端实时版本探测，绝不加入 PRECACHE_ASSETS / LABS_ASSETS
            fs.writeFileSync(
                path.join(resolvedOutDir, 'version.json'),
                JSON.stringify(versionInfo, null, 2),
                'utf-8',
            );

            const raw = fs.readFileSync(swPath, 'utf-8');
            const updated = raw
                .replace("'__VPW_SW_CACHE__'", JSON.stringify(shellCacheName))
                .replace(
                    /\/\*__VPW_SW_PRECACHE__\*\/\s*\[[^\]]*\]/,
                    JSON.stringify(sortedShell),
                )
                .replace("'__VPW_SW_LABS_CACHE__'", JSON.stringify(labsCacheName))
                .replace(
                    /\/\*__VPW_SW_LABS_ASSETS__\*\/\s*\[[^\]]*\]/,
                    JSON.stringify(sortedLabPaths),
                );
            fs.writeFileSync(swPath, updated, 'utf-8');
        },
    };
}

/**
 * 移动端只读视图 + 离线现场调研 + 按需实验室 PWA 独立构建：
 * - 移动核心壳保持零 antd / xlsx / three 依赖（仅经 MobileLabHost 异步分片按需加载）
 * - `base: './'` 确保相对路径天然兼容自建中继 `/c/<token>/` 前缀与根路径隧道
 * - 产物输出到 `src-tauri/mobile-dist/`，由 `src-tauri/build.rs` 编译期嵌入二进制
 */
export default defineConfig(({ command }) => {
    const version = readPackageVersion();
    const buildId = makeBuildId(command === 'build');
    const versionInfo = { version, buildId, builtAtMs: Date.now() };
    return {
    root: path.resolve(__dirname, 'src/mobile'),
    base: './',
    cacheDir: path.resolve(__dirname, 'node_modules/.vite-mobile'),
    define: {
        __APP_COMMIT__: JSON.stringify(''),
        __MOBILE_APP_VERSION__: JSON.stringify(version),
        __MOBILE_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [react(), mobileMockApi(), mobileSwPrecache(versionInfo)],
    server: {
        fs: {
            allow: [path.resolve(__dirname, 'src')],
        },
    },
    build: {
        outDir: path.resolve(__dirname, 'src-tauri/mobile-dist'),
        emptyOutDir: true,
        target: 'es2020',
        sourcemap: false,
        reportCompressedSize: false,
        cssCodeSplit: true,
        chunkSizeWarningLimit: 1200,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (
                        id.includes('node_modules/three') ||
                        id.includes('node_modules/@react-three')
                    ) {
                        return 'vendor-three';
                    }
                    if (
                        id.includes('node_modules/antd') ||
                        id.includes('node_modules/@ant-design') ||
                        id.includes('node_modules/rc-')
                    ) {
                        return 'vendor-antd';
                    }
                    return undefined;
                },
            },
        },
    },
};
});

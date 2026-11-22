import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * `npm run dev:mobile:mock`（仅本地开发调试用，不影响 `build:mobile` 生产产物）：
 * 注入高仿真商用车参数只读 API（含长车型名、多主机厂、120+ 参数分组、历史版本与配对流程），
 * 方便在浏览器 390×844 手机视口下直接热更新打磨 UI 与交互，且不消耗桌面端真实配对码。
 */
function mobileMockApi(): Plugin {
    let paired = true;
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
                    });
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
                sendJson(404, { error: 'Not found' });
            });
        },
    };
}

/**
 * 移动端只读视图独立构建（设计：`docs/plans/2026-11-22-mobile-viewer-v2-design.md`）：
 * - 严格与桌面端解耦：零 antd / xlsx / three 依赖，首屏 gzip < 80 KB
 * - `base: './'` 确保相对路径天然兼容自建中继 `/c/<token>/` 前缀与根路径隧道
 * - 产物输出到 `src-tauri/mobile-dist/`，由 `src-tauri/build.rs` 编译期嵌入二进制
 */
export default defineConfig({
    root: path.resolve(__dirname, 'src/mobile'),
    base: './',
    plugins: [react(), mobileMockApi()],
    build: {
        outDir: path.resolve(__dirname, 'src-tauri/mobile-dist'),
        emptyOutDir: true,
        target: 'es2020',
        sourcemap: false,
        cssCodeSplit: false,
    },
});

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TempLibrary {
    root: string;
}

export function createFixtureLibrary(): TempLibrary {
    const root = mkdtempSync(join(tmpdir(), 'vpw-mcp-test-'));

    // 1. 活体资产 1: V8E 大面 89kWh 宁德时代
    writeFileSync(
        join(root, 'V8E_89_宁德.json'),
        JSON.stringify({
            version: '1.0',
            productName: '上汽大通 V8E-25款-宁德89kWh-厢货',
            createdAt: '2026-10-01T08:00:00.000Z',
            updatedAt: '2026-11-20T10:00:00.000Z',
            revisionCount: 2,
            lastSource: 'batch-import',
            parameters: [
                { id: '1', group: '基本', name: '车辆型号', value: 'SH5033XXYBEV1' },
                { id: '2', group: '基本', name: '整车生产企业', value: '上汽大通南京分公司' },
                { id: '3', group: '基本', name: '车型族群', value: '大面' },
                { id: '4', group: '基本', name: '年款', value: '2025款' },
                { id: '5', group: '准入信息', name: '产品等级标准', value: 'Ⅲ' },
                { id: '6', group: '准入信息', name: '审批状态', value: '已审核' },
                { id: '7', group: '尺寸', name: '外形尺寸长', value: '5490' },
                { id: '8', group: '尺寸', name: '外形尺寸宽', value: '1998' },
                { id: '9', group: '尺寸', name: '外形尺寸高', value: '2550' },
                { id: '10', group: '质量', name: '总质量', value: '3495', editedBy: 'manual' },
                { id: '11', group: '质量', name: '整备质量', value: '2150' },
                { id: '12', group: '质量', name: '额定载质量', value: '1215' },
                { id: '13', group: '动力与电池', name: '动力电池包厂商', value: '宁德' },
                { id: '14', group: '动力与电池', name: '动力电池包电量（kWh）', value: '89.1（磷酸铁锂）' },
                { id: '15', group: '动力与电池', name: '电机额定功率（kW）', value: '70' },
                { id: '16', group: '动力与电池', name: '电机峰值功率（kW）', value: '120' },
                { id: '17', group: '性能', name: '最高车速', value: '100' },
                { id: '18', group: '性能', name: '公告续航里程（km）', value: '360' },
                { id: '19', group: '性能', name: '选装说明', value: '' },
            ],
        }, null, 2),
    );

    // 2. 活体资产 2: 远程 V6E 中面 50kWh 国轩（含未归类电池品牌）
    writeFileSync(
        join(root, 'V6E_50_国轩.json'),
        JSON.stringify({
            version: '1.0',
            productName: '远程 V6E-25款-国轩50kWh-厢货',
            createdAt: '2026-10-05T08:00:00.000Z',
            updatedAt: '2026-11-18T10:00:00.000Z',
            parameters: [
                { id: '1', group: '基本', name: '车辆型号', value: 'DNC5031XXYBEV' },
                { id: '2', group: '基本', name: '整车生产企业', value: '湖州远程汽车有限公司' },
                { id: '3', group: '基本', name: '车型族群', value: '中面' },
                { id: '4', group: '尺寸', name: '外形尺寸长', value: '4845' },
                { id: '5', group: '尺寸', name: '外形尺寸宽', value: '1730' },
                { id: '6', group: '尺寸', name: '外形尺寸高', value: '1985' },
                { id: '7', group: '质量', name: '整备质量', value: '1720' },
                { id: '8', group: '动力与电池', name: '动力电池包厂商', value: '未知新电池厂' },
                { id: '9', group: '动力与电池', name: '动力电池包电量（kWh）', value: '50.23' },
                { id: '10', group: '性能', name: '最高车速', value: '90' },
            ],
        }, null, 2),
    );

    // 3. 活体资产 3: 测试已退役车辆（用于测试 默认隐藏与恢复）
    writeFileSync(
        join(root, 'Legacy_Old.json'),
        JSON.stringify({
            version: '1.0',
            productName: '测试旧款微卡',
            createdAt: '2025-01-01T00:00:00.000Z',
            updatedAt: '2025-06-01T00:00:00.000Z',
            parameters: [
                { id: '1', group: '基本', name: '车型族群', value: '微卡' },
                { id: '2', group: '基本', name: '整车生产企业', value: '北汽福田' },
            ],
        }, null, 2),
    );

    // 4. 旁路元数据
    writeFileSync(
        join(root, '_asset_meta.json'),
        JSON.stringify({
            'V8E_89_宁德.json': { alias: '大通V8E-89度' },
            'Legacy_Old.json': { status: 'deprecated' },
        }, null, 2),
    );

    writeFileSync(
        join(root, '_asset_tags.json'),
        JSON.stringify({
            'V8E_89_宁德.json': ['关键车型', '主力投标'],
        }, null, 2),
    );

    writeFileSync(
        join(root, 'custom_fields.json'),
        JSON.stringify({
            groups: [
                {
                    id: 'fg-bid',
                    name: '投标核心字段',
                    fields: ['车辆型号', '外形尺寸长', '整备质量', '动力电池包电量（kWh）', '电池能量密度'],
                    required: ['车辆型号', '外形尺寸长', '电池能量密度'],
                },
            ],
        }, null, 2),
    );

    writeFileSync(
        join(root, 'custom_bid_field_mappings.json'),
        JSON.stringify({
            schemes: [
                {
                    id: 'scheme-1',
                    name: '标准投标方案',
                    rules: [
                        {
                            id: 'r1',
                            target: '外廓尺寸(mm)',
                            sources: ['外形尺寸长', '外形尺寸宽', '外形尺寸高'],
                            template: '{0}×{1}×{2}',
                        },
                        {
                            id: 'r2',
                            target: '电池品牌',
                            sources: ['动力电池包厂商'],
                        },
                    ],
                },
            ],
        }, null, 2),
    );

    // 5. _history/ 历史快照
    const histSub = join(root, '_history', 'V8E_89_1111');
    mkdirSync(histSub, { recursive: true });
    writeFileSync(
        join(root, '_history', '_index.json'),
        JSON.stringify({
            'V8E_89_宁德.json': [
                {
                    id: 'snap_001',
                    relativePath: 'V8E_89_1111/snap_001.json',
                    capturedAt: '2026-11-19T12:00:00.000Z',
                    originalUpdatedAt: '2026-10-01T08:00:00.000Z',
                    source: 'batch-import',
                    note: '初版导入快照',
                },
            ],
        }, null, 2),
    );
    writeFileSync(
        join(histSub, 'snap_001.json'),
        JSON.stringify({
            version: '1.0',
            productName: '上汽大通 V8E-25款-宁德89kWh-厢货',
            parameters: [
                { id: '1', group: '基本', name: '车辆型号', value: 'SH5033XXYBEV1' },
                { id: '7', group: '尺寸', name: '外形尺寸长', value: '5480' },
                { id: '10', group: '质量', name: '总质量', value: '3450' },
            ],
        }, null, 2),
    );

    // 6. 公告中心 (含「其它」格拆解与两批次)
    const annDir = join(root, '公告PDF');
    mkdirSync(annDir, { recursive: true });
    writeFileSync(
        join(annDir, 'V8E_SH5033XXYBEV1_第388批.json'),
        JSON.stringify({
            version: '1.0',
            announceNo: 'SH5033XXYBEV1',
            batch: '第388批',
            vehicleName: '纯电动厢式运输车',
            sourceUrl: 'https://service.miit-eidc.org.cn/example',
            importedAt: '2026-09-01T00:00:00.000Z',
            pdfFile: null,
            parameters: [
                { id: '1', group: '基本', name: '产品名称', value: '纯电动厢式运输车' },
                { id: '2', group: '尺寸', name: '外形尺寸长', value: '5490' },
                { id: '3', group: '质量', name: '总质量', value: '3495' },
                { id: '4', group: '质量', name: '整备质量', value: '2150' },
            ],
        }, null, 2),
    );
    writeFileSync(
        join(annDir, 'V8E_SH5033XXYBEV1_第389批.json'),
        JSON.stringify({
            version: '1.0',
            announceNo: 'SH5033XXYBEV1',
            batch: '第389批',
            vehicleName: '纯电动厢式运输车',
            sourceUrl: 'https://service.miit-eidc.org.cn/example',
            importedAt: '2026-10-15T00:00:00.000Z',
            pdfFile: 'V8E_SH5033XXYBEV1_第389批.pdf',
            parameters: [
                { id: '1', group: '基本', name: '产品名称', value: '纯电动厢式运输车' },
                { id: '2', group: '尺寸', name: '外形尺寸长', value: '5490' },
                { id: '3', group: '质量', name: '总质量', value: '3500' },
                { id: '4', group: '质量', name: '整备质量', value: '2150' },
                {
                    id: '5',
                    group: '其它',
                    name: '其它',
                    value: '1.储能装置种类/生产企业:磷酸铁锂蓄电池/宁德时代;2.ABS型号/生产企业:YF8/武汉元丰',
                },
            ],
        }, null, 2),
    );
    writeFileSync(join(annDir, 'V8E_SH5033XXYBEV1_第389批.pdf'), '%PDF-1.4 fake');
    writeFileSync(join(annDir, '孤儿车型_EQ5030XXY_第390批.pdf'), '%PDF-1.4 orphan');

    // 7. 法规标准库
    const regDir = join(root, '法规标准');
    mkdirSync(regDir, { recursive: true });
    writeFileSync(join(regDir, 'GB 44495-2024 汽车整车信息安全技术要求.pdf'), '%PDF-1.4 reg');
    writeFileSync(join(regDir, 'GB 44495 知识卡.md'), '# GB 44495 知识卡');
    writeFileSync(
        join(regDir, '_regulations.json'),
        JSON.stringify({
            version: '1.0',
            rootPath: regDir,
            vocab: {
                levels: ['国标', '行标', '国际'],
                domains: ['信息安全', '智能驾驶', '能耗续航'],
            },
            sites: [],
            records: [
                {
                    version: '1.0',
                    standardNo: 'GB 44495',
                    year: '2024',
                    title: '汽车整车信息安全技术要求',
                    level: '国标',
                    domains: ['信息安全'],
                    publishedAt: '2024-08-23',
                    effectiveAt: '2026-01-01',
                    status: '现行',
                    statusOverridden: false,
                    replaces: ['GB/T 40857'],
                    fileName: 'GB 44495-2024 汽车整车信息安全技术要求.pdf',
                    fileSize: 12,
                    fileMissing: false,
                    notDownloaded: false,
                    textLayer: 'has',
                    knowledgeCards: ['GB 44495 知识卡.md'],
                    note: '',
                    updatedAt: '2026-10-01T00:00:00.000Z',
                },
                {
                    version: '1.0',
                    standardNo: 'GB/T 40857',
                    year: '2021',
                    title: '汽车网关信息安全技术要求及试验方法',
                    level: '国标',
                    domains: ['信息安全'],
                    publishedAt: '2021-10-11',
                    effectiveAt: '2022-05-01',
                    status: '已被替代',
                    statusOverridden: true,
                    replaces: [],
                    fileName: null,
                    fileSize: null,
                    fileMissing: false,
                    notDownloaded: false,
                    textLayer: 'unknown',
                    knowledgeCards: [],
                    note: '',
                    updatedAt: '2026-10-01T00:00:00.000Z',
                },
            ],
        }, null, 2),
    );

    return { root };
}

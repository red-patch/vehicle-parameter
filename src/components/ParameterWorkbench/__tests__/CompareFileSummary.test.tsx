import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CompareFileSummary from '../CompareFileSummary';
import { hasSameVehicleGovernanceContext, type CompareFileSummary as FileSummaryRow } from '../../../utils/assetCompare';
import { buildVehicleInstanceKey } from '../../../utils/vehicleInstance';

const makeRow = (overrides: Partial<FileSummaryRow> & { instanceKey: string }): FileSummaryRow => ({
    profile: {
        announceNo: '',
        admissionNo: '',
        manufacturer: '',
        model: '',
        admissionLevel: '',
        batteryBrand: '',
        capacity: '',
    },
    total: 500,
    filled: 400,
    effective: 400,
    placeholder: 0,
    coverage: 0.8,
    diffCount: 100,
    isBaseline: false,
    identicalToBaseline: false,
    ...overrides,
});

afterEach(() => {
    cleanup();
});

describe('CompareFileSummary（转置矩阵 + 按需同车治理）', () => {
    it('横坐标为车型、纵坐标为维度；不同车型对比时不展示资产状态与同车治理操作', () => {
        const keyA = buildVehicleInstanceKey('asset', 't5.json', '小竹T5 PRO');
        const keyB = buildVehicleInstanceKey('asset', 't6.json', '神童T6');
        const rows = [
            makeRow({
                instanceKey: keyA,
                isBaseline: true,
                effective: 640,
                coverage: 0.88,
                diffCount: 0,
                profile: {
                    announceNo: '',
                    admissionNo: '',
                    manufacturer: '深圳佑驾',
                    model: '小竹T5 PRO',
                    admissionLevel: '',
                    batteryBrand: '孝感楚能',
                    capacity: '',
                },
            }),
            makeRow({
                instanceKey: keyB,
                effective: 401,
                coverage: 0.55,
                diffCount: 418,
                profile: {
                    announceNo: '',
                    admissionNo: '',
                    manufacturer: '杭州醇氢',
                    model: '神童T6',
                    admissionLevel: '',
                    batteryBrand: '宁德时代',
                    capacity: '',
                },
            }),
        ];
        const labels = new Map([[keyA, '小竹T5 PRO'], [keyB, '神童T6']]);
        const onSetStatus = vi.fn();

        expect(hasSameVehicleGovernanceContext(rows, {})).toBe(false);

        render(
            <CompareFileSummary
                embedded
                rows={rows}
                labels={labels}
                contentClassCount={2}
                unionSize={728}
                onSetStatus={onSetStatus}
            />,
        );

        // 列头为「维度」+ 各车型名
        const headers = [...document.querySelectorAll('thead th')].map(th => th.textContent || '');
        expect(headers[0]).toContain('维度');
        expect(headers[1]).toContain('小竹T5 PRO');
        expect(headers[2]).toContain('神童T6');

        // 纵坐标为指标行
        expect(screen.getByText('有效字段')).toBeInTheDocument();
        expect(screen.getByText('字段覆盖率')).toBeInTheDocument();
        expect(screen.getByText('电池品牌')).toBeInTheDocument();

        // 不同车型对比时不出现「资产状态」「同车治理」
        expect(screen.queryByText('资产状态')).toBeNull();
        expect(screen.queryByText('同车治理')).toBeNull();
    });

    it('同车重复对比（同公告号或内容相同）时露出资产状态与同车治理操作', () => {
        const keyA = buildVehicleInstanceKey('asset', 'v6e-1.json', 'V6E 旧');
        const keyB = buildVehicleInstanceKey('asset', 'v6e-2.json', 'V6E 新');
        const rows = [
            makeRow({
                instanceKey: keyA,
                isBaseline: true,
                profile: {
                    announceNo: 'AAA111',
                    admissionNo: '',
                    manufacturer: '吉利',
                    model: 'V6E',
                    admissionLevel: 'Ⅱ',
                    batteryBrand: '宁德时代',
                    capacity: '41.86',
                },
            }),
            makeRow({
                instanceKey: keyB,
                identicalToBaseline: true,
                diffCount: 0,
                profile: {
                    announceNo: 'AAA111',
                    admissionNo: '',
                    manufacturer: '吉利',
                    model: 'V6E',
                    admissionLevel: 'Ⅱ',
                    batteryBrand: '宁德时代',
                    capacity: '41.86',
                },
            }),
        ];
        const labels = new Map([[keyA, 'V6E 旧'], [keyB, 'V6E 新']]);
        const onSetStatus = vi.fn();

        expect(hasSameVehicleGovernanceContext(rows, {})).toBe(true);

        render(
            <CompareFileSummary
                embedded
                rows={rows}
                labels={labels}
                contentClassCount={1}
                unionSize={500}
                onSetStatus={onSetStatus}
            />,
        );

        expect(screen.getByText('资产状态')).toBeInTheDocument();
        expect(screen.getByText('同车治理')).toBeInTheDocument();

        const historyBtns = screen.getAllByRole('button', { name: '标记为历史版本' });
        expect(historyBtns.length).toBeGreaterThanOrEqual(2);
        fireEvent.click(historyBtns[0]);
        expect(onSetStatus).toHaveBeenCalledWith('v6e-1.json', 'superseded');
    });
});

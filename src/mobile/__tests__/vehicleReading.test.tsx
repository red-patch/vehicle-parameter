import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { resolveMobileAsset } from '../assetHelpers';
import { VehicleGroups } from '../components/VehicleGroups';
import { vehicleListTitle, vehicleMetrics } from '../components/vehicleReading';
import { ASSET_LAB_OPTIONS } from '../navigation';

afterEach(cleanup);

describe('移动查数', () => {
    it('保留版型与完整别名，已分列的型号、电量、电池厂不重复', () => {
        const vehicle = resolveMobileAsset({
            fileName: 'test.json', productName: '星享 V6E 宁德时代 41.86 DNC5031 高顶长轴版',
            vehicleModel: 'DNC5031', updatedAt: null, totalParams: 2, filledParams: 2,
            announceNos: [], admissionNos: [], manufacturerRaw: null, hasAdmissionInfo: false,
            approvalStatus: null, admissionLevelRaw: null, capacityRaw: '41.86 kWh',
            batteryBrandRaw: '宁德时代新能源科技股份有限公司',
        }, {}, {}, {});
        expect(vehicleListTitle(vehicle)).toBe('星享 V6E 高顶长轴版');
        expect(vehicleListTitle({ ...vehicle, isAliased: true })).toBe(vehicle.displayName);
        expect(vehicleListTitle({ ...vehicle, displayName: '星享 41.865 DNC5031A' })).toBe('星享 41.865 DNC5031A');
    });

    it('按来源取单位，续航和容积分开，缺项不补值', () => {
        expect(vehicleMetrics([
            { name: 'CLTC 综合工况续航（km）', value: '285 km' },
            { name: '货厢容积', value: 5.9, unit: 'm³' },
            { name: '尾板额定载质量（kg）', value: 500 },
            { name: '电池剩余电量', value: '10%' },
            { name: '额定载质量（kg）', value: null },
        ])).toMatchObject([
            { key: 'range', number: '285', unit: 'km' },
            { key: 'volume', number: '5.9', unit: 'm³' },
        ]);
        expect(vehicleMetrics([], '41.86 kWh')).toMatchObject([{ key: 'battery', number: '41.86', unit: 'kWh' }]);
    });

    it('分组直达会展开折叠项，点参数复制，全部恢复跨组阅读', () => {
        const copy = vi.fn();
        render(<VehicleGroups groups={[
            ['尺寸', [{ param: { name: '轴距', value: 3100 }, val: '3100' }]],
            ['三电', [{ param: { name: '电量', value: 50 }, val: '50' }]],
        ]} onCopy={copy} />);
        const nav = within(screen.getByRole('navigation'));
        fireEvent.click(screen.getByRole('button', { name: /尺寸.*项/ }));
        expect(screen.queryByText('轴距')).toBeNull();
        fireEvent.click(nav.getByText('尺寸'));
        fireEvent.click(screen.getByText('轴距'));
        expect(copy).toHaveBeenCalledWith('轴距', '3100');
        expect(screen.queryByText('电量')).toBeNull();
        fireEvent.click(nav.getByText('全部'));
        expect(screen.getByText('电量')).toBeInTheDocument();
    });

    it('车型详情能直达货箱和月台', () => {
        expect(ASSET_LAB_OPTIONS.map(item => item.id)).toEqual(expect.arrayContaining(['dock-fit', 'cargo-box']));
    });
});

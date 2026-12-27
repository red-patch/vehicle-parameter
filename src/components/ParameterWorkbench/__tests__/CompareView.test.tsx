import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildVehicleInstanceKey } from '../../../utils/vehicleInstance';
import type { SheetData } from '../../../types';
import type { VehicleStore } from '../../../store/vehicleStore';
import type { FieldGroupConfigItem } from '../../../utils/fieldLists';

let groups: FieldGroupConfigItem[] = [];

const mockState = {
  uploadedFiles: [] as SheetData[],
  assetFiles: [] as SheetData[],
  activeAssets: [] as string[],
  selectedProductNames: [] as string[],
  currentCompareProducts: [] as string[],
  setCompareProducts: vi.fn(),
  setPurifyProduct: vi.fn(),
  setRepairContext: vi.fn(),
  fieldGroupsVersion: 0,
  requiredBaselineGroupId: null as string | null,
  setRequiredBaselineGroupId: vi.fn(),
};

vi.mock('../../../store/vehicleStore', () => ({
  useVehicleStore: (selector: (state: VehicleStore) => unknown) => selector(mockState as unknown as VehicleStore),
}));

vi.mock('../../../utils/fieldLists', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/fieldLists')>();
  return {
    ...actual,
    getFieldGroupsSync: () => groups,
  };
});

afterEach(() => {
  cleanup();
  groups = [];
  mockState.uploadedFiles = [];
  mockState.assetFiles = [];
  mockState.activeAssets = [];
  mockState.selectedProductNames = [];
  mockState.currentCompareProducts = [];
  mockState.requiredBaselineGroupId = null;
  mockState.setCompareProducts.mockClear();
  mockState.setPurifyProduct.mockClear();
  mockState.setRepairContext.mockClear();
  mockState.setRequiredBaselineGroupId.mockClear();
});

describe('CompareView asset sync', () => {
  it('recomputes comparison rows when assetFiles are loaded after initial render', async () => {
    const { default: CompareView } = await import('../CompareView');
    const excelKey = buildVehicleInstanceKey('excel', 'a.xlsx', '车型A');
    const assetKey = buildVehicleInstanceKey('asset', 'a.json', '车型A资产');

    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '基础', name: '快充', value: '有', productName: '车型A', instanceKey: excelKey },
        ],
      },
    ];
    mockState.assetFiles = [];
    mockState.selectedProductNames = [excelKey, assetKey];
    mockState.currentCompareProducts = [excelKey, assetKey];

    const { rerender } = render(<CompareView />);

    expect(await screen.findByText('快充')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);

    mockState.assetFiles = [
      {
        fileName: 'a.json',
        rawHeaders: [],
        data: [
          { id: '2', group: '基础', name: '快充', value: '无', productName: '车型A资产', instanceKey: assetKey },
        ],
      },
    ];

    rerender(<CompareView />);

    await waitFor(() => {
      expect(screen.getByText('无')).toBeInTheDocument();
    });
  }, 15000);

  it('shows syncing state while selected asset data is still loading, then renders the comparison table', async () => {
    const { default: CompareView } = await import('../CompareView');
    const assetKey = buildVehicleInstanceKey('asset', 'a.json', '车型A资产');

    mockState.uploadedFiles = [];
    mockState.assetFiles = [];
    mockState.activeAssets = ['a.json'];
    mockState.selectedProductNames = [assetKey];
    mockState.currentCompareProducts = [assetKey];

    const { rerender } = render(<CompareView />);

    expect(screen.getByText('正在同步 1 款车型数据…')).toBeInTheDocument();

    mockState.assetFiles = [
      {
        fileName: 'a.json',
        rawHeaders: [],
        data: [
          { id: '2', group: '基础', name: '快充', value: '无', productName: '车型A资产', instanceKey: assetKey },
        ],
      },
    ];

    rerender(<CompareView />);

    await waitFor(() => {
      expect(screen.getByText('快充')).toBeInTheDocument();
      expect(screen.getByText('无')).toBeInTheDocument();
    });
  }, 15000);
});

describe('CompareView 按字段名合并', () => {
  const carA = buildVehicleInstanceKey('excel', 'a.xlsx', '车型A');
  const carB = buildVehicleInstanceKey('excel', 'b.xlsx', '车型B');

  /** 两台同源车：同一字段「迎风面积 (m²)」值一致，只是导入时归属总成不同 */
  const seedSameFieldDifferentGroups = () => {
    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '空气动力学', name: '迎风面积 (m²)', value: '3.33', productName: '车型A', instanceKey: carA },
        ],
      },
      {
        fileName: 'b.xlsx',
        rawHeaders: [],
        data: [
          { id: '2', group: '基础信息', name: '迎风面积 (m²)', value: '3.33', productName: '车型B', instanceKey: carB },
        ],
      },
    ];
    mockState.selectedProductNames = [carA, carB];
    mockState.currentCompareProducts = [carA, carB];
  };

  it('默认关闭时，同字段不同总成被拆成两行并判为差异', async () => {
    const { default: CompareView } = await import('../CompareView');
    seedSameFieldDifferentGroups();

    render(<CompareView />);

    await waitFor(() => expect(screen.getAllByText('迎风面积 (m²)').length).toBe(2));
  }, 15000);

  it('开启后，同字段跨总成合并为一行且判为一致', async () => {
    const { default: CompareView } = await import('../CompareView');
    seedSameFieldDifferentGroups();

    render(<CompareView />);

    const toggle = await screen.findByText('按字段名合并');
    fireEvent.click(toggle);

    await waitFor(() => {
      const diff = [...document.querySelectorAll('.ant-segmented-item-label')].find(el =>
        el.textContent?.startsWith('差异'),
      );
      expect(diff?.textContent).toBe('差异0');
    });

    const allSeg = [...document.querySelectorAll('.ant-segmented-item-label')].find(el =>
      el.textContent?.startsWith('全部'),
    );
    expect(allSeg).toBeTruthy();
    fireEvent.click(allSeg!);
    await waitFor(() => expect(screen.getAllByText('迎风面积 (m²)').length).toBe(1));
    expect(screen.getByText('多组')).toBeInTheDocument();
  }, 15000);
});

describe('CompareView 合并 key（分组+参数名）', () => {
  const excelKeyA = buildVehicleInstanceKey('excel', 'a.xlsx', '车型A');
  const excelKeyB = buildVehicleInstanceKey('excel', 'b.xlsx', '车型B');

  it('同名参数在不同分组下生成独立行，各自的值都展示', async () => {
    const { default: CompareView } = await import('../CompareView');
    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '红绿灯相机', name: '型号', value: 'CAM-A', productName: '车型A', instanceKey: excelKeyA },
          { id: '2', group: '超声波雷达', name: '型号', value: 'USS-B', productName: '车型A', instanceKey: excelKeyA },
        ],
      },
    ];
    mockState.selectedProductNames = [excelKeyA];
    mockState.currentCompareProducts = [excelKeyA];

    render(<CompareView />);

    expect(await screen.findByText('CAM-A')).toBeInTheDocument();
    expect(screen.getByText('USS-B')).toBeInTheDocument();
    expect(screen.getAllByText('型号').length).toBe(2);
  }, 15000);

  it('同分组同名的重复行，后面的空值不覆盖前面已填的值', async () => {
    const { default: CompareView } = await import('../CompareView');
    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '红绿灯相机', name: '型号', value: 'CAM-A', productName: '车型A', instanceKey: excelKeyA },
          { id: '2', group: '红绿灯相机', name: '型号', value: '', productName: '车型A', instanceKey: excelKeyA },
        ],
      },
    ];
    mockState.selectedProductNames = [excelKeyA];
    mockState.currentCompareProducts = [excelKeyA];

    render(<CompareView />);

    await screen.findByText('型号');
    expect(screen.getByText('CAM-A')).toBeInTheDocument();
  }, 15000);

  it('双车对比时不同总成的同名参数按分组配对，不再错位比较', async () => {
    const { default: CompareView } = await import('../CompareView');
    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '红绿灯相机', name: '型号', value: 'CAM-A', productName: '车型A', instanceKey: excelKeyA },
          { id: '2', group: '超声波雷达', name: '型号', value: 'USS-A', productName: '车型A', instanceKey: excelKeyA },
        ],
      },
      {
        fileName: 'b.xlsx',
        rawHeaders: [],
        data: [
          { id: '3', group: '红绿灯相机', name: '型号', value: 'CAM-B', productName: '车型B', instanceKey: excelKeyB },
          { id: '4', group: '超声波雷达', name: '型号', value: 'USS-B', productName: '车型B', instanceKey: excelKeyB },
        ],
      },
    ];
    mockState.selectedProductNames = [excelKeyA, excelKeyB];
    mockState.currentCompareProducts = [excelKeyA, excelKeyB];

    render(<CompareView />);

    await waitFor(() => {
      expect(screen.getByText('CAM-A')).toBeInTheDocument();
      expect(screen.getByText('CAM-B')).toBeInTheDocument();
      expect(screen.getByText('USS-A')).toBeInTheDocument();
      expect(screen.getByText('USS-B')).toBeInTheDocument();
    });
    expect(screen.getAllByText('型号').length).toBe(2);
  }, 15000);
});

describe('CompareView 必填基准（字段组驱动）', () => {
  const keyA = buildVehicleInstanceKey('excel', 'a.xlsx', '车型A');
  const keyB = buildVehicleInstanceKey('excel', 'b.xlsx', '车型B');

  const headerTexts = () => [...document.querySelectorAll('.ant-table-thead th')].map(th => th.textContent?.trim() ?? '');
  const segmentedTexts = () => [...document.querySelectorAll('.ant-segmented-item')].map(el => el.textContent?.trim() ?? '');

  beforeEach(() => {
    groups = [
      { id: 'g1', name: '准入模板', fields: ['车厢材质', '钢板弹簧片数'], required: ['车厢材质'] },
    ];
    mockState.uploadedFiles = [
      {
        fileName: 'a.xlsx',
        rawHeaders: [],
        data: [
          { id: '1', group: '车身', name: '车厢材质', value: '铁平板', productName: '车型A', instanceKey: keyA },
          { id: '2', group: '车身', name: '钢板弹簧片数', value: '3/5+2', productName: '车型A', instanceKey: keyA },
        ],
      },
      {
        fileName: 'b.xlsx',
        rawHeaders: [],
        data: [
          { id: '3', group: '车身', name: '车厢材质', value: '复合板', productName: '车型B', instanceKey: keyB },
          { id: '4', group: '车身', name: '钢板弹簧片数', value: '4/5+2', productName: '车型B', instanceKey: keyB },
        ],
      },
    ];
    mockState.selectedProductNames = [keyA, keyB];
    mockState.currentCompareProducts = [keyA, keyB];
  });

  it('没选字段组时不出现必填列，也没有「必填」分段', async () => {
    const { default: CompareView } = await import('../CompareView');
    render(<CompareView />);
    await screen.findByText('车厢材质');

    expect(headerTexts()).not.toContain('必填');
    expect(segmentedTexts().some(t => t.startsWith('必填'))).toBe(false);
  });

  it('选了字段组：出现必填列，且只有组内勾过必填的行标「是」', async () => {
    mockState.requiredBaselineGroupId = 'g1';
    const { default: CompareView } = await import('../CompareView');
    render(<CompareView />);
    await screen.findByText('车厢材质');

    expect(headerTexts()).toContain('必填');
    expect(segmentedTexts().some(t => t.startsWith('必填'))).toBe(true);

    const rowOf = (name: string) => screen.getByText(name).closest('tr')!;
    expect(rowOf('车厢材质').textContent).toContain('是');
    expect(rowOf('钢板弹簧片数').textContent).not.toContain('是');
  });

  it('在「必填」分段上取消基准：视图回落到全部，而不是留一张空表', async () => {
    mockState.requiredBaselineGroupId = 'g1';
    const { default: CompareView } = await import('../CompareView');
    const { rerender } = render(<CompareView />);
    await screen.findByText('车厢材质');

    const requiredSeg = [...document.querySelectorAll('.ant-segmented-item')]
      .find(el => el.textContent?.startsWith('必填')) as HTMLElement;
    fireEvent.click(requiredSeg);
    await screen.findByText('车厢材质');
    expect(screen.queryByText('钢板弹簧片数')).toBeNull();

    fireEvent.click(screen.getByText('清除筛选'));
    expect(mockState.setRequiredBaselineGroupId).toHaveBeenCalledWith(null);
    mockState.requiredBaselineGroupId = null;
    rerender(<CompareView />);

    expect(segmentedTexts().some(t => t.startsWith('必填'))).toBe(false);
    await screen.findByText('钢板弹簧片数');
  });
});

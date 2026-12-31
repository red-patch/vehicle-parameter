import { compactMobileCompareLabel, type ResolvedMobileAsset } from '../assetHelpers';
import { formatParamValue } from '../compareReport';
import type { MobileAssetParam } from '../types';

// 只移走已单列显示的完整字段，避免将 V6、年份、轴距等车名片段当成电量。
export function vehicleListTitle(vehicle: ResolvedMobileAsset) {
    const { asset, displayName, isAliased, capacityLabel } = vehicle;
    const title = compactMobileCompareLabel(displayName, isAliased);
    if (isAliased) return title;
    const capacity = capacityLabel?.match(/^(\d+\.\d+)\s*kWh$/i)?.[1];
    const battery = vehicle.batteryBrand && compactMobileCompareLabel(vehicle.batteryBrand);
    const parts = title.split(/\s+/);
    return parts.filter((part, i) => {
        if (part === asset.vehicleModel || part === battery) return false;
        if (!capacity || i === 0) return true;
        if (part === capacity || part.toLowerCase() === capacity + 'kwh') return false;
        return !(part.toLowerCase() === 'kwh' && parts[i - 1] === capacity);
    }).join(' ') || title;
}

const specs = [
    { key: 'battery', label: '电池电量', match: /^(?:动力)?(?:蓄)?电池(?:包|系统)?(?:总)?电量$|^电量$/ },
    { key: 'range', label: '续航里程', match: /^(?:(?:CLTC(?:-?[PC])?|WLTP|NEDC)\s*)?(?:综合)?(?:工况)?(?:纯电动?)?(?:续航|续驶)(?:里程)?$/i },
    { key: 'volume', label: '货厢容积', match: /^货[箱厢](?:内部)?容积$/ },
    { key: 'payload', label: '额定载质量', match: /^额定载质量$/ },
] as const;

export function vehicleMetrics(params: MobileAssetParam[], capacity?: string | null) {
    return specs.flatMap(({ key, label, match }) => {
        const hit = params.find(p => match.test(p.name?.split(/[（(]/)[0].trim()) && formatParamValue(p.value));
        const value = (key === 'battery' && capacity) || (hit && formatParamValue(hit.value));
        if (!value) return [];
        const numeric = value.trim().match(/^([\d.,]+)\s*(kWh|km|m³|m3|kg|t)?$/i);
        const fieldUnit = hit?.unit?.trim() || hit?.name.match(/[（(](kWh|km|m³|m3|kg|t)[）)]/i)?.[1];
        const cycle = hit?.name.match(/^(CLTC(?:-?[PC])?|WLTP|NEDC)\b/i)?.[1];
        return [{
            key, label: cycle ? cycle + ' 续航' : label,
            number: numeric?.[1] ?? value,
            unit: numeric ? numeric[2] ?? fieldUnit : undefined,
        }];
    });
}

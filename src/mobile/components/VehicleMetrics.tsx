import { useMemo } from 'react';
import type { MobileAssetParam } from '../types';
import { vehicleMetrics } from './vehicleReading';

const icons = {
    battery: 'M20 9v6m-3-9H3v12h14zM11 9l-3 3h4l-3 3',
    range: 'M3 20 8 4m13 16L16 4m-4 1v3m0 4v2m0 4v2',
    volume: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
    payload: 'M6 9h12l3 12H3zM15 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
};

interface Props {
    params: MobileAssetParam[];
    capacity?: string | null;
    onCopy: (name: string, value: string) => void;
}

export function VehicleMetrics({ params, capacity, onCopy }: Props) {
    const metrics = useMemo(() => vehicleMetrics(params, capacity), [params, capacity]);
    if (!metrics.length) return null;

    return (
        <section className="m-vehicle-metrics" aria-label="核心指标速览">
            {metrics.map(({ key, label, number, unit }) => (
                <button type="button" key={key} onClick={() => onCopy(label, unit ? number + ' ' + unit : number)}>
                    <span>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                            <path d={icons[key]} />
                        </svg>
                        {label}
                    </span>
                    <strong>{number}</strong>{unit && <small>{unit}</small>}
                </button>
            ))}
        </section>
    );
}

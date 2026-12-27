import type { DockFitTransferPayload } from '../../types/moduleBridge';
import type {
    DimensionAnnotation,
    SurveyManifestV1,
    SurveySubject,
} from '../../utils/fieldSurvey/types';

function toMm(value: number, unit: DimensionAnnotation['unit']): number | null {
    if (!Number.isFinite(value) || value <= 0) return null;
    if (unit === 'mm') return Math.round(value);
    if (unit === 'cm') return Math.round(value * 10);
    if (unit === 'm') return Math.round(value * 1000);
    return null;
}

type DockNumericField =
    | 'bayDockHeightMm'
    | 'bayOpeningWidthMm'
    | 'bayUnderClearanceDepthMm'
    | 'bayUnderClearanceHeightMm'
    | 'platformHeightMm'
    | 'tailgateLengthMm'
    | 'tailgateWidthMm';

const CHECKLIST_KEY_MAP: Record<string, { field: DockNumericField; label: string }> = {
    'bay.dockHeightMm': { field: 'bayDockHeightMm', label: '月台台面高' },
    'bay.openingWidthMm': { field: 'bayOpeningWidthMm', label: '泊位开口宽' },
    'bay.underClearanceDepthMm': { field: 'bayUnderClearanceDepthMm', label: '地坑避让深' },
    'bay.underClearanceHeightMm': { field: 'bayUnderClearanceHeightMm', label: '地坑避让高' },
    'vehicle.cargoFloorHeightMm': { field: 'platformHeightMm', label: '货台离地高' },
    'tailgate.lengthMm': { field: 'tailgateLengthMm', label: '尾板长' },
    'tailgate.widthMm': { field: 'tailgateWidthMm', label: '尾板宽' },
};

function matchFieldByLabel(label?: string): { field: DockNumericField; label: string } | null {
    const s = (label ?? '').trim();
    if (!s) return null;
    if (/月台.*高|台面.*高/.test(s)) return { field: 'bayDockHeightMm', label: '月台台面高' };
    if (/开口.*宽|门框.*净?宽|泊位.*宽/.test(s)) return { field: 'bayOpeningWidthMm', label: '泊位开口宽' };
    if (/地坑.*深|避让.*深/.test(s)) return { field: 'bayUnderClearanceDepthMm', label: '地坑避让深' };
    if (/避让.*高|地坑.*高/.test(s)) return { field: 'bayUnderClearanceHeightMm', label: '地坑避让高' };
    if (/货台.*高|尾门.*高/.test(s)) return { field: 'platformHeightMm', label: '货台离地高' };
    if (/尾板.*长/.test(s)) return { field: 'tailgateLengthMm', label: '尾板长' };
    if (/尾板.*宽/.test(s)) return { field: 'tailgateWidthMm', label: '尾板宽' };
    return null;
}

export interface SurveyDockBridgeResult {
    payload: DockFitTransferPayload;
    matchedCount: number;
    labels: string[];
}

/**
 * 从现场调研分组抽取绑定 `dock_fit_v1` 或可识别关键词的实测尺寸（排除标废媒体），
 * 组装单向只读传输载荷直通月台适配 3D 仿真。
 */
export function extractDockFitTransferFromSurveySubject(
    project: SurveyManifestV1,
    subject: SurveySubject,
): SurveyDockBridgeResult {
    const mediaIds = new Set<string>(subject.looseMediaIds ?? []);
    for (const m of Object.values(project.media)) {
        if (m.subjectId === subject.id) {
            mediaIds.add(m.id);
        }
    }
    for (const view of subject.anchorViews ?? []) {
        mediaIds.add(view.mediaId);
        for (const pin of view.pins ?? []) {
            for (const mid of pin.mediaIds ?? []) {
                mediaIds.add(mid);
            }
        }
    }

    const payload: DockFitTransferPayload = {
        sourceLabel: `现场调研 · ${project.title} / ${subject.name}`,
        stationName: project.title,
        bayCode: subject.name,
    };
    const matchedLabels: string[] = [];
    const filledFields = new Set<DockNumericField>();

    for (const mid of mediaIds) {
        const media = project.media[mid];
        if (!media || media.excluded) continue;
        for (const dim of media.dimensions ?? []) {
            if (dim.value === null || dim.value === undefined) continue;
            const mm = toMm(dim.value, dim.unit);
            if (mm === null) continue;

            const mapped =
                (dim.checklistFieldKey ? CHECKLIST_KEY_MAP[dim.checklistFieldKey] : null) ??
                matchFieldByLabel(dim.label);
            if (!mapped || filledFields.has(mapped.field)) continue;

            payload[mapped.field] = mm;
            filledFields.add(mapped.field);
            matchedLabels.push(`${mapped.label} ${mm} mm`);
        }
    }

    return {
        payload,
        matchedCount: filledFields.size,
        labels: matchedLabels,
    };
}

/** 判断分组是否有可展示的「送入月台适配」入口（显式绑定模板或已存在可识别尺寸） */
export function shouldShowDockFitAction(
    project: SurveyManifestV1,
    subject: SurveySubject,
): boolean {
    if (subject.checklistTemplateId === 'dock_fit_v1') return true;
    return extractDockFitTransferFromSurveySubject(project, subject).matchedCount > 0;
}

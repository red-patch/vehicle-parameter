import {
    computeChassisPreview,
    resolveBoxGeometry,
    validateScheme,
} from '../../../src/utils/cargoBox/boxModel';
import { scanDoorCollisions } from '../../../src/utils/cargoBox/collision';
import { evaluateOpeningMetrics } from '../../../src/utils/cargoBox/doorKinematics';
import {
    computeMeasurementReport,
    solveMaxInscribedCuboid,
} from '../../../src/utils/cargoBox/measurements';
import type {
    AxisTriple,
    BoxDimensions,
    CargoScheme,
    ChassisPreviewConfig,
    CompartmentSpec,
    DoorFrameSpec,
    DoorLeafSpec,
    DoorOpening,
    DoorType,
    DriveMode,
    EnvObject,
    HingeSide,
    HorizontalAnchor,
    InternalMember,
    MemberEndBinding,
    MemberKind,
    MemberSide,
    OpenDirection,
    ResolvedBoxGeometry,
    RollerHousingType,
    SchemeVersion,
    UnfoldRef,
    VerticalAnchor,
    VolumeBreakdownConfig,
    WallFace,
    WallThicknesses,
} from '../../../src/utils/cargoBox/types';

export const MAX_AUTO_VERSIONS = 20;

export interface BoxPatchSpec {
    driveMode?: DriveMode;
    inner?: Partial<AxisTriple>;
    outer?: Partial<AxisTriple>;
    measuredInner?: Partial<AxisTriple>;
    measuredOuter?: Partial<AxisTriple>;
    modelingBasis?: Partial<Record<'x' | 'y' | 'z', 'inner' | 'outer'>>;
    uniformThicknessMm?: number;
    thickness?: Partial<WallThicknesses>;
    floorHeightMm?: number;
    compartments?: CompartmentSpec[];
}

export interface DoorSpec {
    id?: string;
    code?: string;
    label?: string;
    face: WallFace;
    doorType: DoorType;
    hAnchor?: HorizontalAnchor;
    hOffsetMm?: number;
    vAnchor?: VerticalAnchor;
    vOffsetMm?: number;
    widthMm?: number;
    heightMm?: number;
    frame?: Partial<DoorFrameSpec>;
    leafThicknessMm?: number;
    hingeSide?: HingeSide;
    hingeOffsetMm?: number;
    openDirection?: OpenDirection;
    maxOpenAngleDeg?: number;
    maxTravelMm?: number;
    roofParticipationMm?: number;
    gullwingHingeAtOuterRoof?: boolean;
    slideDirection?: 1 | -1;
    rollerHousing?: {
        type: RollerHousingType;
        depthMm: number;
        heightMm: number;
    };
    openRatio?: number;
    groupId?: string;
    unfoldRef?: UnfoldRef;
    minEdgeMarginMm?: number;
    hidden?: boolean;
}

export interface MemberSpec {
    id?: string;
    label?: string;
    kind: MemberKind;
    side?: MemberSide;
    xBinding?: MemberEndBinding;
    xStartMm?: number;
    xEndMm?: number;
    yStartMm?: number;
    yEndMm?: number;
    depthMm?: number;
    zBottomMm?: number;
    heightMm?: number;
    count?: number;
    verticalGapMm?: number;
    isIrregular?: boolean;
    slopeCutMm?: number;
    hidden?: boolean;
}

const DOOR_TYPE_LABELS: Record<DoorType, string> = {
    swing_double: '对开门',
    swing_single: '单开门',
    gullwing: '飞翼门',
    flip_up: '上掀门',
    drop_down: '下翻门',
    roller: '卷帘门',
    sliding: '侧滑门',
};

const FACE_LABELS: Record<WallFace, string> = {
    rear: '尾部',
    front: '前部',
    left: '左侧',
    right: '右侧',
    roof: '顶部',
};

const FACE_CODE_PREFIX: Record<WallFace, string> = {
    rear: 'R',
    front: 'F',
    left: 'L',
    right: 'S',
    roof: 'T',
};

const MEMBER_KIND_DEFAULTS: Record<MemberKind, {
    label: string;
    side: MemberSide;
    xBinding: MemberEndBinding;
    depthMm: number;
    zBottomMm: number;
    heightMm: number;
}> = {
    cargo_rail: { label: '管货槽', side: 'both', xBinding: 'full_length', depthMm: 100, zBottomMm: 800, heightMm: 100 },
    bumper_strip: { label: '防撞条', side: 'both', xBinding: 'full_length', depthMm: 30, zBottomMm: 200, heightMm: 120 },
    rib: { label: '加强筋', side: 'both', xBinding: 'full_length', depthMm: 40, zBottomMm: 600, heightMm: 60 },
    pillar: { label: '立柱', side: 'both', xBinding: 'fixed', depthMm: 60, zBottomMm: 0, heightMm: 1900 },
    wheel_arch: { label: '轮包', side: 'both', xBinding: 'fixed', depthMm: 220, zBottomMm: 0, heightMm: 320 },
    front_bump: { label: '前凸包', side: 'center', xBinding: 'flush_front', depthMm: 200, zBottomMm: 0, heightMm: 400 },
    roof_beam: { label: '顶横梁', side: 'center', xBinding: 'fixed', depthMm: 80, zBottomMm: 1840, heightMm: 60 },
    evaporator: { label: '冷机蒸发器', side: 'center', xBinding: 'flush_front', depthMm: 320, zBottomMm: 1580, heightMm: 300 },
    frame_protrusion: { label: '内凸门框', side: 'left', xBinding: 'fixed', depthMm: 40, zBottomMm: 0, heightMm: 1800 },
    raised_floor: { label: '局部抬高地板', side: 'center', xBinding: 'fixed', depthMm: 100, zBottomMm: 0, heightMm: 100 },
    partition: { label: '分仓隔断', side: 'center', xBinding: 'fixed', depthMm: 60, zBottomMm: 0, heightMm: 1900 },
    custom_box: { label: '自定义块', side: 'free', xBinding: 'fixed', depthMm: 200, zBottomMm: 0, heightMm: 500 },
    sloped_prism: { label: '斜面凸体', side: 'both', xBinding: 'fixed', depthMm: 150, zBottomMm: 0, heightMm: 400 },
};

function sanitizeShortId(prefix: string, raw?: string): string {
    if (raw && raw.trim()) {
        const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
        if (cleaned) return cleaned;
    }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function nextDoorCode(face: WallFace, existingDoors: DoorOpening[]): string {
    const prefix = FACE_CODE_PREFIX[face];
    const used = new Set(existingDoors.map(d => d.code.toUpperCase()));
    for (let i = 1; i <= 99; i++) {
        const candidate = `${prefix}${i}`;
        if (!used.has(candidate)) return candidate;
    }
    return `${prefix}${existingDoors.length + 1}`;
}

function faceInnerSpan(face: WallFace, boxGeo: ResolvedBoxGeometry): { spanW: number; spanH: number } {
    if (face === 'rear' || face === 'front') {
        return { spanW: boxGeo.inner.width, spanH: boxGeo.inner.height };
    }
    if (face === 'roof') {
        return { spanW: boxGeo.inner.length, spanH: boxGeo.inner.width };
    }
    return { spanW: boxGeo.inner.length, spanH: boxGeo.inner.height };
}

function defaultLeavesForDoor(
    doorId: string,
    label: string,
    face: WallFace,
    doorType: DoorType,
    spec: DoorSpec,
): DoorLeafSpec[] {
    const isEndFace = face === 'rear' || face === 'front';
    const openDirection: OpenDirection = spec.openDirection ?? 'outward';
    const openRatio = spec.openRatio !== undefined ? Math.max(0, Math.min(1, spec.openRatio)) : 0;

    if (doorType === 'swing_double') {
        const thick = spec.leafThicknessMm ?? 45;
        const maxAngle = spec.maxOpenAngleDeg ?? (isEndFace ? 270 : 180);
        const hingeOffset = spec.hingeOffsetMm ?? 10;
        const sides: [HingeSide, string, string][] = isEndFace
            ? [['left', 'L', '左扇'], ['right', 'R', '右扇']]
            : [['front', 'F', '前扇'], ['rear', 'R', '后扇']];
        return sides.map(([side, suffix, leafLabel]) => ({
            id: `${doorId}-${suffix}`,
            label: leafLabel,
            widthRatio: 1,
            thicknessMm: thick,
            hingeSide: side,
            hingeOffsetMm: hingeOffset,
            openDirection,
            maxOpenAngleDeg: maxAngle,
            maxTravelMm: 0,
            openRatio,
        }));
    }

    if (doorType === 'gullwing') {
        return [{
            id: `${doorId}-leaf`,
            label: `${label}扇`,
            widthRatio: 1,
            thicknessMm: spec.leafThicknessMm ?? 40,
            hingeSide: spec.hingeSide ?? 'top',
            hingeOffsetMm: spec.hingeOffsetMm ?? 0,
            openDirection,
            maxOpenAngleDeg: spec.maxOpenAngleDeg ?? 90,
            maxTravelMm: 0,
            roofParticipationMm: spec.roofParticipationMm ?? 450,
            gullwingHingeAtOuterRoof: spec.gullwingHingeAtOuterRoof ?? true,
            openRatio,
        }];
    }

    if (doorType === 'flip_up') {
        return [{
            id: `${doorId}-leaf`,
            label: `${label}扇`,
            widthRatio: 1,
            thicknessMm: spec.leafThicknessMm ?? 40,
            hingeSide: spec.hingeSide ?? 'top',
            hingeOffsetMm: spec.hingeOffsetMm ?? 0,
            openDirection,
            maxOpenAngleDeg: spec.maxOpenAngleDeg ?? 95,
            maxTravelMm: 0,
            openRatio,
        }];
    }

    if (doorType === 'drop_down') {
        return [{
            id: `${doorId}-leaf`,
            label: `${label}扇`,
            widthRatio: 1,
            thicknessMm: spec.leafThicknessMm ?? 40,
            hingeSide: spec.hingeSide ?? 'bottom',
            hingeOffsetMm: spec.hingeOffsetMm ?? 0,
            openDirection,
            maxOpenAngleDeg: spec.maxOpenAngleDeg ?? 90,
            maxTravelMm: 0,
            openRatio,
        }];
    }

    if (doorType === 'roller') {
        const housing = spec.rollerHousing ?? {
            type: 'internal_top' as RollerHousingType,
            depthMm: 220,
            heightMm: 220,
        };
        const defaultTravel = Math.max(400, (spec.heightMm ?? 1800) - 100);
        return [{
            id: `${doorId}-leaf`,
            label: `${label}帘`,
            widthRatio: 1,
            thicknessMm: spec.leafThicknessMm ?? 25,
            hingeSide: 'top',
            hingeOffsetMm: 0,
            openDirection: 'inward',
            maxOpenAngleDeg: 0,
            maxTravelMm: spec.maxTravelMm ?? defaultTravel,
            rollerHousing: housing,
            openRatio,
        }];
    }

    if (doorType === 'sliding') {
        const defaultTravel = Math.max(400, (spec.widthMm ?? 1200) - 100);
        return [{
            id: `${doorId}-leaf`,
            label: `${label}扇`,
            widthRatio: 1,
            thicknessMm: spec.leafThicknessMm ?? 45,
            hingeSide: spec.hingeSide ?? (isEndFace ? 'left' : 'front'),
            hingeOffsetMm: spec.hingeOffsetMm ?? 0,
            openDirection: 'outward',
            maxOpenAngleDeg: 0,
            maxTravelMm: spec.maxTravelMm ?? defaultTravel,
            slideDirection: spec.slideDirection ?? 1,
            openRatio,
        }];
    }

    // swing_single
    return [{
        id: `${doorId}-leaf`,
        label: `${label}扇`,
        widthRatio: 1,
        thicknessMm: spec.leafThicknessMm ?? 40,
        hingeSide: spec.hingeSide ?? (isEndFace ? 'left' : 'front'),
        hingeOffsetMm: spec.hingeOffsetMm ?? 5,
        openDirection,
        maxOpenAngleDeg: spec.maxOpenAngleDeg ?? 180,
        maxTravelMm: 0,
        openRatio,
    }];
}

/** 高层门洞简写 → 完整 DoorOpening */
export function buildDoorOpeningFromSpec(
    spec: DoorSpec,
    boxGeo: ResolvedBoxGeometry,
    existingDoors: DoorOpening[],
): DoorOpening {
    const id = sanitizeShortId('door', spec.id);
    const existing = existingDoors.find(d => d.id === id);
    const face = spec.face;
    const doorType = spec.doorType;
    const { spanW, spanH } = faceInnerSpan(face, boxGeo);

    const code = spec.code?.trim() || existing?.code || nextDoorCode(face, existingDoors);
    const label = spec.label?.trim() || existing?.label || `${FACE_LABELS[face]}${DOOR_TYPE_LABELS[doorType]}`;

    const isEndFace = face === 'rear' || face === 'front';
    const defaultWidth = isEndFace
        ? Math.max(400, spanW - 100)
        : doorType === 'gullwing'
            ? Math.min(1800, Math.max(600, spanW - 200))
            : Math.min(1600, Math.max(600, Math.round(spanW * 0.45)));
    const defaultHeight = Math.max(400, spanH - 50);

    const widthMm = spec.widthMm ?? existing?.structWidthMm ?? defaultWidth;
    const heightMm = spec.heightMm ?? existing?.structHeightMm ?? defaultHeight;

    const frameBase: DoorFrameSpec = existing?.frame ?? (doorType === 'gullwing' || doorType === 'swing_single'
        ? { leftMm: 35, rightMm: 35, topMm: 35, bottomMm: 20, sillHeightMm: 20, innerProtrusionMm: 0 }
        : doorType === 'flip_up' || doorType === 'drop_down'
            ? { leftMm: 30, rightMm: 30, topMm: 30, bottomMm: 30, sillHeightMm: 0, innerProtrusionMm: 0 }
            : { leftMm: 40, rightMm: 40, topMm: 40, bottomMm: 20, sillHeightMm: 20, innerProtrusionMm: 0 });

    const frame: DoorFrameSpec = {
        leftMm: spec.frame?.leftMm ?? frameBase.leftMm,
        rightMm: spec.frame?.rightMm ?? frameBase.rightMm,
        topMm: spec.frame?.topMm ?? frameBase.topMm,
        bottomMm: spec.frame?.bottomMm ?? frameBase.bottomMm,
        sillHeightMm: spec.frame?.sillHeightMm ?? frameBase.sillHeightMm,
        innerProtrusionMm: spec.frame?.innerProtrusionMm ?? frameBase.innerProtrusionMm,
    };

    const hAnchor: HorizontalAnchor = spec.hAnchor
        ?? existing?.hAnchor
        ?? (isEndFace ? 'center' : 'front');
    const hOffsetMm = spec.hOffsetMm
        ?? existing?.hOffsetMm
        ?? (hAnchor === 'center' ? 0 : 100);
    const vAnchor: VerticalAnchor = spec.vAnchor
        ?? existing?.vAnchor
        ?? (doorType === 'flip_up' ? 'roof' : 'floor');
    const vOffsetMm = spec.vOffsetMm
        ?? existing?.vOffsetMm
        ?? (doorType === 'flip_up' ? 50 : 0);

    const leaves = existing && existing.doorType === doorType
        ? existing.leaves.map(leaf => ({
            ...leaf,
            thicknessMm: spec.leafThicknessMm ?? leaf.thicknessMm,
            hingeSide: existing.leaves.length === 1 && spec.hingeSide ? spec.hingeSide : leaf.hingeSide,
            hingeOffsetMm: spec.hingeOffsetMm ?? leaf.hingeOffsetMm,
            openDirection: spec.openDirection ?? leaf.openDirection,
            maxOpenAngleDeg: spec.maxOpenAngleDeg ?? leaf.maxOpenAngleDeg,
            maxTravelMm: spec.maxTravelMm ?? leaf.maxTravelMm,
            roofParticipationMm: spec.roofParticipationMm ?? leaf.roofParticipationMm,
            gullwingHingeAtOuterRoof: spec.gullwingHingeAtOuterRoof ?? leaf.gullwingHingeAtOuterRoof,
            slideDirection: spec.slideDirection ?? leaf.slideDirection,
            rollerHousing: spec.rollerHousing ?? leaf.rollerHousing,
            openRatio: spec.openRatio !== undefined ? Math.max(0, Math.min(1, spec.openRatio)) : leaf.openRatio,
        }))
        : defaultLeavesForDoor(id, label, face, doorType, { ...spec, widthMm, heightMm });

    return {
        id,
        code,
        label,
        face,
        doorType,
        hAnchor,
        hOffsetMm,
        vAnchor,
        vOffsetMm,
        structWidthMm: widthMm,
        structHeightMm: heightMm,
        frame,
        leaves,
        groupId: spec.groupId ?? existing?.groupId,
        unfoldRef: spec.unfoldRef ?? existing?.unfoldRef ?? (doorType === 'gullwing' ? 'outer' : undefined),
        minEdgeMarginMm: spec.minEdgeMarginMm ?? existing?.minEdgeMarginMm,
        hidden: spec.hidden ?? existing?.hidden,
    };
}

/** 高层构件简写 → 完整 InternalMember */
export function buildInternalMemberFromSpec(
    spec: MemberSpec,
    boxGeo: ResolvedBoxGeometry,
    existingMembers: InternalMember[],
): InternalMember {
    const id = sanitizeShortId('mem', spec.id);
    const existing = existingMembers.find(m => m.id === id);
    const defaults = MEMBER_KIND_DEFAULTS[spec.kind];
    const side: MemberSide = spec.side ?? existing?.side ?? defaults.side;
    const xBinding: MemberEndBinding = spec.xBinding ?? existing?.xBinding ?? defaults.xBinding;
    const depthMm = spec.depthMm ?? existing?.depthMm ?? defaults.depthMm;
    const heightMm = spec.heightMm ?? existing?.heightMm ?? (
        spec.kind === 'pillar' || spec.kind === 'partition'
            ? boxGeo.inner.height
            : defaults.heightMm
    );
    const zBottomMm = spec.zBottomMm ?? existing?.zBottomMm ?? (
        spec.kind === 'roof_beam'
            ? Math.max(0, boxGeo.inner.height - heightMm)
            : spec.kind === 'evaporator'
                ? Math.max(0, boxGeo.inner.height - heightMm - 20)
                : defaults.zBottomMm
    );

    const xStartMm = spec.xStartMm ?? existing?.xStartMm ?? (
        xBinding === 'full_length' || xBinding === 'flush_front'
            ? 0
            : xBinding === 'flush_rear'
                ? Math.max(0, boxGeo.inner.length - depthMm)
                : Math.round(boxGeo.inner.length * 0.25)
    );
    const xEndMm = spec.xEndMm ?? existing?.xEndMm ?? (
        xBinding === 'full_length'
            ? boxGeo.inner.length
            : xBinding === 'flush_rear'
                ? boxGeo.inner.length
                : xStartMm + Math.max(100, depthMm)
    );
    const yStartMm = spec.yStartMm ?? existing?.yStartMm ?? 0;
    const yEndMm = spec.yEndMm ?? existing?.yEndMm ?? (
        side === 'center' ? boxGeo.inner.width : Math.min(boxGeo.inner.width, depthMm)
    );

    return {
        id,
        label: spec.label?.trim() || existing?.label || defaults.label,
        kind: spec.kind,
        side,
        xBinding,
        xStartMm,
        xEndMm,
        yStartMm,
        yEndMm,
        depthMm,
        zBottomMm,
        heightMm,
        count: spec.count ?? existing?.count ?? 1,
        verticalGapMm: spec.verticalGapMm ?? existing?.verticalGapMm ?? 0,
        isIrregular: spec.isIrregular ?? existing?.isIrregular,
        slopeCutMm: spec.slopeCutMm ?? existing?.slopeCutMm,
        hidden: spec.hidden ?? existing?.hidden,
    };
}

/** 增量更新箱体尺寸并同步关联输入 */
export function applyBoxPatch(prevBox: BoxDimensions, patch: BoxPatchSpec): BoxDimensions {
    const thickness: WallThicknesses = {
        front: patch.thickness?.front ?? patch.uniformThicknessMm ?? prevBox.thickness.front,
        rear: patch.thickness?.rear ?? patch.uniformThicknessMm ?? prevBox.thickness.rear,
        left: patch.thickness?.left ?? patch.uniformThicknessMm ?? prevBox.thickness.left,
        right: patch.thickness?.right ?? patch.uniformThicknessMm ?? prevBox.thickness.right,
        floor: patch.thickness?.floor ?? patch.uniformThicknessMm ?? prevBox.thickness.floor,
        roof: patch.thickness?.roof ?? patch.uniformThicknessMm ?? prevBox.thickness.roof,
    };
    const tx = thickness.front + thickness.rear;
    const ty = thickness.left + thickness.right;
    const tz = thickness.floor + thickness.roof;

    let driveMode: DriveMode = patch.driveMode ?? prevBox.driveMode;
    if (!patch.driveMode && patch.outer && !patch.inner) {
        driveMode = 'outer';
    } else if (!patch.driveMode && patch.inner && !patch.outer) {
        driveMode = 'inner';
    }

    let innerInput: AxisTriple = {
        length: patch.inner?.length ?? prevBox.innerInput.length,
        width: patch.inner?.width ?? prevBox.innerInput.width,
        height: patch.inner?.height ?? prevBox.innerInput.height,
    };
    let outerInput: AxisTriple = {
        length: patch.outer?.length ?? prevBox.outerInput.length,
        width: patch.outer?.width ?? prevBox.outerInput.width,
        height: patch.outer?.height ?? prevBox.outerInput.height,
    };

    if (driveMode === 'outer') {
        innerInput = {
            length: Math.max(0, outerInput.length - tx),
            width: Math.max(0, outerInput.width - ty),
            height: Math.max(0, outerInput.height - tz),
        };
    } else if (driveMode === 'inner') {
        outerInput = {
            length: innerInput.length + tx,
            width: innerInput.width + ty,
            height: innerInput.height + tz,
        };
    }

    return {
        driveMode,
        innerInput,
        outerInput,
        measuredInner: {
            length: patch.measuredInner?.length ?? prevBox.measuredInner.length,
            width: patch.measuredInner?.width ?? prevBox.measuredInner.width,
            height: patch.measuredInner?.height ?? prevBox.measuredInner.height,
        },
        measuredOuter: {
            length: patch.measuredOuter?.length ?? prevBox.measuredOuter.length,
            width: patch.measuredOuter?.width ?? prevBox.measuredOuter.width,
            height: patch.measuredOuter?.height ?? prevBox.measuredOuter.height,
        },
        modelingBasis: {
            x: patch.modelingBasis?.x ?? prevBox.modelingBasis.x,
            y: patch.modelingBasis?.y ?? prevBox.modelingBasis.y,
            z: patch.modelingBasis?.z ?? prevBox.modelingBasis.z,
        },
        thickness,
        floorHeightMm: patch.floorHeightMm ?? prevBox.floorHeightMm,
        compartments: patch.compartments ?? prevBox.compartments,
    };
}

/** 将指定测线夹紧到新的内腔范围 */
export function clampSpecifiedLine(scheme: CargoScheme, geo: ResolvedBoxGeometry): CargoScheme {
    const sl = scheme.measurement.specifiedLine;
    return {
        ...scheme,
        measurement: {
            ...scheme.measurement,
            specifiedLine: {
                ...sl,
                xLineY: Math.min(geo.inner.width, Math.max(0, sl.xLineY)),
                xLineZ: Math.min(geo.inner.height, Math.max(0, sl.xLineZ)),
                yLineX: Math.min(geo.inner.length, Math.max(0, sl.yLineX)),
                yLineZ: Math.min(geo.inner.height, Math.max(0, sl.yLineZ)),
                zLineX: Math.min(geo.inner.length, Math.max(0, sl.zLineX)),
                zLineY: Math.min(geo.inner.width, Math.max(0, sl.zLineY)),
            },
        },
    };
}

/** 写入前将旧方案压入 versions 快照头部，最多保留 MAX_AUTO_VERSIONS 条 */
export function appendAutoVersionSnapshot(
    prevScheme: CargoScheme,
    nextScheme: CargoScheme,
    note?: string,
): CargoScheme {
    const clone = structuredClone(prevScheme);
    const { versions: _ignored, ...snapshot } = clone;
    void _ignored;
    const entry: SchemeVersion = {
        id: `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: note?.trim() || 'MCP 改前自动快照',
        note: note?.trim() || '由 MCP patch 自动保存',
        createdAt: new Date().toISOString(),
        snapshot,
    };
    const merged = [entry, ...(nextScheme.versions ?? [])].slice(0, MAX_AUTO_VERSIONS);
    return { ...nextScheme, versions: merged };
}

/** 合并门洞/构件/环境物/底盘预览增量 */
export interface SchemePatchPayload {
    name?: string;
    sourceNote?: string;
    targetVolumeM3?: number | null;
    box?: BoxPatchSpec;
    upsertDoors?: DoorSpec[];
    removeDoorIds?: string[];
    replaceDoors?: DoorSpec[];
    upsertMembers?: MemberSpec[];
    removeMemberIds?: string[];
    replaceMembers?: MemberSpec[];
    upsertEnvObjects?: EnvObject[];
    removeEnvObjectIds?: string[];
    chassisPreview?: Partial<ChassisPreviewConfig>;
    volumeBreakdown?: Partial<VolumeBreakdownConfig>;
    paramCertainty?: CargoScheme['paramCertainty'];
}

export function applySchemePatch(base: CargoScheme, patch: SchemePatchPayload): CargoScheme {
    let next: CargoScheme = structuredClone(base);

    if (patch.name !== undefined && patch.name.trim()) {
        next.name = patch.name.trim();
    }
    if (patch.sourceNote !== undefined) {
        next.sourceNote = patch.sourceNote;
    }
    if (patch.targetVolumeM3 !== undefined) {
        next.measurement = {
            ...next.measurement,
            targetVolumeM3: patch.targetVolumeM3,
        };
    }
    if (patch.box) {
        next.box = applyBoxPatch(next.box, patch.box);
    }

    const geo = resolveBoxGeometry(next.box);

    if (patch.replaceDoors) {
        const built: DoorOpening[] = [];
        for (const ds of patch.replaceDoors) {
            built.push(buildDoorOpeningFromSpec(ds, geo, built));
        }
        next.doors = built;
    } else {
        if (patch.removeDoorIds?.length) {
            const rm = new Set(patch.removeDoorIds);
            next.doors = next.doors.filter(d => !rm.has(d.id));
        }
        if (patch.upsertDoors?.length) {
            for (const ds of patch.upsertDoors) {
                const door = buildDoorOpeningFromSpec(ds, geo, next.doors);
                const idx = next.doors.findIndex(d => d.id === door.id);
                if (idx >= 0) next.doors[idx] = door;
                else next.doors.push(door);
            }
        }
    }

    if (patch.replaceMembers) {
        const built: InternalMember[] = [];
        for (const ms of patch.replaceMembers) {
            built.push(buildInternalMemberFromSpec(ms, geo, built));
        }
        next.members = built;
    } else {
        if (patch.removeMemberIds?.length) {
            const rm = new Set(patch.removeMemberIds);
            next.members = next.members.filter(m => !rm.has(m.id));
        }
        if (patch.upsertMembers?.length) {
            for (const ms of patch.upsertMembers) {
                const member = buildInternalMemberFromSpec(ms, geo, next.members);
                const idx = next.members.findIndex(m => m.id === member.id);
                if (idx >= 0) next.members[idx] = member;
                else next.members.push(member);
            }
        }
    }

    if (patch.removeEnvObjectIds?.length) {
        const rm = new Set(patch.removeEnvObjectIds);
        next.envObjects = next.envObjects.filter(e => !rm.has(e.id));
    }
    if (patch.upsertEnvObjects?.length) {
        for (const env of patch.upsertEnvObjects) {
            const idx = next.envObjects.findIndex(e => e.id === env.id);
            if (idx >= 0) next.envObjects[idx] = structuredClone(env);
            else next.envObjects.push(structuredClone(env));
        }
    }

    if (patch.chassisPreview) {
        next.chassisPreview = {
            ...next.chassisPreview,
            ...patch.chassisPreview,
            chassis: {
                ...next.chassisPreview.chassis,
                ...(patch.chassisPreview.chassis ?? {}),
            },
            standardEnvelope: {
                ...next.chassisPreview.standardEnvelope,
                ...(patch.chassisPreview.standardEnvelope ?? {}),
            },
        };
    }

    if (patch.volumeBreakdown) {
        next.volumeBreakdown = {
            ...(next.volumeBreakdown ?? {
                platformHeightMm: next.box.floorHeightMm,
                floorSheetMm: next.box.thickness.floor,
                roofBeamMm: 60,
                roofCorrugationMm: 20,
                doorFrameHeaderMm: 40,
                doorSillMm: 20,
                doorFrameOverlapMode: 'cover_roof_beam',
                constraints: {
                    maxVehicleHeightMm: null,
                    maxOuterWidthMm: null,
                    maxOuterLengthMm: null,
                    minPlatformHeightMm: null,
                    minDoorClearHeightMm: null,
                    minInnerHeightMm: null,
                    minVolumeM3: null,
                    maxVolumeM3: null,
                },
            }),
            ...patch.volumeBreakdown,
        };
    }

    if (patch.paramCertainty !== undefined) {
        next.paramCertainty = patch.paramCertainty;
    }

    next = clampSpecifiedLine(next, geo);
    return next;
}

/** 生成紧凑摘要（列表/读取默认输出，避免单方案撑爆上下文） */
export function summarizeCargoScheme(scheme: CargoScheme) {
    const geo = resolveBoxGeometry(scheme.box);
    const grossVolumeM3 = Number(
        ((geo.inner.length * geo.inner.width * geo.inner.height) / 1e9).toFixed(3),
    );
    return {
        id: scheme.id,
        projectId: scheme.projectId,
        name: scheme.name,
        sourceNote: scheme.sourceNote,
        updatedAt: scheme.updatedAt,
        driveMode: scheme.box.driveMode,
        innerMm: geo.inner,
        outerMm: geo.outer,
        thicknessMm: geo.thickness,
        floorHeightMm: geo.floorHeightMm,
        grossVolumeM3,
        targetVolumeM3: scheme.measurement.targetVolumeM3,
        versionCount: scheme.versions?.length ?? 0,
        doors: scheme.doors.map(d => ({
            id: d.id,
            code: d.code,
            label: d.label,
            face: d.face,
            doorType: d.doorType,
            hAnchor: d.hAnchor,
            hOffsetMm: d.hOffsetMm,
            vAnchor: d.vAnchor,
            vOffsetMm: d.vOffsetMm,
            structWidthMm: d.structWidthMm,
            structHeightMm: d.structHeightMm,
            leafCount: d.leaves.length,
            groupId: d.groupId ?? null,
        })),
        members: scheme.members.map(m => ({
            id: m.id,
            label: m.label,
            kind: m.kind,
            side: m.side,
            xBinding: m.xBinding,
            xStartMm: m.xStartMm,
            xEndMm: m.xEndMm,
            depthMm: m.depthMm,
            zBottomMm: m.zBottomMm,
            heightMm: m.heightMm,
            hidden: Boolean(m.hidden),
        })),
        envObjectCount: scheme.envObjects.length,
        chassisPreviewEnabled: scheme.chassisPreview.enabled,
        lockedCount: Object.values(scheme.paramCertainty ?? {}).filter(e => e?.status === 'locked').length,
        uncertainCount: Object.values(scheme.paramCertainty ?? {}).filter(e => e?.status === 'uncertain').length,
    };
}

export interface EvaluationOptions {
    angleStepDeg?: number;
    travelStepMm?: number;
    includeCuboid?: boolean;
}

/** 全面工程体检报告（几何校验 + 6 口径容积 + 最大内接长方体 + 门洞净口 + 碰撞扫描 + 底盘外廓） */
export function evaluateCargoSchemeSummary(scheme: CargoScheme, options: EvaluationOptions = {}) {
    const geo = resolveBoxGeometry(scheme.box);
    const issues = validateScheme(scheme, geo);
    const errorCount = issues.filter(i => i.severity === 'error').length;
    const warningCount = issues.filter(i => i.severity === 'warning').length;

    const openings = scheme.doors.map(d => {
        const m = evaluateOpeningMetrics(d, geo);
        return {
            doorId: m.doorId,
            code: m.code,
            label: m.label,
            face: m.face,
            doorType: m.doorType,
            structWidthMm: Math.round(m.structWidthMm),
            structHeightMm: Math.round(m.structHeightMm),
            staticClearWidthMm: Math.round(m.staticClearWidthMm),
            staticClearHeightMm: Math.round(m.staticClearHeightMm),
            effectiveClearWidthMm: Math.round(m.effectiveClearWidthMm),
            effectiveClearHeightMm: Math.round(m.effectiveClearHeightMm),
            staticClearAreaM2: Number(m.staticClearAreaM2.toFixed(3)),
            faceAreaRatioPct: Number((m.faceAreaRatio * 100).toFixed(1)),
            maxOutreachMm: Math.round(m.maxOutreachMm),
            maxGroundHeightMm: Math.round(m.maxGroundHeightMm),
            sillAboveGroundMm: Math.round(m.sillAboveGroundMm),
            outOfBounds: m.outOfBounds,
        };
    });

    const canComputeMetrics = geo.physicalErrors.length === 0;
    const report = canComputeMetrics ? computeMeasurementReport(scheme, geo) : null;
    const cuboid = canComputeMetrics && options.includeCuboid !== false
        ? solveMaxInscribedCuboid(scheme, geo)
        : null;
    const collision = canComputeMetrics && scheme.doors.length > 0
        ? scanDoorCollisions(scheme, geo, {
            angleStepDeg: options.angleStepDeg ?? 10,
            travelStepMm: options.travelStepMm ?? 100,
        })
        : null;
    const chassis = scheme.chassisPreview.enabled
        ? computeChassisPreview(geo, scheme.chassisPreview)
        : null;

    return {
        validation: {
            errorCount,
            warningCount,
            issues: issues.map(i => ({
                severity: i.severity,
                code: i.code,
                message: i.message,
                objectId: i.objectId ?? null,
            })),
        },
        geometry: {
            innerMm: geo.inner,
            outerMm: geo.outer,
            floorHeightMm: geo.floorHeightMm,
            residualsMm: geo.residuals,
            hasResidual: geo.hasResidual,
        },
        volumes: report
            ? {
                scopeLabel: report.scopeLabel,
                rows: report.rows.map(r => ({
                    key: r.key,
                    label: r.label,
                    volumeM3: Number(r.volumeM3.toFixed(3)),
                    deltaVsTargetM3: r.deltaM3 !== null ? Number(r.deltaM3.toFixed(3)) : null,
                    formulaText: r.formulaText,
                    warning: r.warning ?? null,
                })),
                bottlenecks: report.bottlenecks.slice(0, 8).map(b => ({
                    axis: b.axis,
                    label: b.label,
                    clearanceMm: Math.round(b.clearanceMm),
                    memberLabel: b.memberLabel,
                })),
                deductions: report.deductions.map(d => ({
                    memberId: d.memberId,
                    memberLabel: d.memberLabel,
                    rawVolumeM3: Number(d.rawVolumeM3.toFixed(3)),
                })),
            }
            : null,
        maxInscribedCuboid: cuboid
            ? {
                found: cuboid.found,
                lengthMm: Math.round(cuboid.lengthMm),
                widthMm: Math.round(cuboid.widthMm),
                heightMm: Math.round(cuboid.heightMm),
                volumeM3: Number(cuboid.volumeM3.toFixed(3)),
                deltaVsTargetM3: cuboid.deltaM3 !== null ? Number(cuboid.deltaM3.toFixed(3)) : null,
                isEstimate: cuboid.isEstimate,
            }
            : null,
        openings,
        collisions: collision
            ? {
                eventCount: collision.events.length,
                hasObstacleCollision: collision.hasObstacleCollision,
                events: collision.events.slice(0, 20).map(e => ({
                    doorId: e.doorId,
                    leafLabel: e.leafLabel,
                    hitObjectLabel: e.hitObjectLabel,
                    hitKind: e.hitKind,
                    isPhysicalStop: e.isPhysicalStop,
                    angleDeg: e.angleDeg,
                    travelMm: e.travelMm,
                    penetrationMm: Number(e.penetrationMm.toFixed(1)),
                })),
                maxSafeAngleByLeaf: collision.maxSafeAngleByLeaf,
                maxSafeTravelByLeaf: collision.maxSafeTravelByLeaf,
            }
            : null,
        chassisPreview: chassis
            ? {
                combinedLengthMm: Math.round(chassis.combinedLengthMm),
                combinedWidthMm: Math.round(chassis.combinedWidthMm),
                combinedHeightMm: Math.round(chassis.combinedHeightMm),
                rearOverhangVsPlatformMm: Math.round(chassis.rearOverhangVsPlatformMm),
                exceedLengthMm: Math.round(chassis.exceedLengthMm),
                exceedWidthMm: Math.round(chassis.exceedWidthMm),
                exceedHeightMm: Math.round(chassis.exceedHeightMm),
            }
            : null,
    };
}

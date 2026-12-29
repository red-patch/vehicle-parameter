export const FIELD_SURVEY_SCHEMA_VERSION = 1 as const;

export type SurveyMediaKind = 'photo' | 'video' | 'audio';
export type MeasureConfidence = 'measured' | 'estimated' | 'pending_scale_read';
export type SurveyFindingTag = 'risk' | 'highlight' | 'question';
export type DimensionUnit = 'mm' | 'cm' | 'm' | '°';
export type CapturedTimeSource = 'exif' | 'quicktime' | 'file_mtime' | 'app_capture';
export type SurveyMediaRole = 'overview' | 'closeup' | 'video' | 'voice_note' | 'unclassified';

export interface GeoPoint {
  lat: number;
  lng: number;
  altM?: number;
  accuracyM?: number;
  source: 'exif' | 'quicktime' | 'geolocation' | 'manual';
}

export interface DimensionAnnotation {
  id: string;
  p1: { xNorm: number; yNorm: number };
  p2: { xNorm: number; yNorm: number };
  /** 可选显示标签，如「门框净宽」「蒸发器离顶」 */
  label?: string;
  /** pending_scale_read 状态下允许为 null，等待回到大屏放大卷尺补填 */
  value: number | null;
  unit: DimensionUnit;
  confidence: MeasureConfidence;
  /** 可选：绑定的测量清单字段路径（如 "bay.dockHeightMm"） */
  checklistFieldKey?: string;
  note?: string;
  createdAtMs: number;
}

export interface MediaAssetMeta {
  id: string;
  kind: SurveyMediaKind;
  /** 基于文件大小 + 首尾 4KB 的快速内容指纹，用于增量后补导入自动防重 */
  contentFingerprint: string;
  /** 原始导入文件名（或无烘焙时的原始相对路径） */
  originalRelPath: string;
  /** 烘焙带标图导出后，无损原图实际写入 _originals/ 的相对路径 */
  originalBackupRelPath?: string;
  /** 主分组目录下导出后的规范相对路径（如 "01_1号冷库月台/002_140538_#1_特写_325mm.jpg"） */
  exportedRelPath?: string;
  /** 轻包导出时该大视频原片被跳过，避免 INDEX.md 生成断链 */
  omittedInLightPack?: boolean;
  /** 全自动推导或工具直拍记录的精确时间戳（Unix ms） */
  capturedAtMs: number;
  capturedTimeSource: CapturedTimeSource;
  /** 视频/音频时长（秒） */
  durationSec?: number;
  /** 像素宽高（照片 / 视频） */
  width?: number;
  height?: number;
  /** EXIF 等效 35mm 焦距（可选，用于辅助判断广角/微距） */
  focalLength35mm?: number;
  geo?: GeoPoint;
  /** 视频截帧来源（若本图片截取自某条视频） */
  extractedFromVideo?: {
    videoMediaId: string;
    frameTimeSec: number;
  };
  /** 从素材详情录制的短语音指向原素材 */
  voiceParentId?: string;
  /** 关联的外部长录音锚点（自动按时间区间计算） */
  recordingAnchor?: {
    recordingId: string;
    offsetSec: number;
  };
  /** 若为全景底图，此处关联 AnchorView ID；若挂在图钉下则记录 pinId */
  subjectId?: string;
  pinId?: string;
  role: SurveyMediaRole;
  /** 简短人工备注（可空） */
  caption?: string;
  tags: SurveyFindingTag[];
  /** 特写图上的矢量尺寸标线 */
  dimensions: DimensionAnnotation[];
  /** 用户在时间轴手动调整后的展示顺序权重 */
  orderIndex: number;
  /** 在打包前标记为废片则不进入主目录 */
  excluded?: boolean;
}

export interface SurveyPin {
  id: string;
  /** 对象内或底图内递增编号（展示为 #1、#2…） */
  number: number;
  xNorm: number;
  yNorm: number;
  title?: string;
  note?: string;
  tags: SurveyFindingTag[];
  /** 挂在该图钉下的特写照片 / 短视频 / 短语音 ID 列表 */
  mediaIds: string[];
  /** 可选：二级局部放大子底图（最多 1 层嵌套） */
  childAnchorViewId?: string;
}

export interface SurveyAnchorView {
  id: string;
  title: string;
  /** 全景底图对应的照片/截帧媒体 ID */
  mediaId: string;
  /** 若为二级局部放大子底图，指向父底图与父图钉 */
  parentAnchorViewId?: string;
  parentPinId?: string;
  pins: SurveyPin[];
}

export interface SurveySubject {
  id: string;
  /** 章节顺序，从 1 开始 */
  order: number;
  name: string;
  /** 工况标签（如「空载」「满载」「断电」） */
  conditionTag?: string;
  /** 可选绑定的清单模板 ID（如 "dock_fit_v1"） */
  checklistTemplateId?: string;
  note?: string;
  anchorViews: SurveyAnchorView[];
  /** 未挂入具体图钉的直属媒体 ID 列表 */
  looseMediaIds: string[];
}

export interface RecordingMark {
  id: string;
  /** 距离录音起点的偏移秒数 */
  offsetSec: number;
  label: string;
  tag?: SurveyFindingTag;
  createdAtMs: number;
}

export interface RecordingTrackMeta {
  id: string;
  originalRelPath: string;
  exportedRelPath?: string;
  title?: string;
  startedAtMs: number;
  endedAtMs: number;
  durationSec: number;
  timeSource: 'quicktime' | 'file_mtime' | 'manual' | 'app_capture';
  /** iPhone 语音备忘录等 mvhd.ctime 为停录/导出时刻时标记为 true，提示一键校准 */
  needsCalibration?: boolean;
  marks?: RecordingMark[];
  interruptedReason?: 'background_auto_saved' | 'crash_recovered';
  geo?: GeoPoint;
}

export interface SurveyManifestV1 {
  schemaVersion: typeof FIELD_SURVEY_SCHEMA_VERSION;
  id: string;
  title: string;
  /** 调研实际发生日期（YYYY-MM-DD，默认取首批有效拍摄素材的真实历史日期，可人工覆盖；用于导出目录前缀） */
  surveyDate?: string;
  locationLabel?: string;
  createdAtMs: number;
  updatedAtMs: number;
  exportedAtMs?: number;
  subjects: SurveySubject[];
  inboxMediaIds: string[];
  recordings: RecordingTrackMeta[];
  /** 全部媒体条目字典（以 media.id 为键） */
  media: Record<string, MediaAssetMeta>;
  /** 桌面端检测到目录内已产出的报告文件相对路径（如 "REPORT.md"） */
  attachedReportPaths?: string[];
}

/** 支持分块切片读取的最小文件接口（兼容浏览器 File/Blob 与 Node 测试缓冲区） */
export interface SliceableBinary {
  readonly size: number;
  slice(start: number, end: number): Promise<Uint8Array>;
}

export interface ParsedIsoBmffMeta {
  /** 推导后的开始时间戳（Unix ms） */
  startedAtMs?: number;
  /** 推导后的结束时间戳（Unix ms） */
  endedAtMs?: number;
  /** mvhd 原始 creation_time（Unix ms） */
  mvhdCreationMs?: number;
  /** mvhd 原始 modification_time（Unix ms） */
  mvhdModificationMs?: number;
  /** com.apple.quicktime.creationdate 原始 ISO 字符串 */
  quicktimeCreationDateRaw?: string;
  durationSec?: number;
  geo?: GeoPoint;
  /** 当判定 mvhd.ctime 为停录/导出时刻（如 iPhone 语音备忘录）时为 true */
  needsCalibration: boolean;
}

export interface ParsedExifMeta {
  capturedAtMs: number;
  capturedTimeSource: 'exif' | 'file_mtime';
  width?: number;
  height?: number;
  orientation?: number;
  focalLength35mm?: number;
  geo?: GeoPoint;
}

export interface TimelineBreakSuggestion {
  /** 建议在 mediaIds[afterIndex] 之后切分新分组 */
  afterIndex: number;
  prevMediaId: string;
  nextMediaId: string;
  reason: 'time_gap' | 'geo_jump' | 'both';
  timeGapSec: number;
  distanceMeters?: number;
}

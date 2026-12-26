import React, { useState } from 'react';
import {
  formatHHmmss,
  type MediaAssetMeta,
  type SurveyManifestV1,
} from '../../utils/fieldSurvey';
import {
  formatBytesCompact,
  LARGE_PACKAGE_THRESHOLD_BYTES,
  type BuiltSurveyPackage,
} from '../survey/exportPackager';
import { IconShare } from './Icons';

interface SurveyExportTabProps {
  project: SurveyManifestV1;
  timestampedPhotos: MediaAssetMeta[];
  estimatedBytes: number;
  lightPack: boolean;
  buildProgress: { stage: string; pct: number } | null;
  stagedPkg: BuiltSurveyPackage | null;
  onToggleLightPack: (next: boolean) => void;
  onCalibrateRecording: (recId: string, photoCapturedAtMs: number) => void;
  onBuildPackage: () => void;
  onShareStagedPackage: () => void;
}

function formatClock(ms: number): string {
  const raw = formatHHmmss(ms);
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

const SurveyExportTab: React.FC<SurveyExportTabProps> = ({
  project,
  timestampedPhotos,
  estimatedBytes,
  lightPack,
  buildProgress,
  stagedPkg,
  onToggleLightPack,
  onCalibrateRecording,
  onBuildPackage,
  onShareStagedPackage,
}) => {
  const [calibratingRecId, setCalibratingRecId] = useState<string | null>(null);
  const isLargePack = estimatedBytes > LARGE_PACKAGE_THRESHOLD_BYTES;

  return (
    <>
      <section className="m-card">
        <div className="m-survey-section-title">外部长录音轨（{project.recordings.length}）</div>
        {project.recordings.length === 0 ? (
          <div className="m-subtitle">
            尚未导入「语音备忘录」长录音。导入后将自动为每张照片计算 mm:ss 锚点。
          </div>
        ) : (
          project.recordings.map((rec) => (
            <div key={rec.id} className="m-survey-rec-row">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {rec.title || rec.originalRelPath}
                  {rec.needsCalibration && (
                    <span className="m-survey-badge m-survey-badge-warn" style={{ marginLeft: 6 }}>
                      建议校准起点
                    </span>
                  )}
                </div>
                <div className="m-subtitle">
                  {formatClock(rec.startedAtMs)} ~ {formatClock(rec.endedAtMs)}（{Math.round(rec.durationSec)}s）
                </div>
              </div>
              <button
                type="button"
                className="m-btn m-btn-ghost"
                onClick={() => setCalibratingRecId(calibratingRecId === rec.id ? null : rec.id)}
              >
                对齐照片时刻
              </button>
              {calibratingRecId === rec.id && (
                <div className="m-survey-calib-list">
                  {timestampedPhotos.length === 0 ? (
                    <div className="m-subtitle">请先导入至少一张带 EXIF 时间的照片</div>
                  ) : (
                    timestampedPhotos.slice(0, 12).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="m-chip"
                        onClick={() => {
                          onCalibrateRecording(rec.id, p.capturedAtMs);
                          setCalibratingRecId(null);
                        }}
                      >
                        对齐到 {formatClock(p.capturedAtMs)} ({p.caption || p.originalRelPath})
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </section>

      <section className="m-card">
        <div className="m-survey-section-title">两步式打包导出（.vpwsurvey.zip）</div>
        <div className="m-subtitle" style={{ marginBottom: 10 }}>
          预计包体大小：<strong>{formatBytesCompact(estimatedBytes)}</strong>（STORE 零重压缩直写 OPFS）
        </div>

        {isLargePack && (
          <div className="m-survey-warn-box">
            当前包体超过 200 MB，iOS 分享面板传输超大单文件可能触发内存限制。建议勾选「轻包导出」（排除大视频原片，大视频从系统相册单独 AirDrop）。
          </div>
        )}

        <label className="m-survey-checkbox">
          <input
            type="checkbox"
            checked={lightPack}
            onChange={(e) => onToggleLightPack(e.target.checked)}
          />
          <span>轻包导出（排除大视频原片，保留带标图、长录音与 INDEX.md）</span>
        </label>

        {buildProgress && (
          <div className="m-survey-progress">
            <div className="m-subtitle">
              {buildProgress.stage} ({buildProgress.pct}%)
            </div>
            <div className="m-survey-progress-bar">
              <div style={{ width: `${buildProgress.pct}%` }} />
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
          <button
            type="button"
            className="m-btn m-btn-primary"
            disabled={Boolean(buildProgress)}
            onClick={onBuildPackage}
          >
            {buildProgress ? '正在生成调研包…' : '第 1 步：生成调研包'}
          </button>

          {stagedPkg && (
            <button
              type="button"
              className="m-btn m-survey-share-ready"
              onClick={onShareStagedPackage}
            >
              <IconShare size={15} /> 第 2 步：分享 / 存至 iCloud ({formatBytesCompact(stagedPkg.handle.sizeBytes)})
            </button>
          )}
        </div>
      </section>
    </>
  );
};

export default SurveyExportTab;

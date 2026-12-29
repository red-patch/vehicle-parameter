import React, { useRef, useState } from 'react';
import type { SurveyManifestV1 } from '../../utils/fieldSurvey';
import { getOrCreateThumbnailObjectUrl } from '../survey/mediaVault';
import { IconFolder, IconPlus, IconUpload } from './Icons';

interface SurveyProjectListProps {
  projects: SurveyManifestV1[];
  cacheClearedIds: Set<string>;
  switcherTrigger?: React.ReactNode;
  importingPackageStatus?: string | null;
  onCreateProject: (title: string, location: string) => void;
  onImportPackage?: (file: File) => void;
  onSelectProject: (projectId: string) => void;
  onPurgeCache: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

function ProjectCover({ projectId, photo }: { projectId: string; photo?: string }) {
  const [url, setUrl] = useState<string>();
  React.useEffect(() => {
    if (!photo) return;
    let disposed = false;
    let cover: string | undefined;
    void getOrCreateThumbnailObjectUrl(projectId, photo, false).then((src) => {
      if (disposed && src) URL.revokeObjectURL(src);
      else {
        cover = src;
        setUrl(src);
      }
    }).catch(() => { /* 缓存已释放或格式不支持时保留文件夹图标 */ });
    return () => {
      disposed = true;
      if (cover) URL.revokeObjectURL(cover);
    };
  }, [projectId, photo]);
  return <span className="m-project-cover">{url ? <img src={url} alt="" onError={() => setUrl(undefined)} /> : <IconFolder size={24} />}</span>;
}

const SurveyProjectList: React.FC<SurveyProjectListProps> = ({
  projects,
  cacheClearedIds,
  switcherTrigger,
  importingPackageStatus = null,
  onCreateProject,
  onImportPackage,
  onSelectProject,
  onPurgeCache,
  onDeleteProject,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const pkgInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = () => {
    onCreateProject(newTitle, newLocation);
    setNewTitle('');
    setNewLocation('');
    setShowCreateForm(false);
  };

  return (
    <>
      <header className="m-header m-survey-projects-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            {switcherTrigger}
            <div style={{ minWidth: 0 }}>
              {!switcherTrigger && <h1 className="m-title">现场调研</h1>}
              <div className="m-subtitle">{projects.length} 个项目</div>
            </div>
          </div>
          {projects.length > 0 && <div className="m-survey-header-actions">
            {onImportPackage && (
              <button
                type="button"
                className="m-btn m-btn-sm"
                disabled={Boolean(importingPackageStatus)}
                onClick={() => pkgInputRef.current?.click()}
              >
                <IconUpload size={14} /> 导入包
              </button>
            )}
            <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
              <IconPlus size={14} /> 新建
            </button>
          </div>}
        </div>
        {onImportPackage && (
          <input
            ref={pkgInputRef}
            type="file"
            accept=".zip,application/zip"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportPackage(file);
              if (pkgInputRef.current) pkgInputRef.current.value = '';
            }}
          />
        )}
      </header>

      <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {importingPackageStatus && (
          <div className="m-card m-survey-importing" role="status">
            {importingPackageStatus}
          </div>
        )}
        {showCreateForm && (
          <section className="m-card">
            <div className="m-survey-section-title">新建现场调研项目</div>
            <input
              type="text"
              className="m-survey-input"
              placeholder="项目名称"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <input
              type="text"
              className="m-survey-input"
              style={{ marginTop: 8 }}
              placeholder="地点备注（可选）"
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
            />
            <div className="m-survey-actions" style={{ marginTop: 10 }}>
              <button type="button" className="m-btn m-btn-ghost" onClick={() => setShowCreateForm(false)}>
                取消
              </button>
              <button type="button" className="m-btn m-btn-primary" onClick={handleSubmit}>
                创建并进入
              </button>
            </div>
          </section>
        )}

        {projects.length === 0 && !showCreateForm ? (
          <section className="m-card" style={{ textAlign: 'center', padding: '28px 16px' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>还没有现场调研记录</div>
            <p className="m-subtitle" style={{ margin: '0 0 14px' }}>
              离线也能拍照、录音，或从相册批量补入素材。
            </p>
            <div className="m-survey-empty-actions">
              <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm(true)}>
                <IconPlus size={14} /> 新建调研
              </button>
              {onImportPackage && (
                <button
                  type="button"
                  className="m-btn"
                  disabled={Boolean(importingPackageStatus)}
                  onClick={() => pkgInputRef.current?.click()}
                >
                  <IconUpload size={14} /> 导入调研包
                </button>
              )}
            </div>
          </section>
        ) : (
          projects.map((proj) => {
            const activeCount = Object.values(proj.media).filter((m) => !m.excluded).length;
            const cover = Object.values(proj.media).find(m => !m.excluded && m.kind === 'photo');
            const isExported = Boolean(proj.exportedAtMs);
            const isCleared = cacheClearedIds.has(proj.id);
            return (
              <section key={proj.id} className="m-card m-survey-project-card">
                <button
                  type="button"
                  className="m-survey-project-main"
                  onClick={() => onSelectProject(proj.id)}
                >
                  <ProjectCover key={isCleared ? 'empty' : cover?.id} projectId={proj.id} photo={isCleared ? undefined : cover?.id} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{proj.title}</span>
                    {isExported && <span className="m-survey-badge m-survey-badge-ok">已导出</span>}
                    {isCleared && <span className="m-survey-badge">已释缓存</span>}
                  </div>
                  <div className="m-subtitle" style={{ marginTop: 4 }}>
                    {proj.surveyDate ?? '未定日期'}
                    {proj.locationLabel ? ` · ${proj.locationLabel}` : ''} · {proj.subjects.length} 组 · {activeCount} 条素材{proj.recordings.length > 0 && ` · ${proj.recordings.length} 段录音`}
                  </div>
                </button>
                <details className="m-project-options">
                  <summary aria-label={`管理项目 ${proj.title}`}>•••</summary>
                  <div className="m-survey-project-footer">
                  {isExported && !isCleared && (
                    <button type="button" className="m-btn m-btn-ghost" onClick={() => onPurgeCache(proj.id)}>
                      释放本机缓存
                    </button>
                  )}
                  <button
                    type="button"
                    className="m-btn m-btn-ghost"
                    onClick={() => {
                      if (window.confirm(`确定删除调研「${proj.title}」及其本机缓存吗？`)) {
                        onDeleteProject(proj.id);
                      }
                    }}
                  >
                    删除
                  </button>
                  </div>
                </details>
              </section>
            );
          })
        )}
      </main>
    </>
  );
};

export default SurveyProjectList;

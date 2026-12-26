import React, { useState } from 'react';
import type { SurveyManifestV1 } from '../../utils/fieldSurvey';
import { IconPlus } from './Icons';

interface SurveyProjectListProps {
  projects: SurveyManifestV1[];
  cacheClearedIds: Set<string>;
  onCreateProject: (title: string, location: string) => void;
  onSelectProject: (projectId: string) => void;
  onPurgeCache: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

const SurveyProjectList: React.FC<SurveyProjectListProps> = ({
  projects,
  cacheClearedIds,
  onCreateProject,
  onSelectProject,
  onPurgeCache,
  onDeleteProject,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newLocation, setNewLocation] = useState('');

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
          <div>
            <h1 className="m-title">现场调研</h1>
            <div className="m-subtitle">离线直进 · 本机落盘 · AirDrop / iCloud 导出</div>
          </div>
          <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
            <IconPlus size={14} /> 新建
          </button>
        </div>
      </header>

      <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {showCreateForm && (
          <section className="m-card">
            <div className="m-survey-section-title">新建现场调研项目</div>
            <input
              type="text"
              className="m-survey-input"
              placeholder="调研标题，如 雪峰冷链深圳月台调研"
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

        {projects.length === 0 ? (
          <section className="m-card" style={{ textAlign: 'center', padding: '28px 16px' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>还没有现场调研记录</div>
            <p className="m-subtitle" style={{ margin: '0 0 14px' }}>
              断网/冷库环境下也可直接新建项目、拍照片/视频或从相册批量回溯导入，打包后 AirDrop 给 Mac 桌面端。
            </p>
            <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm(true)}>
              <IconPlus size={14} /> 新建第一次调研
            </button>
          </section>
        ) : (
          projects.map((proj) => {
            const activeCount = Object.values(proj.media).filter((m) => !m.excluded).length;
            const isExported = Boolean(proj.exportedAtMs);
            const isCleared = cacheClearedIds.has(proj.id);
            return (
              <section key={proj.id} className="m-card m-survey-project-card">
                <button
                  type="button"
                  className="m-survey-project-main"
                  onClick={() => onSelectProject(proj.id)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600 }}>{proj.title}</span>
                    {isExported && <span className="m-survey-badge m-survey-badge-ok">已导出</span>}
                    {isCleared && <span className="m-survey-badge">已释缓存</span>}
                  </div>
                  <div className="m-subtitle" style={{ marginTop: 4 }}>
                    {proj.surveyDate ?? '未定日期'}
                    {proj.locationLabel ? ` · ${proj.locationLabel}` : ''} · {proj.subjects.length} 组 · {activeCount} 素材 · {proj.recordings.length} 录音
                  </div>
                </button>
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
              </section>
            );
          })
        )}
      </main>
    </>
  );
};

export default SurveyProjectList;

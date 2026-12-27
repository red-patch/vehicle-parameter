import React, { useState } from 'react';
import type { SurveyManifestV1, SurveySubject } from '../../utils/fieldSurvey';
import {
  extractDockFitTransferFromSurveySubject,
  shouldShowDockFitAction,
} from '../labs/surveyDockBridge';
import { IconFlask, IconPlus } from './Icons';

interface SurveySubjectsTabProps {
  project: SurveyManifestV1;
  thumbs: Record<string, string>;
  onAddSubject: (name: string, conditionTag: string, checklistTemplateId?: string) => void;
  onUpdateSubject: (
    subjectId: string,
    patch: { name?: string; conditionTag?: string; checklistTemplateId?: string },
  ) => void;
  onOpenMedia: (mediaId: string) => void;
  onSendSubjectToDockFit?: (project: SurveyManifestV1, subject: SurveySubject) => void;
}

const SurveySubjectsTab: React.FC<SurveySubjectsTabProps> = ({
  project,
  thumbs,
  onAddSubject,
  onUpdateSubject,
  onOpenMedia,
  onSendSubjectToDockFit,
}) => {
  const [newName, setNewName] = useState('');
  const [newCond, setNewCond] = useState('');
  const [newBindDockFit, setNewBindDockFit] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCond, setEditCond] = useState('');
  const [editBindDockFit, setEditBindDockFit] = useState(false);

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    onAddSubject(trimmed, newCond.trim(), newBindDockFit ? 'dock_fit_v1' : undefined);
    setNewName('');
    setNewCond('');
    setNewBindDockFit(false);
  };

  const startEdit = (sub: SurveySubject) => {
    setEditingId(sub.id);
    setEditName(sub.name);
    setEditCond(sub.conditionTag ?? '');
    setEditBindDockFit(sub.checklistTemplateId === 'dock_fit_v1');
  };

  const saveEdit = (subjectId: string) => {
    const trimmed = editName.trim();
    if (trimmed) {
      onUpdateSubject(subjectId, {
        name: trimmed,
        conditionTag: editCond.trim() || undefined,
        checklistTemplateId: editBindDockFit ? 'dock_fit_v1' : undefined,
      });
    }
    setEditingId(null);
  };

  return (
    <>
      <section className="m-card">
        <div className="m-survey-section-title">新建分组</div>
        <div className="m-survey-input-row">
          <input
            type="text"
            className="m-survey-input"
            placeholder="分组名称"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <input
            type="text"
            className="m-survey-input"
            style={{ maxWidth: 112 }}
            placeholder="场景（选填）"
            value={newCond}
            onChange={(e) => setNewCond(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={`m-chip ${newBindDockFit ? 'm-chip-active' : ''}`}
          style={{ marginTop: 8, height: 30, fontSize: 'var(--fs-aux)' }}
          onClick={() => setNewBindDockFit((v) => !v)}
        >
          <IconFlask size={13} />
          <span>{newBindDockFit ? '已绑定月台适配清单' : '绑定月台适配清单（可选）'}</span>
        </button>
        <button
          type="button"
          className="m-btn m-btn-primary"
          style={{ marginTop: 8, width: '100%' }}
          onClick={handleCreate}
        >
          <IconPlus size={14} /> 添加分组
        </button>
      </section>

      {project.subjects.length === 0 ? (
        <section className="m-card" style={{ textAlign: 'center', padding: '20px 14px' }}>
          <div className="m-subtitle">
            长按时间轴上的素材，即可新建分组。
          </div>
        </section>
      ) : (
        project.subjects.map((sub) => {
          const views = sub.anchorViews.filter(v => !project.media[v.mediaId]?.excluded);
          const pinCount = views.reduce((s, v) => s + v.pins.length, 0);
          const mediaCount = Object.values(project.media).filter(m => !m.excluded && m.subjectId === sub.id).length;
          const isEditing = editingId === sub.id;

          return (
            <section key={sub.id} className="m-card">
              {isEditing ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="m-survey-input-row">
                    <input
                      type="text"
                      className="m-survey-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                    <input
                      type="text"
                      className="m-survey-input"
                      style={{ maxWidth: 112 }}
                      placeholder="工况"
                      value={editCond}
                      onChange={(e) => setEditCond(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className={`m-chip ${editBindDockFit ? 'm-chip-active' : ''}`}
                    style={{ alignSelf: 'flex-start', height: 30, fontSize: 'var(--fs-aux)' }}
                    onClick={() => setEditBindDockFit((v) => !v)}
                  >
                    <IconFlask size={13} />
                    <span>{editBindDockFit ? '已绑定月台适配清单' : '绑定月台适配清单（可选）'}</span>
                  </button>
                  <div className="m-survey-actions">
                    <button type="button" className="m-btn m-btn-ghost" onClick={() => setEditingId(null)}>
                      取消
                    </button>
                    <button type="button" className="m-btn m-btn-primary" onClick={() => saveEdit(sub.id)}>
                      保存
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {String(sub.order).padStart(2, '0')}_{sub.name}
                      {sub.conditionTag ? ` [${sub.conditionTag}]` : ''}
                    </div>
                    <div className="m-subtitle" style={{ marginTop: 4 }}>
                      {mediaCount} 条素材{views.length > 0 && ` · ${views.length} 张全景基准图 · ${pinCount} 个图钉`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {onSendSubjectToDockFit && shouldShowDockFitAction(project, sub) && (
                      <button
                        type="button"
                        className="m-btn m-btn-sm m-btn-soft"
                        onClick={() => onSendSubjectToDockFit(project, sub)}
                      >
                        <IconFlask size={13} />
                        <span>
                          送入月台适配
                          {(() => {
                            const cnt = extractDockFitTransferFromSurveySubject(project, sub).matchedCount;
                            return cnt > 0 ? ` (${cnt})` : '';
                          })()}
                        </span>
                      </button>
                    )}
                    <button type="button" className="m-btn m-btn-ghost" onClick={() => startEdit(sub)}>
                      改名
                    </button>
                  </div>
                </div>
              )}

              {views.length > 0 && (
                <div className="m-survey-anchor-strip">
                  {views.map((view) => (
                    <button
                      key={view.id}
                      type="button"
                      className="m-survey-anchor-pill"
                      onClick={() => onOpenMedia(view.mediaId)}
                    >
                      {thumbs[view.mediaId] && (
                        <img src={thumbs[view.mediaId]} alt="" className="m-survey-anchor-thumb" />
                      )}
                      <span style={{ textAlign: 'left' }}>
                        <div style={{ fontWeight: 600 }}>{view.title}</div>
                        <div className="m-subtitle">{view.pins.length} 图钉 · 点此打点</div>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          );
        })
      )}
    </>
  );
};

export default SurveySubjectsTab;

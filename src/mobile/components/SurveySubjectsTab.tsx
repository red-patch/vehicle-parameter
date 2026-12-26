import React, { useState } from 'react';
import type { SurveyManifestV1, SurveySubject } from '../../utils/fieldSurvey';
import { IconPlus } from './Icons';

interface SurveySubjectsTabProps {
  project: SurveyManifestV1;
  thumbs: Record<string, string>;
  onAddSubject: (name: string, conditionTag: string) => void;
  onUpdateSubject: (subjectId: string, patch: { name?: string; conditionTag?: string }) => void;
  onOpenMedia: (mediaId: string) => void;
}

const SurveySubjectsTab: React.FC<SurveySubjectsTabProps> = ({
  project,
  thumbs,
  onAddSubject,
  onUpdateSubject,
  onOpenMedia,
}) => {
  const [newName, setNewName] = useState('');
  const [newCond, setNewCond] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCond, setEditCond] = useState('');

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    onAddSubject(trimmed, newCond.trim());
    setNewName('');
    setNewCond('');
  };

  const startEdit = (sub: SurveySubject) => {
    setEditingId(sub.id);
    setEditName(sub.name);
    setEditCond(sub.conditionTag ?? '');
  };

  const saveEdit = (subjectId: string) => {
    const trimmed = editName.trim();
    if (trimmed) {
      onUpdateSubject(subjectId, { name: trimmed, conditionTag: editCond.trim() || undefined });
    }
    setEditingId(null);
  };

  return (
    <>
      <section className="m-card">
        <div className="m-survey-section-title">新建被测对象 / 区域分组</div>
        <div className="m-survey-input-row">
          <input
            type="text"
            className="m-survey-input"
            placeholder="对象名，如 1号冷库月台"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <input
            type="text"
            className="m-survey-input"
            style={{ maxWidth: 112 }}
            placeholder="工况(空载)"
            value={newCond}
            onChange={(e) => setNewCond(e.target.value)}
          />
        </div>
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
            暂无分组。可在此手工创建，也可在「时间轴」中点击断档建议一键切段建组。
          </div>
        </section>
      ) : (
        project.subjects.map((sub) => {
          const pinCount = sub.anchorViews.reduce((s, v) => s + v.pins.length, 0);
          const mediaCount =
            sub.looseMediaIds.length +
            sub.anchorViews.length +
            sub.anchorViews.reduce((s, v) => s + v.pins.reduce((ps, p) => ps + p.mediaIds.length, 0), 0);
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
                      {sub.anchorViews.length} 张全景基准图 · {pinCount} 个图钉 · {mediaCount} 条素材
                    </div>
                  </div>
                  <button type="button" className="m-btn m-btn-ghost" onClick={() => startEdit(sub)}>
                    改名
                  </button>
                </div>
              )}

              {sub.anchorViews.length > 0 && (
                <div className="m-survey-anchor-strip">
                  {sub.anchorViews.map((view) => (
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

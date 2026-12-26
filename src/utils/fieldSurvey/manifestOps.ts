import type {
  MediaAssetMeta,
  SurveyAnchorView,
  SurveyFindingTag,
  SurveyManifestV1,
  SurveyPin,
  SurveySubject,
} from './types';

function makeSimpleId(prefix: string, seed: number): string {
  return `${prefix}_${Date.now().toString(36)}_${seed.toString(36)}`;
}

/**
 * 从整个 SurveyManifestV1 的所有容器（inboxMediaIds、所有 subject.looseMediaIds、
 * 所有 anchorViews[].pins[].mediaIds 以及作为底图的 anchorViews）中彻底摘除指定媒体 ID。
 *
 * 若某张全景底图被摘除，其下所有图钉挂载的媒体会被清空 pinId 并安全回收到原对象的
 * looseMediaIds（防止产生孤儿或悬空引用）。
 */
export function detachMediaFromAllContainers(
  manifest: SurveyManifestV1,
  mediaIds: readonly string[],
): SurveyManifestV1 {
  const removeSet = new Set(mediaIds);
  if (removeSet.size === 0) return manifest;

  const nextMedia: Record<string, MediaAssetMeta> = { ...manifest.media };
  const nextInbox = manifest.inboxMediaIds.filter((id) => !removeSet.has(id));

  const nextSubjects: SurveySubject[] = manifest.subjects.map((subject) => {
    const recoveredLooseIds: string[] = [];
    const nextAnchorViews: SurveyAnchorView[] = [];

    for (const view of subject.anchorViews) {
      if (removeSet.has(view.mediaId)) {
        // 该底图被移除：将它下面图钉里未被同时移除的子媒体回收至本对象 looseMediaIds
        for (const pin of view.pins) {
          for (const childId of pin.mediaIds) {
            if (!removeSet.has(childId)) {
              if (nextMedia[childId]) {
                nextMedia[childId] = { ...nextMedia[childId], pinId: undefined };
              }
              if (!recoveredLooseIds.includes(childId)) {
                recoveredLooseIds.push(childId);
              }
            }
          }
        }
        continue;
      }

      nextAnchorViews.push({
        ...view,
        pins: view.pins.map((pin) => ({
          ...pin,
          mediaIds: pin.mediaIds.filter((id) => !removeSet.has(id)),
        })),
      });
    }

    const baseLoose = subject.looseMediaIds.filter((id) => !removeSet.has(id));
    for (const rid of recoveredLooseIds) {
      if (!baseLoose.includes(rid)) baseLoose.push(rid);
    }

    return {
      ...subject,
      anchorViews: nextAnchorViews,
      looseMediaIds: baseLoose,
    };
  });

  return {
    ...manifest,
    subjects: nextSubjects,
    inboxMediaIds: nextInbox,
    media: nextMedia,
  };
}

/**
 * 批量将媒体移动到指定对象（或待归位槽）及可选图钉下，严格维持单归属不变式。
 */
export function assignMediaBatchToSubject(
  manifest: SurveyManifestV1,
  mediaIds: readonly string[],
  subjectId: string | undefined,
  pinId?: string,
): SurveyManifestV1 {
  const validIds = mediaIds.filter((id, idx) => Boolean(manifest.media[id]) && mediaIds.indexOf(id) === idx);
  if (validIds.length === 0) return manifest;

  const detached = detachMediaFromAllContainers(manifest, validIds);
  const nextMedia: Record<string, MediaAssetMeta> = { ...detached.media };
  const nextInbox = [...detached.inboxMediaIds];
  const nextSubjects = detached.subjects.map((s) => ({
    ...s,
    looseMediaIds: [...s.looseMediaIds],
    anchorViews: s.anchorViews.map((v) => ({
      ...v,
      pins: v.pins.map((p) => ({ ...p, mediaIds: [...p.mediaIds] })),
    })),
  }));

  const targetSubject = subjectId ? nextSubjects.find((s) => s.id === subjectId) : undefined;
  let targetPin: SurveyPin | undefined;
  if (targetSubject && pinId) {
    for (const v of targetSubject.anchorViews) {
      const found = v.pins.find((p) => p.id === pinId);
      if (found) {
        targetPin = found;
        break;
      }
    }
  }

  for (const id of validIds) {
    const cur = nextMedia[id];
    if (!cur) continue;

    if (!targetSubject) {
      if (!nextInbox.includes(id)) nextInbox.push(id);
      nextMedia[id] = {
        ...cur,
        subjectId: undefined,
        pinId: undefined,
        role: cur.role === 'overview' ? 'unclassified' : cur.role,
      };
      continue;
    }

    if (targetPin) {
      if (!targetPin.mediaIds.includes(id)) targetPin.mediaIds.push(id);
      nextMedia[id] = {
        ...cur,
        subjectId: targetSubject.id,
        pinId: targetPin.id,
        role: cur.kind === 'photo' && (cur.role === 'unclassified' || cur.role === 'overview') ? 'closeup' : cur.role,
      };
    } else {
      if (!targetSubject.looseMediaIds.includes(id)) targetSubject.looseMediaIds.push(id);
      nextMedia[id] = {
        ...cur,
        subjectId: targetSubject.id,
        pinId: undefined,
        role: cur.role === 'overview' ? 'unclassified' : cur.role,
      };
    }
  }

  return {
    ...detached,
    subjects: nextSubjects,
    inboxMediaIds: nextInbox,
    media: nextMedia,
  };
}

/**
 * 将某张照片（或视频截帧）晋升为目标对象的全景基准图。
 * 会先彻底从旧分组、旧图钉与待归位槽摘除，防止导出时在两处重复出现。
 */
export function promoteMediaToAnchorView(
  manifest: SurveyManifestV1,
  mediaId: string,
  subjectId: string,
  title?: string,
  viewIdFactory?: () => string,
): SurveyManifestV1 {
  const cur = manifest.media[mediaId];
  if (!cur) return manifest;
  if (!manifest.subjects.some((s) => s.id === subjectId)) return manifest;

  // 若已经是该对象的底图，不重复创建
  const existingInTarget = manifest.subjects
    .find((s) => s.id === subjectId)
    ?.anchorViews.find((v) => v.mediaId === mediaId);
  if (existingInTarget) {
    return manifest;
  }

  const detached = detachMediaFromAllContainers(manifest, [mediaId]);
  const nextSubjects = detached.subjects.map((s) => {
    if (s.id !== subjectId) return s;
    const newView: SurveyAnchorView = {
      id: viewIdFactory ? viewIdFactory() : makeSimpleId('view', s.anchorViews.length + 1),
      title: title?.trim() || `全景 ${s.anchorViews.length + 1}`,
      mediaId,
      pins: [],
    };
    return {
      ...s,
      anchorViews: [...s.anchorViews, newView],
    };
  });

  return {
    ...detached,
    subjects: nextSubjects,
    media: {
      ...detached.media,
      [mediaId]: {
        ...detached.media[mediaId],
        subjectId,
        pinId: undefined,
        role: 'overview',
      },
    },
  };
}

export interface SplitSubjectResult {
  manifest: SurveyManifestV1;
  createdSubjectIds: string[];
}

/**
 * 在时间轴指定索引处切段新建对象分组：
 * - 若当前没有任何分组且 splitIndex > 0，自动把前半段建为「分组 1」、后半段建为「分组 2」；
 * - 否则将后半段 [splitIndex..end] 先彻底从原有全部容器摘除后再建为新分组，严守单归属不变式。
 */
export function splitSubjectAtTimelineIndex(
  manifest: SurveyManifestV1,
  orderedMediaIds: readonly string[],
  splitIndex: number,
  idFactory?: (prefix: string) => string,
): SplitSubjectResult {
  const clamped = Math.max(0, Math.min(orderedMediaIds.length, splitIndex));
  const tailIds = orderedMediaIds.slice(clamped).filter((id) => Boolean(manifest.media[id]));
  if (tailIds.length === 0) {
    return { manifest, createdSubjectIds: [] };
  }

  const makeId = (prefix: string, seq: number) =>
    idFactory ? idFactory(prefix) : makeSimpleId(prefix, seq);

  const headIds =
    manifest.subjects.length === 0 && clamped > 0
      ? orderedMediaIds.slice(0, clamped).filter((id) => Boolean(manifest.media[id]))
      : [];

  const createdSubjectIds: string[] = [];
  let working = detachMediaFromAllContainers(manifest, [...headIds, ...tailIds]);
  const nextSubjects = [...working.subjects];
  const nextMedia: Record<string, MediaAssetMeta> = { ...working.media };

  if (headIds.length > 0) {
    const order1 = nextSubjects.length + 1;
    const sub1Id = makeId('sub', order1);
    nextSubjects.push({
      id: sub1Id,
      order: order1,
      name: `分组 ${order1}`,
      anchorViews: [],
      looseMediaIds: [...headIds],
    });
    createdSubjectIds.push(sub1Id);
    for (const id of headIds) {
      const cur = nextMedia[id];
      if (cur) {
        nextMedia[id] = {
          ...cur,
          subjectId: sub1Id,
          pinId: undefined,
          role: cur.role === 'overview' ? 'unclassified' : cur.role,
        };
      }
    }
  }

  const order2 = nextSubjects.length + 1;
  const sub2Id = makeId('sub', order2);
  nextSubjects.push({
    id: sub2Id,
    order: order2,
    name: `分组 ${order2}`,
    anchorViews: [],
    looseMediaIds: [...tailIds],
  });
  createdSubjectIds.push(sub2Id);
  for (const id of tailIds) {
    const cur = nextMedia[id];
    if (cur) {
      nextMedia[id] = {
        ...cur,
        subjectId: sub2Id,
        pinId: undefined,
        role: cur.role === 'overview' ? 'unclassified' : cur.role,
      };
    }
  }

  working = {
    ...working,
    subjects: nextSubjects,
    media: nextMedia,
  };
  return { manifest: working, createdSubjectIds };
}

/**
 * 调整时间轴上某条素材的顺序，按新排列重写 orderIndex（0..N-1）。
 */
export function reorderTimelineMedia(
  manifest: SurveyManifestV1,
  orderedMediaIds: readonly string[],
  fromIndex: number,
  toIndex: number,
): SurveyManifestV1 {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= orderedMediaIds.length ||
    toIndex >= orderedMediaIds.length ||
    fromIndex === toIndex
  ) {
    return manifest;
  }
  const nextOrder = [...orderedMediaIds];
  const [moved] = nextOrder.splice(fromIndex, 1);
  nextOrder.splice(toIndex, 0, moved);

  const nextMedia: Record<string, MediaAssetMeta> = { ...manifest.media };
  nextOrder.forEach((id, idx) => {
    const cur = nextMedia[id];
    if (cur && cur.orderIndex !== idx) {
      nextMedia[id] = { ...cur, orderIndex: idx };
    }
  });

  return {
    ...manifest,
    media: nextMedia,
  };
}

export interface PinMetaPatch {
  title?: string;
  note?: string;
  tags?: SurveyFindingTag[];
  xNorm?: number;
  yNorm?: number;
}

/**
 * 更新全景底图上指定图钉的标题、说明、标签或拖拽后的归一化坐标（自动钳制在 [0, 1]）。
 */
export function updatePinMeta(
  manifest: SurveyManifestV1,
  anchorViewId: string,
  pinId: string,
  patch: PinMetaPatch,
): SurveyManifestV1 {
  const nextSubjects = manifest.subjects.map((s) => ({
    ...s,
    anchorViews: s.anchorViews.map((v) => {
      if (v.id !== anchorViewId) return v;
      return {
        ...v,
        pins: v.pins.map((p) => {
          if (p.id !== pinId) return p;
          return {
            ...p,
            title: patch.title !== undefined ? (patch.title.trim() || undefined) : p.title,
            note: patch.note !== undefined ? (patch.note.trim() || undefined) : p.note,
            tags: patch.tags !== undefined ? [...patch.tags] : p.tags,
            xNorm: patch.xNorm !== undefined ? Math.max(0, Math.min(1, patch.xNorm)) : p.xNorm,
            yNorm: patch.yNorm !== undefined ? Math.max(0, Math.min(1, patch.yNorm)) : p.yNorm,
          };
        }),
      };
    }),
  }));
  return { ...manifest, subjects: nextSubjects };
}

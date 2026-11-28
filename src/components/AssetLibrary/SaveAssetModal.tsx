import React, { useState, useEffect, useRef } from 'react';
import { Modal, Input, message } from 'antd';
import { warnLibraryPathMissing } from '../../utils/libraryPathPrompt';
import type { InputRef } from 'antd';
import TagSelector from '../common/TagSelector';
import { checkAssetExists, getAssetFilesWithInfo, loadAssetMeta, setAssetFileTags } from '../../utils/assetManager';
import { loadFacetValues, loadFacetVocab } from '../../utils/assetFacets';
import { deriveVehicleGroupKey, resolveVehicleGroupKey } from '../../utils/assetGovernance';
import { classifyImportCandidatesV2 } from '../../utils/assetIdentity';
import { ensureTagsInDefaultGroup, getAssetTagGroupsSync } from '../../utils/assetTagGroups';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import type { VehicleParameter } from '../../types';

interface SaveAssetModalProps {
    visible: boolean;
    onClose: () => void;
    onSave: (fileName: string) => Promise<void>;
    onSaved?: () => void;
    defaultName: string;
    defaultTags?: string[];
    /** 可选：待保存的参数体，传入时启用资产治理 2.0 两段式身份查重防误造重复活体 */
    parameters?: VehicleParameter[];
}

const SaveAssetModal: React.FC<SaveAssetModalProps> = ({ visible, onClose, onSave, onSaved, defaultName, defaultTags = [], parameters }) => {
    const [fileName, setFileName] = useState(defaultName);
    const [loading, setLoading] = useState(false);
    const { assetLibraryPath, bumpAssetTagGroupsVersion } = useVehicleStore(useShallow(state => ({
        assetLibraryPath: state.assetLibraryPath,
        bumpAssetTagGroupsVersion: state.bumpAssetTagGroupsVersion,
    })));

    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [allAvailableTags, setAllAvailableTags] = useState<string[]>([]);
    const inputRef = useRef<InputRef>(null);

    // 弹窗打开时聚焦输入框
    useEffect(() => {
        if (visible && inputRef.current) {
            setTimeout(() => inputRef.current?.focus(), 0);
        }
    }, [visible]);

    useEffect(() => {
        if (visible) {
            setFileName(defaultName);
            setLoading(false);
            setSelectedTags(defaultTags.filter(tag => tag.trim()));
            // 加载系统中所有已有标签
            import('../../utils/assetManager').then(({ loadAssetTags }) => {
                if (assetLibraryPath) {
                    loadAssetTags(assetLibraryPath).then(tagsMap => {
                        const set = new Set<string>();
                        Object.values(tagsMap).forEach(tags => tags.forEach(t => set.add(t)));
                        getAssetTagGroupsSync().groups.forEach(g => g.tags.forEach(t => set.add(t)));
                        setAllAvailableTags(Array.from(set).sort());
                    }).catch(() => {});
                }
            });
        }
    }, [visible, defaultName, defaultTags, assetLibraryPath]);

    const handleSave = async () => {
        if (loading) return;
        if (!fileName.trim()) {
            message.warning('请输入资产名称');
            return;
        }
        
        if (!assetLibraryPath) {
            warnLibraryPathMissing('error');
            return;
        }

        try {
            setLoading(true);
            const trimmedName = fileName.trim();
            const exists = await checkAssetExists(assetLibraryPath, trimmedName);
            if (exists) {
                Modal.confirm({
                    title: '更新已有活体？',
                    content: '资产库中已存在同名活体，继续将把当前旧活体自动存入版本历史后原地更新。',
                    okText: '确认更新',
                    cancelText: '取消',
                    onOk: async () => { await performSave(trimmedName); },
                    onCancel: () => { setLoading(false); }
                });
                return;
            }

            // 单车入口身份键查重（资产治理 2.0）：防止改名保存无意造出同车重复活体
            if (parameters && parameters.length > 0) {
                try {
                    const [infos, meta, vocab, facetValues] = await Promise.all([
                        getAssetFilesWithInfo(assetLibraryPath),
                        loadAssetMeta(assetLibraryPath),
                        loadFacetVocab(assetLibraryPath),
                        loadFacetValues(assetLibraryPath),
                    ]);
                    const [hit] = classifyImportCandidatesV2(
                        [{
                            fileName: trimmedName,
                            productName: trimmedName,
                            params: parameters,
                            groupKey: deriveVehicleGroupKey(trimmedName, trimmedName),
                        }],
                        infos,
                        meta,
                        info => resolveVehicleGroupKey(info, meta[info.fileName]),
                        vocab,
                        facetValues,
                    );
                    if (hit && (hit.verdict === 'updated' || hit.verdict === 'unchanged') && hit.matchedFiles[0]) {
                        const matched = hit.matchedFiles[0];
                        Modal.confirm({
                            title: '检测到同款车型已在资产库中',
                            content: `当前车型与现有活体「${matched}」身份匹配（${hit.reason}）。建议直接更新该活体（旧版自动存入版本历史），或选择取消后改名另存。`,
                            okText: '更新至已有活体',
                            cancelText: '仍按新文件名保存',
                            onOk: async () => { await performSave(matched.replace(/\.json$/i, '')); },
                            onCancel: async () => { await performSave(trimmedName); },
                        });
                        return;
                    }
                } catch (e) {
                    console.warn('单车保存身份查重失败，继续直接保存', e);
                }
            }

            await performSave(trimmedName);
        } catch (error) {
            console.error('Error checking file existence:', error);
            message.error('保存前检查失败');
            setLoading(false);
        }
    };

    const performSave = async (targetName: string = fileName.trim()) => {
        try {
            await onSave(targetName);
            // 保存成功后写入标签并同步到分组配置
            if (assetLibraryPath && selectedTags.length > 0) {
                await setAssetFileTags(assetLibraryPath, targetName + '.json', selectedTags);
                const groupsUpdated = await ensureTagsInDefaultGroup(assetLibraryPath, selectedTags);
                if (groupsUpdated) bumpAssetTagGroupsVersion();
            }
            // 标签已落盘，通知父级刷新
            onSaved?.();
            onClose();
        } catch (error) {
            console.error("Save failed:", error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Modal
            title="保存车型至资产库"
            open={visible}
            closable={!loading}
            maskClosable={!loading}
            keyboard={!loading}
            onCancel={() => { if (!loading) onClose(); }}
            onOk={handleSave}
            confirmLoading={loading}
            okText="保存并加入工作集"
            cancelText="取消"
            destroyOnHidden
            width={480}
        >
            <div className="py-4 space-y-5">
                {/* 资产名称 */}
                <div className="flex flex-col gap-1.5">
                    <label className="font-medium text-2 text-sm">资产名称</label>
                    <Input 
                        ref={inputRef}
                        value={fileName} 
                        onChange={(e) => setFileName(e.target.value)} 
                        placeholder="例如：红旗EH7_长续航版_2026定稿"
                        onPressEnter={handleSave}
                    />
                </div>

                {/* 标签选择 */}
                <div className="flex flex-col gap-1.5">
                    <label className="font-medium text-2 text-sm">资产标签 <span className="text-3 font-normal">（可选）</span></label>
                    <TagSelector
                        selected={selectedTags}
                        availableTags={allAvailableTags}
                        onChange={setSelectedTags}
                    />
                </div>
            </div>
        </Modal>
    );
};

export default SaveAssetModal;

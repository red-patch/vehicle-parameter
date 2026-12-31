import React, { useMemo } from 'react';
import type { ResolvedMobileAsset } from '../assetHelpers';
import type {
    LookupSubView,
    MobileCompareGroup,
    MobileLabId,
    RecentAssetEntry,
} from '../storage';
import type {
    MobileAnnouncementInfo,
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileFieldGroup,
    MobileRegulationRecord,
    OfflineSnapshot,
} from '../types';
import AssetDetailView from './AssetDetailView';
import AssetListView from './AssetListView';
import CompareView from './CompareView';
import KnowledgeHubView from './KnowledgeHubView';
import type { ConnectionPhase } from './ModuleSwitcher';
import { IconLink, IconRefresh, IconSearch } from './Icons';

interface LookupWorkspaceProps {
    switcherTrigger: React.ReactNode;
    versionBadge?: React.ReactNode;
    hasRightRail?: boolean;
    lookupView: LookupSubView;
    isSplit: boolean;
    phase: ConnectionPhase;
    resolvedAssets: ResolvedMobileAsset[];
    resolvedByFile: Map<string, ResolvedMobileAsset>;
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    fieldGroups: MobileFieldGroup[];
    starred: Set<string>;
    compareList: string[];
    compareGroups: MobileCompareGroup[];
    activeCompareGroupId: string;
    pinnedCompareFile: string | null;
    recentAssets: RecentAssetEntry[];
    workspaceFiles: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    offlineEnabled: boolean;
    loadingAssets: boolean;
    activeAssetFile: string | null;
    knowledgeMounted: boolean;
    announcementsState: {
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    };
    regulationsState: {
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    };
    focusAnnouncementKey: string | null;
    focusRegulationKey: string | null;
    onChangeLookupView: (view: LookupSubView) => void;
    onOpenQuickSearch: () => void;
    onRefreshAssets: () => void;
    onRefreshAnnouncements: () => void;
    onRefreshRegulations: () => void;
    onOpenPairing: () => void;
    onSelectAssetFile: (fileName: string | null) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onBatchAddCompare: (fileNames: string[]) => void;
    onClearCompare: () => void;
    onCreateCompareGroup: (name?: string) => void;
    onSwitchCompareGroup: (groupId: string) => void;
    onRenameCompareGroup: (groupId: string, newName: string) => void;
    onDeleteCompareGroup: (groupId: string) => void;
    onTogglePinCompareFile: (fileName: string) => void;
    onApplyWorkspaceCompare: () => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onSendToLab?: (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const LookupWorkspace: React.FC<LookupWorkspaceProps> = ({
    switcherTrigger,
    versionBadge,
    hasRightRail = false,
    lookupView,
    isSplit,
    phase,
    resolvedAssets,
    resolvedByFile,
    meta,
    tags,
    fieldGroups,
    starred,
    compareList,
    compareGroups,
    activeCompareGroupId,
    pinnedCompareFile,
    recentAssets,
    workspaceFiles,
    offlineSnapshots,
    offlineEnabled,
    loadingAssets,
    activeAssetFile,
    knowledgeMounted,
    announcementsState,
    regulationsState,
    focusAnnouncementKey,
    focusRegulationKey,
    onChangeLookupView,
    onOpenQuickSearch,
    onRefreshAssets,
    onRefreshAnnouncements,
    onRefreshRegulations,
    onOpenPairing,
    onSelectAssetFile,
    onToggleStar,
    onToggleCompare,
    onBatchAddCompare,
    onClearCompare,
    onCreateCompareGroup,
    onSwitchCompareGroup,
    onRenameCompareGroup,
    onDeleteCompareGroup,
    onTogglePinCompareFile,
    onApplyWorkspaceCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onSendToLab,
    onAuthRevoked,
    onNotify,
}) => {
    const snapshotList = useMemo(
        () => Object.values(offlineSnapshots).sort((a, b) => b.savedAtMs - a.savedAtMs),
        [offlineSnapshots],
    );

    // 桌面离线且内存尚无资产列表时，将本地只读快照合成为可浏览列表项
    const displayResolvedAssets = useMemo<ResolvedMobileAsset[]>(() => {
        if (resolvedAssets.length > 0 || snapshotList.length === 0) return resolvedAssets;
        return snapshotList.map((snap) => {
            const params = snap.detail.parameters ?? [];
            const filled = params.filter((p) => p.value !== null && p.value !== undefined && String(p.value).trim() !== '').length;
            const summary: MobileAssetSummary = {
                fileName: snap.fileName,
                productName: snap.productName,
                updatedAt: snap.detail.updatedAt ?? null,
                totalParams: params.length,
                filledParams: filled,
                announceNos: [],
                vehicleModel: null,
                hasAdmissionInfo: false,
                approvalStatus: null,
                manufacturerRaw: null,
                batteryBrandRaw: null,
                capacityRaw: null,
                admissionLevelRaw: null,
                admissionNos: [],
            };
            return {
                asset: summary,
                displayName: snap.productName,
                isAliased: false,
                manufacturer: null,
                vehicleFamily: null,
                batteryBrand: null,
                capacityLabel: null,
                admissionLevel: null,
                modelYear: null,
                isKeyVehicle: false,
                completenessPct: params.length > 0 ? Math.round((filled / params.length) * 100) : 0,
            };
        });
    }, [resolvedAssets, snapshotList]);

    const displayResolvedByFile = useMemo(() => {
        if (resolvedAssets.length > 0 || snapshotList.length === 0) return resolvedByFile;
        return new Map(displayResolvedAssets.map((r) => [r.asset.fileName, r]));
    }, [resolvedAssets.length, snapshotList.length, resolvedByFile, displayResolvedAssets]);

    const selectedSplitAsset = isSplit
        ? (activeAssetFile ?? displayResolvedAssets[0]?.asset.fileName ?? null)
        : activeAssetFile;

    const isLibraryActive = lookupView === 'announcements' || lookupView === 'regulations';
    const currentHubTab: 'announcements' | 'regulations' =
        lookupView === 'regulations' ? 'regulations' : 'announcements';

    const handleRefreshCurrent = () => {
        if (lookupView === 'announcements') onRefreshAnnouncements();
        else if (lookupView === 'regulations') onRefreshRegulations();
        else onRefreshAssets();
    };

    const renderStatusStrip = () => {
        if (phase === 'ready') return null;

        if (phase === 'checking') {
            return (
                <div className="m-status-strip m-status-strip-info" role="status">
                    <span>后台正在连接电脑端…</span>
                </div>
            );
        }

        if (phase === 'unpaired') {
            return (
                <div className="m-status-strip" role="status">
                    <span>尚未配对桌面端 · 调研与本地功能照常可用</span>
                    <button type="button" className="m-btn m-btn-sm m-btn-primary m-strip-btn" onClick={onOpenPairing}>
                        <IconLink size={12} />
                        <span>扫码 / 配对</span>
                    </button>
                </div>
            );
        }

        if (phase === 'paused') {
            return (
                <div className="m-status-strip m-status-strip-warn" role="status">
                    <span>桌面端已暂停对手机开放</span>
                    <button type="button" className="m-btn m-btn-sm m-strip-btn" onClick={onRefreshAssets}>
                        重连
                    </button>
                </div>
            );
        }

        return (
            <div className="m-status-strip m-status-strip-warn" role="status">
                <span>
                    电脑端暂未在线
                    {snapshotList.length > 0 ? ` · 可查看 ${snapshotList.length} 台本地快照` : ''}
                </span>
                <button type="button" className="m-btn m-btn-sm m-strip-btn" onClick={onRefreshAssets}>
                    重连
                </button>
            </div>
        );
    };

    const renderMainContent = () => {
        const assetsListNode = (
            <AssetListView
                resolvedAssets={displayResolvedAssets}
                resolvedByFile={displayResolvedByFile}
                meta={meta}
                tags={tags}
                starred={starred}
                compareList={compareList}
                recentAssets={recentAssets}
                workspaceFiles={workspaceFiles}
                offlineSnapshots={offlineSnapshots}
                loading={loadingAssets}
                embedded
                selectedFileName={isSplit ? selectedSplitAsset : null}
                hideCompareDock={false}
                onRefresh={onRefreshAssets}
                onOpenDetail={(asset) => onSelectAssetFile(asset.fileName)}
                onToggleStar={onToggleStar}
                onToggleCompare={onToggleCompare}
                onBatchAddCompare={onBatchAddCompare}
                onClearCompare={onClearCompare}
                onGoCompare={() => onChangeLookupView('compare')}
                onApplyWorkspaceCompare={onApplyWorkspaceCompare}
            />
        );

        return (
            <>
                {/* 车型资产视图：全查数域保活，切页与临时查 H8e 不丢轻卡筛选现场 */}
                <div
                    className="m-lookup-pane"
                    style={{ display: lookupView === 'assets' ? 'flex' : 'none' }}
                >
                    {isSplit ? (
                        <div className="m-split-workspace">
                            <aside className="m-split-master">{assetsListNode}</aside>
                            <section className="m-split-detail">
                                {selectedSplitAsset ? (
                                    <AssetDetailView
                                        fileName={selectedSplitAsset}
                                        resolved={displayResolvedByFile.get(selectedSplitAsset)}
                                        fieldGroups={fieldGroups}
                                        isStarred={starred.has(selectedSplitAsset)}
                                        inCompare={compareList.includes(selectedSplitAsset)}
                                        offlineEnabled={offlineEnabled}
                                        snapshot={offlineSnapshots[selectedSplitAsset]}
                                        embedded
                                        onBack={() => onSelectAssetFile(null)}
                                        onToggleStar={onToggleStar}
                                        onToggleCompare={onToggleCompare}
                                        onSaveSnapshot={onSaveSnapshot}
                                        onRemoveSnapshot={onRemoveSnapshot}
                                        onSendToLab={onSendToLab}
                                        onAuthRevoked={onAuthRevoked}
                                        onNotify={onNotify}
                                    />
                                ) : (
                                    <div className="m-empty m-split-empty">
                                        {phase === 'unpaired'
                                            ? '尚未配对桌面端。点击上方「扫码 / 配对」绑定后即可浏览车型参数。'
                                            : phase === 'offline' || phase === 'paused'
                                                ? '电脑端暂未在线。可在「设置与离线快照」中开启重点车离线快照。'
                                                : '从左侧选择一款车型查看参数明细与版本历史。'}
                                    </div>
                                )}
                            </section>
                        </div>
                    ) : (
                        <>
                            <div
                                className="m-lookup-pane"
                                style={{ display: activeAssetFile ? 'none' : 'flex' }}
                            >
                                {assetsListNode}
                            </div>
                            {activeAssetFile && (
                                <div className="m-lookup-pane m-lookup-pane-scroll">
                                    <AssetDetailView
                                        fileName={activeAssetFile}
                                        resolved={displayResolvedByFile.get(activeAssetFile)}
                                        fieldGroups={fieldGroups}
                                        isStarred={starred.has(activeAssetFile)}
                                        inCompare={compareList.includes(activeAssetFile)}
                                        offlineEnabled={offlineEnabled}
                                        snapshot={offlineSnapshots[activeAssetFile]}
                                        onBack={() => onSelectAssetFile(null)}
                                        onToggleStar={onToggleStar}
                                        onToggleCompare={onToggleCompare}
                                        onSaveSnapshot={onSaveSnapshot}
                                        onRemoveSnapshot={onRemoveSnapshot}
                                        onSendToLab={onSendToLab}
                                        onAuthRevoked={onAuthRevoked}
                                        onNotify={onNotify}
                                    />
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* 公告/法规视图：首次进入后保活 */}
                {knowledgeMounted && (
                    <div
                        className="m-lookup-pane"
                        style={{ display: isLibraryActive ? 'flex' : 'none' }}
                    >
                        <KnowledgeHubView
                            resolvedAssets={displayResolvedAssets}
                            meta={meta}
                            compareList={compareList}
                            subTab={currentHubTab}
                            onSubTabChange={(next) => onChangeLookupView(next)}
                            hideSubTabBar={isSplit}
                            isSplit={isSplit}
                            embedded
                            externalAnnouncements={announcementsState}
                            externalRegulations={regulationsState}
                            onRefreshAnnouncements={onRefreshAnnouncements}
                            onRefreshRegulations={onRefreshRegulations}
                            focusAnnouncementKey={focusAnnouncementKey}
                            focusRegulationKey={focusRegulationKey}
                            onOpenAsset={(asset) => {
                                onSelectAssetFile(asset.fileName);
                                onChangeLookupView('assets');
                            }}
                            onToggleCompare={onToggleCompare}
                            onAuthRevoked={onAuthRevoked}
                            onNotify={onNotify}
                        />
                    </div>
                )}

                {/* 横向对比视图（多对比组 + 基准车冻结 + 会话详情缓存） */}
                {lookupView === 'compare' && (
                    <div className="m-lookup-pane m-lookup-pane-scroll">
                        <CompareView
                            compareList={compareList}
                            compareGroups={compareGroups}
                            activeCompareGroupId={activeCompareGroupId}
                            pinnedCompareFile={pinnedCompareFile}
                            resolvedAssets={displayResolvedAssets}
                            resolvedByFile={displayResolvedByFile}
                            starred={starred}
                            recentAssets={recentAssets}
                            fieldGroups={fieldGroups}
                            offlineSnapshots={offlineSnapshots}
                            isSplit={isSplit}
                            embedded
                            onToggleCompare={onToggleCompare}
                            onRemoveFromCompare={onToggleCompare}
                            onClearCompare={onClearCompare}
                            onCreateCompareGroup={onCreateCompareGroup}
                            onSwitchCompareGroup={onSwitchCompareGroup}
                            onRenameCompareGroup={onRenameCompareGroup}
                            onDeleteCompareGroup={onDeleteCompareGroup}
                            onTogglePinCompareFile={onTogglePinCompareFile}
                            onOpenAsset={(fileName) => {
                                onSelectAssetFile(fileName);
                                onChangeLookupView('assets');
                            }}
                            onGoAssets={() => onChangeLookupView('assets')}
                            onAuthRevoked={onAuthRevoked}
                            onNotify={onNotify}
                        />
                    </div>
                )}
            </>
        );
    };

    return (
        <div className="m-lookup-shell">
            <header className={`m-lookup-topbar ${switcherTrigger ? '' : 'm-lookup-topbar-no-switcher'}`}>
                {(switcherTrigger || versionBadge) && (
                    <div className="m-lookup-topbar-left">
                        {switcherTrigger}
                        {versionBadge}
                    </div>
                )}

                <nav className="m-lookup-subnav" aria-label="查数与资料切换">
                    <button
                        type="button"
                        aria-current={lookupView === 'assets' ? 'page' : undefined}
                        className={`m-lookup-subnav-btn ${lookupView === 'assets' ? 'm-lookup-subnav-btn-active' : ''}`}
                        onClick={() => onChangeLookupView('assets')}
                    >
                        车型
                    </button>
                    <button
                        type="button"
                        aria-current={lookupView === 'compare' ? 'page' : undefined}
                        className={`m-lookup-subnav-btn ${lookupView === 'compare' ? 'm-lookup-subnav-btn-active' : ''}`}
                        onClick={() => onChangeLookupView('compare')}
                    >
                        <span>对比</span>
                        {compareList.length > 0 && (
                            <span className="m-lookup-count">{compareList.length}</span>
                        )}
                    </button>
                    {isSplit ? (
                        <>
                            <button
                                type="button"
                                aria-current={lookupView === 'announcements' ? 'page' : undefined}
                                className={`m-lookup-subnav-btn ${lookupView === 'announcements' ? 'm-lookup-subnav-btn-active' : ''}`}
                                onClick={() => onChangeLookupView('announcements')}
                            >
                                公告
                            </button>
                            <button
                                type="button"
                                aria-current={lookupView === 'regulations' ? 'page' : undefined}
                                className={`m-lookup-subnav-btn ${lookupView === 'regulations' ? 'm-lookup-subnav-btn-active' : ''}`}
                                onClick={() => onChangeLookupView('regulations')}
                            >
                                法规
                            </button>
                        </>
                    ) : (
                        <button
                            type="button"
                            aria-current={isLibraryActive ? 'page' : undefined}
                            className={`m-lookup-subnav-btn ${isLibraryActive ? 'm-lookup-subnav-btn-active' : ''}`}
                            onClick={() => onChangeLookupView(isLibraryActive ? lookupView : 'announcements')}
                        >
                            资料
                        </button>
                    )}
                </nav>

                <div className="m-lookup-topbar-right">
                    {!hasRightRail && (
                        <button
                            type="button"
                            className={isSplit ? 'm-qsearch-trigger-wide' : 'm-icon-btn'}
                            aria-label="全局快搜"
                            onClick={onOpenQuickSearch}
                        >
                            <IconSearch size={15} />
                            {isSplit && <span>快搜</span>}
                        </button>
                    )}
                    <button
                        type="button"
                        className="m-icon-btn"
                        aria-label="刷新当前视图"
                        disabled={loadingAssets && lookupView === 'assets'}
                        onClick={handleRefreshCurrent}
                    >
                        <IconRefresh size={15} />
                    </button>
                </div>
            </header>

            {renderStatusStrip()}

            <div className="m-lookup-body">{renderMainContent()}</div>
        </div>
    );
};

export default React.memo(LookupWorkspace);

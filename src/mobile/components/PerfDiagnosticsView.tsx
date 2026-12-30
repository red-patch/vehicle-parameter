import React, { useState } from 'react';
import { measureFetchJson, MobileApiError, pingPerf } from '../api';
import { copyMobileText } from '../clipboard';
import type {
    MobileAssetDetail,
    MobileAssetsBatchPayload,
    MobileAssetSummary,
    MobileBootstrapPayload,
} from '../types';
import { IconChevronLeft, IconCopy, IconGauge, IconRefresh } from './Icons';

interface PerfDiagnosticsViewProps {
    assets: MobileAssetSummary[];
    onBack: () => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

interface DiagnosticsReport {
    testedAt: string;
    pingsMs: number[];
    pingMinMs: number;
    pingAvgMs: number;
    pingP95Ms: number;
    cacheWarm: boolean;
    bootstrapColdMs: number | null;
    bootstrapCachedMs: number | null;
    bootstrapRawBytes: number | null;
    bootstrapTransferBytes: number | null;
    assetsCount: number;
    assetsColdMs: number;
    assetsParseMs: number;
    assetsRawBytes: number;
    assetsTransferBytes: number | null;
    assetsCachedMs: number;
    singleFileName: string | null;
    singleParamCount: number;
    singleNetworkMs: number;
    singleParseMs: number;
    singleRawBytes: number;
    concurrentCount: number;
    concurrentWallMs: number;
    concurrentTotalRawBytes: number;
    batchWallMs: number | null;
    batchTransferBytes: number | null;
    grade: 'excellent' | 'good' | 'fair' | 'slow';
    gradeLabel: string;
    summaryHint: string;
}

function formatBytes(bytes: number | null): string {
    if (bytes === null || bytes < 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMs(ms: number): string {
    if (ms < 1) return '< 1 ms';
    return `${Math.round(ms)} ms`;
}

function percentile(values: number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
}

function evaluateGrade(avgPingMs: number, concurrentWallMs: number): {
    grade: DiagnosticsReport['grade'];
    label: string;
    hint: string;
} {
    if (avgPingMs <= 80 && concurrentWallMs <= 600) {
        return {
            grade: 'excellent',
            label: '极速直连',
            hint: '端到端延迟极低，适合高频查车与多车并发横向对比。',
        };
    }
    if (avgPingMs <= 220 && concurrentWallMs <= 1600) {
        return {
            grade: 'good',
            label: '流畅可用',
            hint: '中继转发与 gzip 压缩工作正常，常规查车与 5 车对比顺滑无卡顿。',
        };
    }
    if (avgPingMs <= 450 && concurrentWallMs <= 3500) {
        return {
            grade: 'fair',
            label: '基本可用',
            hint: '往返延迟偏高（可能经海外隧道绕路）；若需更低延迟，可在阿里云启用固定域名直连反代。',
        };
    }
    return {
        grade: 'slow',
        label: '链路偏慢',
        hint: '当前网络或隧道抖动明显。建议检查电脑网络、切换固定直连域名，或开启收藏车型离线只读快照兜底。',
    };
}

const PerfDiagnosticsView: React.FC<PerfDiagnosticsViewProps> = ({
    assets,
    onBack,
    onAuthRevoked,
    onNotify,
}) => {
    const [running, setRunning] = useState(false);
    const [stageText, setStageText] = useState<string>('');
    const [progressPct, setProgressPct] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [report, setReport] = useState<DiagnosticsReport | null>(null);

    const runBenchmark = async () => {
        setRunning(true);
        setError(null);
        setProgressPct(5);

        try {
            // 1. 连续 5 次 RTT Ping（零磁盘 I/O，纯测中继 + TLS 往返）
            const pingsMs: number[] = [];
            let cacheWarm = false;
            for (let i = 0; i < 5; i++) {
                setStageText(`1/5 探测往返延迟（第 ${i + 1}/5 次）…`);
                const t0 = performance.now();
                const res = await pingPerf();
                pingsMs.push(Math.max(0, performance.now() - t0));
                cacheWarm = res.cacheWarm;
                setProgressPct(10 + (i + 1) * 6);
            }

            // 2. 首屏聚合 /api/bootstrap + 全量资产目录冷拉取
            setStageText('2/5 实测单请求 /api/bootstrap 与全量资产索引…');
            let bootstrapColdMs: number | null = null;
            let bootstrapCachedMs: number | null = null;
            let bootstrapRawBytes: number | null = null;
            let bootstrapTransferBytes: number | null = null;
            try {
                const bootCold = await measureFetchJson<MobileBootstrapPayload>('./api/bootstrap', {
                    bypassCache: true,
                });
                bootstrapColdMs = bootCold.totalMs;
                bootstrapRawBytes = bootCold.rawBytes;
                bootstrapTransferBytes = bootCold.transferBytes;
                const bootCached = await measureFetchJson<MobileBootstrapPayload>('./api/bootstrap', {
                    bypassCache: false,
                });
                bootstrapCachedMs = bootCached.totalMs;
            } catch (err) {
                if (err instanceof MobileApiError && err.kind === 'auth') throw err;
            }

            const coldAssets = await measureFetchJson<MobileAssetSummary[]>('./api/assets', {
                bypassCache: true,
            });
            setProgressPct(55);

            // 3. 条件缓存复用测试（同 URL 二次拉取，测 ETag/304 协商）
            setStageText('3/5 验证 ETag / 缓存复用耗时…');
            const cachedAssets = await measureFetchJson<MobileAssetSummary[]>('./api/assets', {
                bypassCache: false,
            });
            setProgressPct(70);

            const samplePool = coldAssets.data.length > 0 ? coldAssets.data : assets;
            const targetSample = samplePool[0];

            // 4. 单车全量参数拉取 & 解析
            let singleParamCount = 0;
            let singleNetworkMs = 0;
            let singleParseMs = 0;
            let singleRawBytes = 0;
            if (targetSample) {
                setStageText('4/5 实测单车全量参数拉取与解析…');
                const single = await measureFetchJson<MobileAssetDetail>(
                    `./api/assets/${encodeURIComponent(targetSample.fileName)}`,
                    { bypassCache: true },
                );
                singleParamCount = single.data.parameters?.length ?? 0;
                singleNetworkMs = single.networkMs;
                singleParseMs = single.parseMs;
                singleRawBytes = single.rawBytes;
            }
            setProgressPct(85);

            // 5. 多车批量/并发对比压测（优先测 /api/assets/batch 单 RTT 共享 gzip 字典）
            const concurrentTargets = samplePool.slice(0, Math.min(5, samplePool.length));
            let concurrentWallMs = 0;
            let concurrentTotalRawBytes = 0;
            let batchWallMs: number | null = null;
            let batchTransferBytes: number | null = null;
            if (concurrentTargets.length > 0) {
                setStageText(`5/5 实测 ${concurrentTargets.length} 台车批量与并发对比吞吐…`);
                try {
                    const qs = concurrentTargets
                        .map((item) => `file=${encodeURIComponent(item.fileName)}`)
                        .join('&');
                    const batchRes = await measureFetchJson<MobileAssetsBatchPayload>(
                        `./api/assets/batch?${qs}`,
                        { bypassCache: true },
                    );
                    batchWallMs = batchRes.totalMs;
                    batchTransferBytes = batchRes.transferBytes;
                } catch (err) {
                    if (err instanceof MobileApiError && err.kind === 'auth') throw err;
                }

                const tStart = performance.now();
                const batch = await Promise.all(
                    concurrentTargets.map((item) =>
                        measureFetchJson<MobileAssetDetail>(
                            `./api/assets/${encodeURIComponent(item.fileName)}`,
                            { bypassCache: true },
                        ),
                    ),
                );
                concurrentWallMs = Math.max(0, performance.now() - tStart);
                concurrentTotalRawBytes = batch.reduce((sum, r) => sum + r.rawBytes, 0);
            }
            setProgressPct(100);

            const pingMinMs = Math.min(...pingsMs);
            const pingAvgMs = pingsMs.reduce((a, b) => a + b, 0) / pingsMs.length;
            const pingP95Ms = percentile(pingsMs, 95);
            const verdict = evaluateGrade(pingAvgMs, batchWallMs ?? concurrentWallMs);

            const now = new Date();
            const pad = (n: number) => String(n).padStart(2, '0');
            setReport({
                testedAt: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
                pingsMs,
                pingMinMs,
                pingAvgMs,
                pingP95Ms,
                cacheWarm,
                bootstrapColdMs,
                bootstrapCachedMs,
                bootstrapRawBytes,
                bootstrapTransferBytes,
                assetsCount: coldAssets.data.length,
                assetsColdMs: coldAssets.totalMs,
                assetsParseMs: coldAssets.parseMs,
                assetsRawBytes: coldAssets.rawBytes,
                assetsTransferBytes: coldAssets.transferBytes,
                assetsCachedMs: cachedAssets.totalMs,
                singleFileName: targetSample?.productName ?? null,
                singleParamCount,
                singleNetworkMs,
                singleParseMs,
                singleRawBytes,
                concurrentCount: concurrentTargets.length,
                concurrentWallMs,
                concurrentTotalRawBytes,
                batchWallMs,
                batchTransferBytes,
                grade: verdict.grade,
                gradeLabel: verdict.label,
                summaryHint: verdict.hint,
            });
            setStageText('全链路诊断完成');
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setError(err instanceof Error ? err.message : '性能诊断执行失败，请检查网络连接');
        } finally {
            setRunning(false);
        }
    };

    const copyReport = async () => {
        if (!report) return;
        const ratio =
            report.assetsTransferBytes && report.assetsRawBytes > 0
                ? `（压缩率 ${Math.max(0, Math.round((1 - report.assetsTransferBytes / report.assetsRawBytes) * 100))}%）`
                : '';
        const text = [
            `【VPW 手机查看 · 全链路性能诊断报告】`,
            `时间：${report.testedAt} ｜ 综合评级：${report.gradeLabel}`,
            `1. 中继 RTT 往返（5次）：最小 ${formatMs(report.pingMinMs)} / 平均 ${formatMs(report.pingAvgMs)} / P95 ${formatMs(report.pingP95Ms)}`,
            `2. 全量资产索引（${report.assetsCount} 车）：冷拉 ${formatMs(report.assetsColdMs)}（原始 ${formatBytes(report.assetsRawBytes)} / 传输 ${formatBytes(report.assetsTransferBytes)}${ratio}）｜缓存复用 ${formatMs(report.assetsCachedMs)}`,
            ...(report.bootstrapColdMs !== null
                ? [
                      `   └ 首屏聚合 /api/bootstrap：冷拉 ${formatMs(report.bootstrapColdMs)} / 复用 ${formatMs(report.bootstrapCachedMs ?? 0)}（原始 ${formatBytes(report.bootstrapRawBytes)} / 传输 ${formatBytes(report.bootstrapTransferBytes)}）`,
                  ]
                : []),
            `3. 单车详情（${report.singleParamCount} 项参数）：网络 ${formatMs(report.singleNetworkMs)} + 解析 ${formatMs(report.singleParseMs)}（${formatBytes(report.singleRawBytes)}）`,
            `4. ${report.concurrentCount} 车对比：并发 ${formatMs(report.concurrentWallMs)}${report.batchWallMs !== null ? ` ｜ 批量 /api/assets/batch ${formatMs(report.batchWallMs)}（传输 ${formatBytes(report.batchTransferBytes)}）` : ''}（总原文 ${formatBytes(report.concurrentTotalRawBytes)}）`,
            `诊断建议：${report.summaryHint}`,
        ].join('\n');
        const ok = await copyMobileText(text);
        onNotify(ok ? '已复制全链路诊断报告' : '复制失败，请检查浏览器剪贴板权限');
    };

    const maxPing = report ? Math.max(...report.pingsMs, 1) : 1;
    const compressionPct =
        report && report.assetsTransferBytes && report.assetsRawBytes > 0
            ? Math.max(0, Math.round((1 - report.assetsTransferBytes / report.assetsRawBytes) * 100))
            : null;

    return (
        <div className="m-diagnostics-page">
            <header className="m-header">
                <div className="m-header-row">
                    <button type="button" className="m-btn m-btn-sm" onClick={onBack}>
                        <IconChevronLeft size={16} />
                        <span>返回</span>
                    </button>
                    <h1 className="m-title" style={{ flex: 1, textAlign: 'center' }}>
                        全链路性能诊断
                    </h1>
                    <button
                        type="button"
                        className="m-icon-btn"
                        aria-label="复制诊断报告"
                        disabled={!report}
                        onClick={() => void copyReport()}
                    >
                        <IconCopy size={15} />
                    </button>
                </div>
            </header>

            <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <section className="m-card">
                    <div className="m-header-row" style={{ marginBottom: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <IconGauge size={20} />
                            <div>
                                <div style={{ fontWeight: 600 }}>手机 ⇄ 中继 ⇄ 桌面 端到端实测</div>
                                <div className="m-subtitle">
                                    实测延迟、gzip 压缩比、缓存命中与 5 车并发吞吐
                                </div>
                            </div>
                        </div>
                    </div>

                    {running && (
                        <div style={{ marginBottom: 12 }}>
                            <div className="m-header-row" style={{ marginBottom: 6 }}>
                                <span className="m-subtitle">{stageText}</span>
                                <span className="m-subtitle">{progressPct}%</span>
                            </div>
                            <div className="m-perf-progress">
                                <span className="m-perf-progress-bar" style={{ width: `${progressPct}%` }} />
                            </div>
                        </div>
                    )}

                    {error && (
                        <div className="m-error-box" style={{ marginBottom: 12 }}>
                            {error}
                        </div>
                    )}

                    <button
                        type="button"
                        className="m-btn m-btn-primary m-btn-block"
                        disabled={running}
                        onClick={() => void runBenchmark()}
                    >
                        <IconRefresh size={16} />
                        <span>{running ? '正在实测链路…' : report ? '重新执行全链路诊断' : '开始全链路性能诊断'}</span>
                    </button>
                </section>

                {report && (
                    <>
                        {/* 综合评级卡片 */}
                        <section className={`m-card m-perf-grade-${report.grade}`}>
                            <div className="m-header-row" style={{ marginBottom: 6 }}>
                                <div style={{ fontSize: "var(--fs-section)", fontWeight: 700 }}>
                                    综合评级：{report.gradeLabel}
                                </div>
                                <span className="m-subtitle">测于 {report.testedAt}</span>
                            </div>
                            <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>{report.summaryHint}</div>
                        </section>

                        {/* 1. RTT 延迟柱状图 */}
                        <section className="m-card">
                            <div className="m-header-row" style={{ marginBottom: 10 }}>
                                <div style={{ fontWeight: 600 }}>1. 中继 RTT 往返延迟（5 次）</div>
                                <span className="m-pill m-pill-brand">均 {formatMs(report.pingAvgMs)}</span>
                            </div>
                            <div className="m-perf-bars" aria-label="5 次往返延迟柱状图">
                                {report.pingsMs.map((ms, idx) => (
                                    <div key={idx} className="m-perf-bar-col">
                                        <span className="m-perf-bar-val">{Math.round(ms)}</span>
                                        <div className="m-perf-bar-track">
                                            <span
                                                className="m-perf-bar-fill"
                                                style={{ height: `${Math.max(12, Math.round((ms / maxPing) * 100))}%` }}
                                            />
                                        </div>
                                        <span className="m-subtitle">#{idx + 1}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="m-kpi-grid" style={{ marginTop: 10, marginBottom: 0 }}>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">最小延迟</div>
                                    <div className="m-kpi-val">{formatMs(report.pingMinMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">P95 延迟</div>
                                    <div className="m-kpi-val">{formatMs(report.pingP95Ms)}</div>
                                </div>
                            </div>
                        </section>

                        {/* 2. 全量索引 + 压缩率 + 缓存命中 */}
                        <section className="m-card">
                            <div className="m-header-row" style={{ marginBottom: 10 }}>
                                <div style={{ fontWeight: 600 }}>
                                    2. 全量资产目录（{report.assetsCount} 台车）
                                </div>
                                {compressionPct !== null && compressionPct > 0 ? (
                                    <span className="m-pill m-pill-brand">gzip 省 {compressionPct}%</span>
                                ) : (
                                    <span className="m-pill">直传未压缩</span>
                                )}
                            </div>
                            <div className="m-kpi-grid" style={{ marginBottom: 0 }}>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">首次全量拉取</div>
                                    <div className="m-kpi-val">{formatMs(report.assetsColdMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">ETag / 缓存复用</div>
                                    <div className="m-kpi-val">{formatMs(report.assetsCachedMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">原始 JSON 体积</div>
                                    <div className="m-kpi-val">{formatBytes(report.assetsRawBytes)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">实际传输体积</div>
                                    <div className="m-kpi-val">{formatBytes(report.assetsTransferBytes)}</div>
                                </div>
                            </div>
                        </section>

                        {/* 3. 单车全文 & 多车并发对比压测 */}
                        <section className="m-card">
                            <div style={{ fontWeight: 600, marginBottom: 10 }}>
                                3. 单车详情与 {report.concurrentCount} 车并发对比压测
                            </div>
                            <div className="m-kpi-grid" style={{ marginBottom: 0 }}>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">单车网络耗时</div>
                                    <div className="m-kpi-val">{formatMs(report.singleNetworkMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">单车 JSON 解析</div>
                                    <div className="m-kpi-val">{formatMs(report.singleParseMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">{report.concurrentCount} 车并发总耗时</div>
                                    <div className="m-kpi-val">{formatMs(report.concurrentWallMs)}</div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">批量 /api/assets/batch</div>
                                    <div className="m-kpi-val">
                                        {report.batchWallMs !== null ? formatMs(report.batchWallMs) : '—'}
                                    </div>
                                </div>
                                <div className="m-kpi-item">
                                    <div className="m-kpi-label">并发数据总量</div>
                                    <div className="m-kpi-val">{formatBytes(report.concurrentTotalRawBytes)}</div>
                                </div>
                                {report.bootstrapColdMs !== null && (
                                    <div className="m-kpi-item">
                                        <div className="m-kpi-label">首屏 bootstrap 冷/热</div>
                                        <div className="m-kpi-val">
                                            {formatMs(report.bootstrapColdMs)} / {formatMs(report.bootstrapCachedMs ?? 0)}
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="m-subtitle" style={{ marginTop: 10 }}>
                                索引缓存：{report.cacheWarm ? '已命中指纹缓存' : '首次预热'}
                                {report.singleFileName ? ` · 抽样 ${report.singleParamCount} 项参数` : ''}
                            </div>
                        </section>
                    </>
                )}
            </main>
        </div>
    );
};

export default PerfDiagnosticsView;

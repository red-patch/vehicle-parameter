import React from 'react';
import { Alert, Button, Space, Typography, message } from 'antd';
import { CheckOutlined, ExportOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { formatErrorMessage } from '../../utils/errorMessage';
import {
    hasVerifyUpdates,
    type GbVerifyResult,
    type RegulationRecord,
} from '../../utils/regulationTypes';
import { STATUS_TONE } from './RegulationTable';
import StatusDot from '../common/StatusDot';

const { Text } = Typography;

interface Props {
    record: RegulationRecord;
    result: GbVerifyResult | null;
    error: string | null;
    applying: boolean;
    onApply: () => void;
    onDismissError: () => void;
    onDismissResult: () => void;
}

const openExternalUrl = async (url: string) => {
    try {
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
    } catch (e) {
        message.error(formatErrorMessage('打开权威站点失败', e));
    }
};

/** 详情抽屉内嵌的单条国标 SAMR 核验对比卡 */
const RegulationVerifyCard: React.FC<Props> = ({
    record,
    result,
    error,
    applying,
    onApply,
    onDismissError,
    onDismissResult,
}) => {
    if (!error && !result) return null;

    return (
        <>
            {error && (
                <Alert
                    type="warning"
                    showIcon
                    closable
                    onClose={onDismissError}
                    message="国标权威核验未成功"
                    description={error}
                />
            )}
            {result && (
                <div className="rounded-lg border border-default surface-inset p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <Space size={6}>
                            <SafetyCertificateOutlined className="text-brand" />
                            <span className="text-aux font-medium text-1">
                                全国标准信息公共服务平台核验结果
                            </span>
                        </Space>
                        {result.matched && (
                            <Button
                                size="small"
                                type="link"
                                className="px-0 h-auto"
                                icon={<ExportOutlined />}
                                onClick={() => void openExternalUrl(result.matched!.detailUrl)}
                            >
                                查看官网详情
                            </Button>
                        )}
                    </div>

                    {!result.matched ? (
                        <div className="text-aux text-3">
                            未在国标权威平台找到「{result.queryStandardNo}」的精确匹配条目。
                        </div>
                    ) : (
                        <>
                            <div className="text-aux text-2 space-y-1">
                                <div>
                                    匹配条目：<Text strong>{result.matched.fullCode}</Text>
                                    {' · '}
                                    <StatusDot tone={STATUS_TONE[result.matched.status] ?? 'neutral'}>
                                        {result.matched.status}
                                    </StatusDot>
                                    {!result.exactYearMatch && record.year && (
                                        <span className="ml-2 text-caption text-warning-text">
                                            （库内年份 {record.year} 未命中正式版，此为官网推荐版）
                                        </span>
                                    )}
                                </div>
                                <div className="tabular-nums">
                                    发布日期：{result.matched.publishedAt ?? '—'} · 实施日期：
                                    {result.matched.effectiveAt ?? '—'}
                                </div>
                                {result.matched.title && (
                                    <div className="text-3">官网名称：{result.matched.title}</div>
                                )}
                            </div>

                            {result.newerVersions.length > 0 && (
                                <Alert
                                    type="warning"
                                    showIcon
                                    message="发现更新版本（仅提示，不自动建档）"
                                    description={
                                        <Space wrap size={4}>
                                            {result.newerVersions.map(nv => (
                                                <Button
                                                    key={nv.fullCode}
                                                    size="small"
                                                    type="link"
                                                    className="px-1 h-auto"
                                                    icon={<ExportOutlined />}
                                                    onClick={() => void openExternalUrl(nv.detailUrl)}
                                                >
                                                    {nv.fullCode}（{nv.status}
                                                    {nv.effectiveAt ? ` · ${nv.effectiveAt}` : ''}）
                                                </Button>
                                            ))}
                                        </Space>
                                    }
                                />
                            )}

                            <div className="flex items-center justify-between gap-2 pt-1">
                                {hasVerifyUpdates(record, result.matched) ? (
                                    <Button
                                        size="small"
                                        type="primary"
                                        icon={<CheckOutlined />}
                                        loading={applying}
                                        onClick={onApply}
                                    >
                                        采纳状态与日期并保存
                                    </Button>
                                ) : (
                                    <StatusDot tone="success">
                                        <span className="text-aux">当前记录已与官网状态、日期一致</span>
                                    </StatusDot>
                                )}
                                <Button size="small" type="text" onClick={onDismissResult}>
                                    收起
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            )}
        </>
    );
};

export default RegulationVerifyCard;

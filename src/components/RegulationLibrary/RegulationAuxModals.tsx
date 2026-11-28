import React from 'react';
import { Button, Empty, Input, Modal, Radio, Select, Space, Tag, Typography, message } from 'antd';
import type { RegulationVocab } from '../../utils/regulationTypes';

const { Text } = Typography;

interface BatchDomainModalProps {
    open: boolean;
    count: number;
    vocab: RegulationVocab;
    saving: boolean;
    onCancel: () => void;
    onConfirm: (domains: string[], mode: 'add' | 'replace') => Promise<void>;
}

/** 批量为选中法规追加或替换主题域 */
export const BatchDomainModal: React.FC<BatchDomainModalProps> = ({
    open,
    count,
    vocab,
    saving,
    onCancel,
    onConfirm,
}) => {
    const [domains, setDomains] = React.useState<string[]>([]);
    const [mode, setMode] = React.useState<'add' | 'replace'>('add');

    React.useEffect(() => {
        if (open) {
            setDomains([]);
            setMode('add');
        }
    }, [open]);

    return (
        <Modal
            open={open}
            title={`批量设置主题域（已选 ${count} 条）`}
            onCancel={() => { if (!saving) onCancel(); }}
            confirmLoading={saving}
            onOk={() => void onConfirm(domains, mode)}
            okText="确认应用"
            cancelText="取消"
            destroyOnHidden
        >
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <Radio.Group
                    value={mode}
                    onChange={e => setMode(e.target.value)}
                    options={[
                        { label: '在原有主题域基础上追加', value: 'add' },
                        { label: '替换为所选主题域', value: 'replace' },
                    ]}
                />
                <Select
                    mode="multiple"
                    allowClear
                    style={{ width: '100%' }}
                    placeholder="选择要设置的主题域"
                    value={domains}
                    onChange={setDomains}
                    options={vocab.domains.map(d => ({ label: d, value: d }))}
                />
            </Space>
        </Modal>
    );
};

interface VocabModalProps {
    open: boolean;
    vocab: RegulationVocab;
    saving: boolean;
    onCancel: () => void;
    onSave: (domains: string[]) => Promise<void>;
}

/** 主题域词表配置弹窗（局部草稿态，点保存才落盘） */
export const VocabModal: React.FC<VocabModalProps> = ({
    open,
    vocab,
    saving,
    onCancel,
    onSave,
}) => {
    const [draftDomains, setDraftDomains] = React.useState<string[]>([]);
    const [newDomain, setNewDomain] = React.useState('');

    React.useEffect(() => {
        if (open) {
            setDraftDomains([...vocab.domains]);
            setNewDomain('');
        }
    }, [open, vocab.domains]);

    const handleAdd = () => {
        const d = newDomain.trim();
        if (!d) return;
        if (draftDomains.includes(d)) {
            message.info('该主题域已存在');
            return;
        }
        setDraftDomains(prev => [...prev, d]);
        setNewDomain('');
    };

    return (
        <Modal
            open={open}
            title="主题域词表"
            onCancel={() => { if (!saving) onCancel(); }}
            confirmLoading={saving}
            onOk={() => void onSave(draftDomains)}
            okText="保存"
            cancelText="取消"
            destroyOnHidden
        >
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                    每条法规记录可勾选多个主题域，词表随当前法规库同步。
                </Text>
                <Space wrap>
                    {draftDomains.map(d => (
                        <Tag
                            key={d}
                            closable
                            color="geekblue"
                            onClose={e => {
                                e.preventDefault();
                                setDraftDomains(prev => prev.filter(x => x !== d));
                            }}
                        >
                            {d}
                        </Tag>
                    ))}
                </Space>
                <Space.Compact style={{ width: '100%' }}>
                    <Input
                        placeholder="新增主题域"
                        value={newDomain}
                        onChange={e => setNewDomain(e.target.value)}
                        onPressEnter={handleAdd}
                    />
                    <Button onClick={handleAdd}>添加</Button>
                </Space.Compact>
                <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                    层级（{vocab.levels.join(' / ')}）由标准号前缀自动判定，不可编辑。
                </Text>
            </Space>
        </Modal>
    );
};

interface IgnoredFilesModalProps {
    open: boolean;
    files: string[];
    onCancel: () => void;
    onUnignore: (fileName: string) => Promise<void>;
}

/** 已忽略的未登记文件管理弹窗 */
export const IgnoredFilesModal: React.FC<IgnoredFilesModalProps> = ({
    open,
    files,
    onCancel,
    onUnignore,
}) => (
    <Modal
        open={open}
        title={`已忽略文件（${files.length}）`}
        footer={<Button onClick={onCancel}>关闭</Button>}
        onCancel={onCancel}
        destroyOnHidden
    >
        {files.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已忽略的文件" />
        ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
                {files.map(fname => (
                    <div
                        key={fname}
                        className="flex items-center justify-between gap-2 rounded-md border border-default surface-inset px-3 py-2"
                    >
                        <span className="font-mono text-aux text-2 break-all">{fname}</span>
                        <Button size="small" type="link" onClick={() => void onUnignore(fname)}>
                            恢复提示
                        </Button>
                    </div>
                ))}
            </div>
        )}
    </Modal>
);

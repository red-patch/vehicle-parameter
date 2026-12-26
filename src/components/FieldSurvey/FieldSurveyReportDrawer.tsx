import React, { useEffect, useState } from 'react';
import { Button, Drawer, Segmented, Space, Spin, message } from 'antd';
import { CopyOutlined, FolderOpenOutlined } from '@ant-design/icons';
import { openFsPath, readSurveyReportText } from './fieldSurveyService';
import { formatErrorMessage } from '../../utils/errorMessage';

interface FieldSurveyReportDrawerProps {
  open: boolean;
  absDirPath: string;
  reportFiles: string[];
  onClose: () => void;
}

const FieldSurveyReportDrawer: React.FC<FieldSurveyReportDrawerProps> = ({
  open,
  absDirPath,
  reportFiles,
  onClose,
}) => {
  const [selectedFile, setSelectedFile] = useState<string>(reportFiles[0] ?? 'REPORT.md');
  const [state, setState] = useState<{ key: string; text: string }>({ key: '', text: '' });

  const activeFile = reportFiles.includes(selectedFile)
    ? selectedFile
    : (reportFiles[0] ?? 'REPORT.md');
  const requestKey = open && activeFile ? `${absDirPath}::${activeFile}` : '';
  const loading = Boolean(requestKey) && state.key !== requestKey;
  const content = state.key === requestKey ? state.text : '';

  useEffect(() => {
    if (!requestKey || !activeFile) return;
    let alive = true;
    void readSurveyReportText(absDirPath, activeFile)
      .then((text) => {
        if (alive) setState({ key: requestKey, text });
      })
      .catch((err) => {
        if (alive) {
          setState({ key: requestKey, text: '' });
          message.error(formatErrorMessage('读取报告失败', err));
        }
      });
    return () => {
      alive = false;
    };
  }, [requestKey, absDirPath, activeFile]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      message.success('已复制报告 Markdown 全文');
    } catch {
      message.error('复制失败，请手动选中文本复制');
    }
  };

  return (
    <Drawer
      title="调研报告预览"
      open={open}
      onClose={onClose}
      width={720}
      extra={
        <Space>
          <Button icon={<CopyOutlined />} onClick={() => void handleCopy()} disabled={!content}>
            复制全文
          </Button>
          <Button
            icon={<FolderOpenOutlined />}
            onClick={() => void openFsPath(`${absDirPath}/${activeFile}`)}
          >
            外部打开
          </Button>
        </Space>
      }
    >
      {reportFiles.length > 1 && (
        <div className="mb-3">
          <Segmented
            value={activeFile}
            onChange={(val) => setSelectedFile(String(val))}
            options={reportFiles.map((f) => ({ label: f, value: f }))}
          />
        </div>
      )}
      {loading ? (
        <div className="py-16 text-center">
          <Spin />
        </div>
      ) : (
        <pre className="m-0 whitespace-pre-wrap break-words rounded-lg border border-default surface-inset p-4 font-mono text-body text-1 leading-relaxed">
          {content || '报告内容为空'}
        </pre>
      )}
    </Drawer>
  );
};

export default FieldSurveyReportDrawer;

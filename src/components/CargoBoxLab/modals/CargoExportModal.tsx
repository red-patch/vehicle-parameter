import { Button, Modal, Radio, Space, Switch, message } from 'antd';
import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { formatErrorMessage } from '../../../utils/errorMessage';
import {
  buildCompareReportHtml,
  buildSingleSchemeReportHtml,
  buildStandaloneInteractiveHtml,
  exportCargoExcelWorkbook,
  rasterizeSvgToPng,
  sanitizeSchemeForExport,
  triggerDownloadBlob,
  type CargoScheme,
  type CargoViewMode,
} from '../../../utils/cargoBox';

interface CargoExportModalProps {
  open: boolean;
  defaultFormat: string;
  activeScheme: CargoScheme | null;
  compareSchemes: CargoScheme[];
  viewMode: CargoViewMode;
  exportSvg: (clean: boolean) => string;
  syncOpenRatio: number;
  onClose: () => void;
}

export function CargoExportModal({
  open,
  defaultFormat,
  activeScheme,
  compareSchemes,
  viewMode,
  exportSvg,
  syncOpenRatio,
  onClose,
}: CargoExportModalProps) {
  const [format, setFormat] = useState(defaultFormat || 'png');
  const [cleanPng, setCleanPng] = useState(false);

  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!open || format !== 'png') return;
    const frame = requestAnimationFrame(() => setPreview(exportSvg(cleanPng)));
    return () => cancelAnimationFrame(frame);
  }, [open, format, cleanPng, exportSvg]);

  const handleRunExport = async () => {
    if (!activeScheme) return;
    const baseName = activeScheme.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '-');
    try {
      if (format === 'png') {
        const png = await rasterizeSvgToPng(preview, 2);
        const filename = `${baseName}-${viewMode === 'summary' ? '汇总图纸' : viewMode}.png`;
        if (isTauri()) {
          const { save } = await import('@tauri-apps/plugin-dialog');
          const path = await save({ defaultPath: filename, filters: [{ name: 'PNG', extensions: ['png'] }] });
          if (!path) return;
          const { writeFile } = await import('@tauri-apps/plugin-fs');
          await writeFile(path, new Uint8Array(await png.arrayBuffer()));
        } else {
          triggerDownloadBlob(filename, png);
        }
        message.success('已导出高清 PNG');
      } else if (format === 'pdf-single') {
        const html = buildSingleSchemeReportHtml(activeScheme);
        triggerDownloadBlob(`${baseName}-尺寸报告.html`, new Blob([html], { type: 'text/html;charset=utf-8' }));
        message.success('已生成打印级尺寸报告 HTML（打开后可直接打印 / 另存 PDF）');
      } else if (format === 'pdf-compare') {
        const list = compareSchemes.length > 0 ? compareSchemes : [activeScheme];
        const html = buildCompareReportHtml(list, syncOpenRatio);
        triggerDownloadBlob(`货箱多方案对比报告.html`, new Blob([html], { type: 'text/html;charset=utf-8' }));
        message.success('已生成多方案对比报告 HTML（打开后可打印 / 另存 PDF）');
      } else if (format === 'excel') {
        const list = compareSchemes.length > 0 ? compareSchemes : [activeScheme];
        exportCargoExcelWorkbook(list, `${baseName}-货箱数据.xlsx`);
        message.success('已导出 Excel 工作簿');
      } else if (format === 'html-offline') {
        const list = compareSchemes.length > 0 ? compareSchemes : [activeScheme];
        const html = buildStandaloneInteractiveHtml(list);
        triggerDownloadBlob(`${baseName}-离线交互演示.html`, new Blob([html], { type: 'text/html;charset=utf-8' }));
        message.success('已导出脱敏离线交互 HTML');
      } else if (format === 'json') {
        const clean = sanitizeSchemeForExport(activeScheme);
        triggerDownloadBlob(
          `${baseName}.json`,
          new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json;charset=utf-8' }),
        );
        message.success('已导出 JSON 方案');
      }
      onClose();
    } catch (err) {
      message.error(formatErrorMessage('导出失败', err));
    }
  };

  return (
    <Modal open={open} title="导出货箱设计成果" onCancel={onClose} footer={null} width={460} destroyOnHidden>
      <div className="space-y-3">
        <Radio.Group value={format} onChange={(e) => setFormat(e.target.value)} className="flex flex-col gap-2">
          <Radio value="png">{viewMode === 'summary' ? '汇总图纸 PNG' : '当前视图 PNG'}</Radio>
          <Radio value="pdf-single">单方案尺寸 PDF（打印级 HTML + 矢量 SVG）</Radio>
          <Radio value="pdf-compare">多方案对比 PDF（同尺度打印级 HTML）</Radio>
          <Radio value="excel">Excel 工作簿（箱体/门洞/构件/测量/对比）</Radio>
          <Radio value="html-offline">独立离线交互 HTML（脱敏、零外网 CDN）</Radio>
          <Radio value="json">JSON 方案文件（支持导入往返编辑）</Radio>
        </Radio.Group>

        {format === 'png' && preview && (
          <img
            alt="导出预览"
            className="w-full max-h-80 object-contain"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview)}`}
          />
        )}
        {format === 'png' && (
          <div className="flex items-center justify-between text-caption">
            <span>导出纯净图（隐藏标注文字）</span>
            <Switch size="small" checked={cleanPng} onChange={setCleanPng} />
          </div>
        )}

        <Space className="pt-2">
          <Button disabled={format === 'png' && !preview} type="primary" onClick={() => void handleRunExport()}>
            立即导出
          </Button>
          <Button onClick={onClose}>取消</Button>
        </Space>
      </div>
    </Modal>
  );
}

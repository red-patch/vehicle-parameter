import React, { useState, type ReactNode } from 'react';
import { Button, Drawer } from 'antd';
import { DownOutlined, ReadOutlined, RightOutlined } from '@ant-design/icons';
import StatusDot, { type StatusTone } from './StatusDot';

export interface GuideQuickStep {
  step: string;
  title: string;
  detail: string;
}

export interface EngineeringCheckItem {
  id: string;
  status: 'pass' | 'warn' | 'fail';
  title: string;
  currentValue: string;
  referenceRange?: string;
  explanation: string;
}

export interface EngineeringInsightItem {
  id: string;
  question: string;
  answer: string;
}

export interface EngineeringGuideTriggerProps {
  checks: EngineeringCheckItem[];
  onClick: () => void;
}

const STATUS_TO_TONE: Record<EngineeringCheckItem['status'], StatusTone> = {
  pass: 'success',
  warn: 'warning',
  fail: 'danger',
};

const STATUS_ORDER: Record<EngineeringCheckItem['status'], number> = {
  fail: 0,
  warn: 1,
  pass: 2,
};

function summarizeCheckStatus(checks: EngineeringCheckItem[]): {
  tone: StatusTone;
  issueCount: number;
  failCount: number;
  warnCount: number;
} {
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const issueCount = failCount + warnCount;
  const tone: StatusTone = failCount > 0 ? 'danger' : warnCount > 0 ? 'warning' : 'success';
  return { tone, issueCount, failCount, warnCount };
}

/**
 * 顶栏统一入口按钮：「计算逻辑与核验」+ 实时体检状态点
 */
export const EngineeringGuideTrigger: React.FC<EngineeringGuideTriggerProps> = ({
  checks,
  onClick,
}) => {
  const { tone, issueCount } = summarizeCheckStatus(checks);
  return (
    <Button size="small" icon={<ReadOutlined />} onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        <span>计算逻辑与核验</span>
        <StatusDot tone={tone}>
          {issueCount > 0 ? (
            <span className="text-caption tabular-nums">{issueCount}</span>
          ) : null}
        </StatusDot>
      </span>
    </Button>
  );
};

export interface EngineeringGuideDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  storageKey: string;
  quickSteps: GuideQuickStep[];
  flowDiagram: ReactNode;
  checks: EngineeringCheckItem[];
  insights: EngineeringInsightItem[];
}

/**
 * 跨三大研究模块统一的右滑「计算逻辑与核验」抽屉：
 * - 无遮罩（mask={false}），支持边调左侧参数边观察右侧实时算式与体检灯变化；
 * - 固定三段骨架：① 3 步快速上手（可折叠记忆）→ ② 实时数值链路图 → ③ 工程体检清单 + 高频困惑图解。
 */
const EngineeringGuideDrawer: React.FC<EngineeringGuideDrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  storageKey,
  quickSteps,
  flowDiagram,
  checks,
  insights,
}) => {
  const [stepsCollapsed, setStepsCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });

  const toggleSteps = () => {
    setStepsCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(storageKey, next ? '1' : '0');
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const sortedChecks = [...checks].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status],
  );
  const { failCount, warnCount } = summarizeCheckStatus(checks);
  const passCount = checks.length - failCount - warnCount;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      width={448}
      mask={false}
      title={
        <div className="flex flex-col gap-0.5">
          <span className="text-body font-semibold text-1">{title}</span>
          {subtitle && <span className="text-caption font-normal text-3">{subtitle}</span>}
        </div>
      }
      styles={{ body: { padding: '12px 16px' } }}
    >
      <div className="flex flex-col gap-4">
        {/* ① 3 步快速上手 */}
        <section className="rounded-lg border border-default surface-container overflow-hidden">
          <button
            type="button"
            onClick={toggleSteps}
            className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[var(--surface-hover)] transition-colors"
          >
            <span className="text-body font-medium text-1">3 步快速上手</span>
            <span className="inline-flex items-center gap-1 text-caption text-3">
              <span>{stepsCollapsed ? '展开' : '收起'}</span>
              {stepsCollapsed ? (
                <RightOutlined className="text-[11px]" />
              ) : (
                <DownOutlined className="text-[11px]" />
              )}
            </span>
          </button>
          {!stepsCollapsed && (
            <div className="px-3 pb-3 pt-1 border-t border-default/60 flex flex-col gap-2">
              {quickSteps.map((s) => (
                <div key={s.step} className="flex items-start gap-2 text-caption">
                  <span className="w-5 h-5 rounded-full bg-brand-weak text-brand font-semibold inline-flex items-center justify-center shrink-0 tabular-nums">
                    {s.step}
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-1 font-medium">{s.title}</span>
                    <span className="text-3 leading-snug">{s.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ② 实时数值计算链路图 */}
        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-1">实时计算链路示意</span>
            <span className="text-caption text-3">随左侧参数实时联动</span>
          </div>
          <div className="rounded-lg border border-default surface-container p-2.5">
            {flowDiagram}
          </div>
        </section>

        {/* ③ 当前方案工程体检 */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-body font-medium text-1">当前方案工程体检（Check）</span>
            <div className="flex items-center gap-2 text-caption tabular-nums">
              {failCount > 0 && <span className="text-danger-text font-medium">{failCount} 异常</span>}
              {warnCount > 0 && <span className="text-warning-text font-medium">{warnCount} 关注</span>}
              <span className="text-success-text">{passCount} 通过</span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            {sortedChecks.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col gap-1 text-caption"
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusDot tone={STATUS_TO_TONE[item.status]}>
                    <span className="text-1 font-medium">{item.title}</span>
                  </StatusDot>
                  <span className="text-2 font-medium tabular-nums shrink-0">
                    {item.currentValue}
                  </span>
                </div>
                <div className="text-3 leading-snug">{item.explanation}</div>
                {item.referenceRange && (
                  <div className="text-3 tabular-nums">参考区间：{item.referenceRange}</div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* ④ 高频困惑点图解 */}
        {insights.length > 0 && (
          <section className="flex flex-col gap-2">
            <span className="text-body font-medium text-1">常见逻辑答疑</span>
            <div className="flex flex-col gap-1.5">
              {insights.map((ins) => (
                <div
                  key={ins.id}
                  className="rounded-lg surface-inset px-3 py-2 flex flex-col gap-1 text-caption"
                >
                  <span className="text-1 font-medium">{ins.question}</span>
                  <span className="text-2 leading-relaxed">{ins.answer}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Drawer>
  );
};

export default EngineeringGuideDrawer;

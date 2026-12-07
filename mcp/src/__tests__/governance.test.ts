// @vitest-environment node
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GovernanceEngine, GovernanceError } from '../governance/engine';
import { buildGovernancePolicy, createReadOnlyGovernancePolicy } from '../governance/guard';
import { LocalDiskProvider } from '../provider/localProvider';
import { createFixtureLibrary } from './fixtures';

const tempDirs: string[] = [];
afterEach(() => {
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('GovernanceEngine 6 hard guardrails', () => {
    it('blocks governance on remote mode and defaults to disabled', () => {
        const ro = createReadOnlyGovernancePolicy();
        expect(ro.enabled).toBe(false);

        expect(() =>
            buildGovernancePolicy({ allowGovernance: true, providerMode: 'remote' }),
        ).toThrow('永久严格只读');
    });

    it('enforces tier1 scope, human confirmation, stale fingerprint detection, and rollback', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        const policy = buildGovernancePolicy({
            allowGovernance: true,
            providerMode: 'local',
            scopeRaw: 'tier1',
        });
        const engine = new GovernanceEngine(provider, provider, policy);

        // Tier 1 必须拒绝 Tier 2 软退役
        await expect(
            engine.propose(
                [{ type: 'deprecate_asset', fileName: 'V6E_50_国轩.json', reason: 'test' }],
                '尝试越权',
            ),
        ).rejects.toThrow('tier2');

        const metaBefore = readFileSync(join(root, '_asset_meta.json'), 'utf8');
        const tagsBefore = readFileSync(join(root, '_asset_tags.json'), 'utf8');

        // 合法 Tier 1 propose 绝不写盘
        const plan = await engine.propose(
            [
                { type: 'set_alias', fileName: 'V6E_50_国轩.json', alias: '远程V6E-50度', reason: '补齐简称' },
                { type: 'add_tags', fileName: 'V6E_50_国轩.json', tags: ['关键车型'], reason: '投标主推' },
            ],
            '补齐V6E别名与标签',
        );
        expect(plan.requiresHumanConfirmation).toBe(true);
        expect(readFileSync(join(root, '_asset_meta.json'), 'utf8')).toBe(metaBefore);
        expect(readFileSync(join(root, '_asset_tags.json'), 'utf8')).toBe(tagsBefore);

        // humanConfirmed: false 必须被拒
        await expect(
            engine.apply({ planId: plan.planId, planHash: plan.planHash, humanConfirmed: false }),
        ).rejects.toThrow('humanConfirmed: true');

        // 正确确认后原子落盘，并生成快照与审计日志
        const applied = await engine.apply({
            planId: plan.planId,
            planHash: plan.planHash,
            humanConfirmed: true,
        });
        expect(applied.affectedAssets).toEqual(['V6E_50_国轩.json']);
        expect(existsSync(join(root, '_history', '_agent_ops', `${applied.opId}.json`))).toBe(true);
        expect(JSON.parse(readFileSync(join(root, '_asset_meta.json'), 'utf8'))['V6E_50_国轩.json'].alias).toBe(
            '远程V6E-50度',
        );
        expect(JSON.parse(readFileSync(join(root, '_asset_tags.json'), 'utf8'))['V6E_50_国轩.json']).toContain(
            '关键车型',
        );

        // 同一 planId 单次消费，不可重放
        await expect(
            engine.apply({ planId: plan.planId, planHash: plan.planHash, humanConfirmed: true }),
        ).rejects.toThrow(GovernanceError);

        // 一键回滚应字节级恢复原旁路文件
        const rb = await engine.rollback(applied.opId);
        expect(rb.targetOpId).toBe(applied.opId);
        expect(readFileSync(join(root, '_asset_meta.json'), 'utf8')).toBe(metaBefore);
        expect(readFileSync(join(root, '_asset_tags.json'), 'utf8')).toBe(tagsBefore);
    });

    it('rejects stale plans when disk changes between propose and apply', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        const policy = buildGovernancePolicy({
            allowGovernance: true,
            providerMode: 'local',
            scopeRaw: 'tier1,tier2',
        });
        const engine = new GovernanceEngine(provider, provider, policy);

        const plan = await engine.propose(
            [{ type: 'deprecate_asset', fileName: 'V6E_50_国轩.json', reason: '退役测试' }],
            '软退役 V6E',
        );

        // 模拟桌面端在提案后修改了磁盘文件
        writeFileSync(
            join(root, 'Another_New.json'),
            JSON.stringify({ version: '1.0', productName: '并发新车', parameters: [] }),
        );

        await expect(
            engine.apply({ planId: plan.planId, planHash: plan.planHash, humanConfirmed: true }),
        ).rejects.toThrow('发生变化');
    });

    it('trips blast-radius and empty-library circuit breakers on oversized or wipeout proposals', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        const policy = buildGovernancePolicy({
            allowGovernance: true,
            providerMode: 'local',
            scopeRaw: 'tier1,tier2',
            maxFilesPerPlan: 1,
        });
        const engine = new GovernanceEngine(provider, provider, policy);

        // 超过 maxFilesPerPlan=1
        await expect(
            engine.propose(
                [
                    { type: 'set_alias', fileName: 'V8E_89_宁德.json', alias: 'A', reason: 'r1' },
                    { type: 'set_alias', fileName: 'V6E_50_国轩.json', alias: 'B', reason: 'r2' },
                ],
                '超限批量改名',
            ),
        ).rejects.toThrow('防清库熔断');

        // 尝试同时退役全部 2 台活跃活体 -> 拒绝清库
        const policy2 = buildGovernancePolicy({
            allowGovernance: true,
            providerMode: 'local',
            scopeRaw: 'tier1,tier2',
            maxFilesPerPlan: 10,
        });
        const engine2 = new GovernanceEngine(provider, provider, policy2);
        await expect(
            engine2.propose(
                [
                    { type: 'deprecate_asset', fileName: 'V8E_89_宁德.json', reason: 'r1' },
                    { type: 'deprecate_asset', fileName: 'V6E_50_国轩.json', reason: 'r2' },
                ],
                '尝试清空活跃车',
            ),
        ).rejects.toThrow('防清库熔断');
    });
});

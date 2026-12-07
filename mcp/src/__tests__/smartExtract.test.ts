// @vitest-environment node
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { composeRuleValue, resolveRuleSources } from '../../../src/utils/bidFieldMappingPure';
import { findBestMatch } from '../../../src/utils/matchingEngine';
import { LocalDiskProvider } from '../provider/localProvider';
import { createFixtureLibrary } from './fixtures';

const tempDirs: string[] = [];
afterEach(() => {
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('smart extraction parity with matchingEngine & bidFieldMappingPure', () => {
    it('resolves exact, normalized, alias, missing and multi-source templates', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        const detail = await provider.getAssetDetail('V8E_89_宁德.json');

        // 同义词：车长 -> 外形尺寸长
        const lenMatch = findBestMatch('车长', detail.parameters, 0.4);
        expect(lenMatch.matchType).toBe('alias');
        expect(lenMatch.matchedParam?.value).toBe('5490');

        // 归一化：动力电池包电量 -> 动力电池包电量（kWh）
        const capMatch = findBestMatch('动力电池包电量', detail.parameters, 0.4);
        expect(capMatch.matchType).toBe('normalized');
        expect(capMatch.matchedParam?.value).toBe('89.1（磷酸铁锂）');

        // 不存在的字段不得臆造值
        const missMatch = findBestMatch('激光雷达型号', detail.parameters, 0.4);
        expect(missMatch.matchType).toBe('none');
        expect(missMatch.matchedParam).toBeUndefined();

        // 投标映射方案组合模板：{0}×{1}×{2}
        const schemes = await provider.getBidMappings();
        const sizeRule = schemes[0].rules[0];
        const resolutions = resolveRuleSources(sizeRule, detail.parameters);
        const composed = composeRuleValue(sizeRule, resolutions);
        expect(composed.ready).toBe(true);
        expect(composed.text).toBe('5490×1998×2550');
    });
});

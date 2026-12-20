import { describe, expect, it, vi } from 'vitest';
import type { OpenAiModelConfig } from '../../../store/adasScenarioStore';
import { PRESET_NARROW_CURBSIDE } from '../presets';
import { exportSceneBundle } from '../storage';
import {
  buildCopyableDslPrompt,
  extractJsonFromModelText,
  generateSceneDslWithModel,
  generateSceneImageWithModel,
  validateGeneratedSceneDsl,
} from '../aiClient';

const VALID_CONFIG: OpenAiModelConfig = {
  baseUrl: 'https://example.invalid/v1',
  model: 'gpt-4o-mini',
  apiKey: 'sk-test-secret-key-9999',
};

describe('adasScenario aiClient — DSL gate, CORS/401/timeout & image fallback', () => {
  it('embeds JSON Schema in copyable prompt and extracts fenced JSON cleanly', () => {
    const prompt = buildCopyableDslPrompt('双车道窄路会车');
    expect(prompt).toContain('JSON Schema:');
    expect(prompt).toContain('双车道窄路会车');

    const extracted = extractJsonFromModelText('Here is JSON:\n```json\n{"a": 1}\n```');
    expect(extracted).toBe('{"a": 1}');
  });

  it('rejects invalid JSON, schema violations, and disallowed $expr namespaces/functions', () => {
    expect(validateGeneratedSceneDsl('{bad json').ok).toBe(false);

    const badExprScene = {
      ...PRESET_NARROW_CURBSIDE,
      id: 'ai-bad-expr',
      computedMetrics: [
        { key: 'evil', label: 'Evil', unit: 'm', expr: 'Math.max(1, 2)' },
      ],
    };
    const res = validateGeneratedSceneDsl(JSON.stringify(badExprScene));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.message.includes('EXPR_SYNTAX_ERROR'))).toBe(true);
    }
  });

  it('validates clean DSL and strips preset-* prefix automatically', () => {
    const res = validateGeneratedSceneDsl(JSON.stringify(PRESET_NARROW_CURBSIDE));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.wasPresetIdRenamed).toBe(true);
      expect(res.scene.id.startsWith('preset-')).toBe(false);
    }
  });

  it('handles 401 unauthorized, AbortError timeout, and TypeError CORS/network cleanly', async () => {
    const fetch401 = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;
    const r401 = await generateSceneDslWithModel(VALID_CONFIG, 'test', { fetchImpl: fetch401 });
    expect(r401.ok).toBe(false);
    if (!r401.ok) expect(r401.error.code).toBe('UNAUTHORIZED');

    const fetchAbort = vi.fn(async () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    }) as unknown as typeof fetch;
    const rTimeout = await generateSceneDslWithModel(VALID_CONFIG, 'test', {
      fetchImpl: fetchAbort,
      timeoutMs: 1000,
    });
    expect(rTimeout.ok).toBe(false);
    if (!rTimeout.ok) expect(rTimeout.error.code).toBe('TIMEOUT');

    const fetchCors = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const rCors = await generateSceneDslWithModel(VALID_CONFIG, 'test', { fetchImpl: fetchCors });
    expect(rCors.ok).toBe(false);
    if (!rCors.ok) {
      expect(rCors.error.code).toBe('CORS_OR_NETWORK');
      expect(rCors.error.message).toContain('CORS');
      expect(rCors.error.hint).toContain('Access-Control-Allow-Origin');
    }
  });

  it('flags canFallbackToTextToImage when /images/edits returns 404 and succeeds on /images/generations', async () => {
    const fetch404 = vi.fn(async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch;
    const editRes = await generateSceneImageWithModel(VALID_CONFIG, {
      prompt: 'beautify',
      mode: 'edit',
      baseImagePngBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      fetchImpl: fetch404,
    });
    expect(editRes.ok).toBe(false);
    if (!editRes.ok) {
      expect(editRes.error.code).toBe('UNSUPPORTED_IMAGE_EDIT');
      expect(editRes.error.canFallbackToTextToImage).toBe(true);
    }

    const fetchGen = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ b64_json: 'iVBORw0KGgo=' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;
    const genRes = await generateSceneImageWithModel(VALID_CONFIG, {
      prompt: 'beautify',
      mode: 'generate',
      fetchImpl: fetchGen,
    });
    expect(genRes.ok).toBe(true);
    if (genRes.ok) {
      expect(genRes.usedMode).toBe('generate');
      expect(genRes.dataUrl).toBe('data:image/png;base64,iVBORw0KGgo=');
    }
  });

  it('never leaks apiKey into exported .vpwscene.json exchange bundles', () => {
    const exported = exportSceneBundle(PRESET_NARROW_CURBSIDE, {});
    expect(exported).not.toContain('apiKey');
    expect(exported).not.toContain(VALID_CONFIG.apiKey);
  });
});

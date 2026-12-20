import type { OpenAiModelConfig } from '../../store/adasScenarioStore';
import type { AdasSceneDocument } from '../../types/adasScenario';
import { evaluateSceneSet } from './evaluator';
import {
  AdasSceneSchema,
  getAdasSceneJsonSchema,
  isPresetScenarioId,
  sanitizeUserScenarioId,
} from './schema';
import { resolveEgoVehicle } from './vehicleAdapter';

export const DEFAULT_AI_TIMEOUT_MS = 60_000;

export interface DslValidationIssue {
  path: string;
  message: string;
}

export type DslValidationResult =
  | {
      ok: true;
      scene: AdasSceneDocument;
      formattedJson: string;
      wasPresetIdRenamed: boolean;
    }
  | {
      ok: false;
      issues: DslValidationIssue[];
      rawJsonText: string;
    };

export type AiClientErrorCode =
  | 'CONFIG_MISSING'
  | 'UNAUTHORIZED'
  | 'CORS_OR_NETWORK'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'UNSUPPORTED_IMAGE_EDIT'
  | 'INVALID_RESPONSE';

export interface AiClientError {
  code: AiClientErrorCode;
  message: string;
  hint?: string;
  canFallbackToTextToImage?: boolean;
}

export type AiDslGenerateResult =
  | { ok: true; scene: AdasSceneDocument; rawText: string; formattedJson: string }
  | { ok: false; error: AiClientError; rawText?: string; issues?: DslValidationIssue[] };

export type AiImageGenerateResult =
  | { ok: true; dataUrl: string; usedMode: 'edit' | 'generate' }
  | { ok: false; error: AiClientError };

// ==================== Prompt Builders ====================

export function buildDslSystemPrompt(): string {
  const jsonSchema = JSON.stringify(getAdasSceneJsonSchema());
  return [
    '你是 VPW 智驾场景可视化中心的 Scene DSL v1 生成专家。',
    '请仅输出严格符合下方 JSON Schema 的单个 JSON 对象，不要包含额外解释或注释。',
    '核心约束：',
    '1. 坐标系为右手米制平面直角坐标系（单位 m，+X 向右，+Y 向上，headingDeg 以 +X 为 0° 逆时针递增）。',
    '2. 场景 id 必须匹配 ^[a-z0-9][a-z0-9_-]{0,63}$ 且严禁以 "preset-" 开头。',
    '3. 所有图元按 type 判别联合定义；$expr 仅允许纯算术 +-*/() 与白名单命名空间 param.* / ego.* / metric.*，严禁函数调用。',
    '4. 若有多个工况或前后对比，请写入 variants[] 并按需设置 variantCompareMode 为 "tabs" 或 "side_by_side"。',
    `JSON Schema: ${jsonSchema}`,
  ].join('\n');
}

export function buildCopyableDslPrompt(userDescription: string): string {
  const desc = userDescription.trim() || '请描述你要可视化的智驾场景（如道路拓扑、车位、车辆位姿、轨迹、净余量红线或步骤动画）。';
  return `${buildDslSystemPrompt()}\n\n用户场景需求：\n${desc}\n\n请直接输出合法的 Scene DSL v1 JSON：`;
}

export function buildImageBeautifyPrompt(scene: AdasSceneDocument, customPrompt?: string): string {
  const base = [
    'Clean top-down / isometric autonomous driving engineering illustration based on the provided schematic layout.',
    `Scene: ${scene.title} (${scene.summary}).`,
    'Preserve exact road geometry, lane markings, parking bay positions, ego vehicle orientation, and trajectory lines.',
    'Style: crisp modern ADAS HMI presentation diagram, subtle ambient lighting, high legibility, no watermark, no garbled text.',
  ].join(' ');
  return customPrompt?.trim() ? `${base} Additional instructions: ${customPrompt.trim()}` : base;
}

// ==================== JSON Extraction & Strict Validation Gate ====================

export function extractJsonFromModelText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * Unified Zod v4 + `$expr` whitelist + `computedMetrics` DAG validation gate.
 * Used identically by in-app DSL editor, pasted JSON import, and AI text model outputs.
 */
export function validateGeneratedSceneDsl(
  rawText: string,
  options: { allowPresetId?: boolean } = {},
): DslValidationResult {
  const extracted = extractJsonFromModelText(rawText);
  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(extracted);
  } catch (err) {
    return {
      ok: false,
      rawJsonText: extracted,
      issues: [
        {
          path: '$',
          message: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }

  if (!parsedObj || typeof parsedObj !== 'object' || Array.isArray(parsedObj)) {
    return {
      ok: false,
      rawJsonText: extracted,
      issues: [{ path: '$', message: '顶层内容必须是 JSON 对象' }],
    };
  }

  const candidate = { ...(parsedObj as Record<string, unknown>) };
  let wasPresetIdRenamed = false;
  if (!options.allowPresetId && typeof candidate.id === 'string' && isPresetScenarioId(candidate.id)) {
    candidate.id = sanitizeUserScenarioId(candidate.id) ?? `ai-scene-${Date.now().toString(36).slice(-4)}`;
    wasPresetIdRenamed = true;
  }

  const zodRes = AdasSceneSchema.safeParse(candidate);
  if (!zodRes.success) {
    return {
      ok: false,
      rawJsonText: extracted,
      issues: zodRes.error.issues.map((i) => ({
        path: i.path.length > 0 ? i.path.join('.') : '$',
        message: i.message,
      })),
    };
  }

  // Dry-run evaluator to enforce $expr namespace whitelist & computedMetrics cycle detection
  const ego = resolveEgoVehicle(
    zodRes.data.vehicleSnapshot ? { estimated: zodRes.data.vehicleSnapshot } : {},
  );
  const evalSet = evaluateSceneSet(zodRes.data, {}, ego, 0);
  const fatalDiagnostics = evalSet.diagnostics.filter(
    (d) =>
      d.code === 'EXPR_SYNTAX_ERROR' ||
      d.code === 'EXPR_UNKNOWN_IDENT' ||
      d.code === 'METRIC_CYCLE',
  );

  if (fatalDiagnostics.length > 0) {
    return {
      ok: false,
      rawJsonText: JSON.stringify(zodRes.data, null, 2),
      issues: fatalDiagnostics.map((d) => ({
        path: d.sourceId ?? 'evaluator',
        message: `[${d.code}] ${d.message}`,
      })),
    };
  }

  return {
    ok: true,
    scene: zodRes.data,
    formattedJson: JSON.stringify(zodRes.data, null, 2),
    wasPresetIdRenamed,
  };
}

// ==================== Fetch Helpers ====================

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function classifyFetchFailure(err: unknown, timeoutMs: number): AiClientError {
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      code: 'TIMEOUT',
      message: `请求超时（>${Math.round(timeoutMs / 1000)}s）`,
      hint: '请检查网络连通性或模型响应速度，也可以改用「一键复制 Prompt / 手动粘贴 JSON」。',
    };
  }
  if (err instanceof TypeError) {
    return {
      code: 'CORS_OR_NETWORK',
      message: '网络请求被拦截或无法连接（可能是目标 API 未开启浏览器 CORS 允许头）',
      hint: '一期使用浏览器原生 fetch。若网关未配置 Access-Control-Allow-Origin，请使用「一键复制 Prompt」在外部客户端生成后粘贴 JSON，或手动上传效果图。',
    };
  }
  return {
    code: 'HTTP_ERROR',
    message: err instanceof Error ? err.message : String(err),
  };
}

export async function generateSceneDslWithModel(
  config: OpenAiModelConfig,
  userDescription: string,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<AiDslGenerateResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!baseUrl || !config.model.trim() || !config.apiKey.trim()) {
    return {
      ok: false,
      error: {
        code: 'CONFIG_MISSING',
        message: '尚未配置文本模型的 Base URL、Model 或 API Key',
        hint: '请前往「设置 → Agent 接入」底部的智驾场景 AI 模型配置卡片填写，或直接使用「一键复制 Prompt」离线流。',
      },
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetchFn(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        temperature: 0.2,
        messages: [
          { role: 'system', content: buildDslSystemPrompt() },
          { role: 'user', content: userDescription.trim() },
        ],
      }),
    });

    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: `模型鉴权失败（HTTP ${resp.status}），请检查 API Key 是否有效或有对应模型权限。`,
        },
      };
    }

    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      return {
        ok: false,
        error: {
          code: 'HTTP_ERROR',
          message: `模型接口返回 HTTP ${resp.status}${bodyText ? `：${bodyText.slice(0, 160)}` : ''}`,
        },
      };
    }

    const payload = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = payload?.choices?.[0]?.message?.content ?? '';
    if (!rawText.trim()) {
      return {
        ok: false,
        error: {
          code: 'INVALID_RESPONSE',
          message: '模型返回内容为空',
        },
      };
    }

    const validated = validateGeneratedSceneDsl(rawText);
    if (!validated.ok) {
      return {
        ok: false,
        rawText: validated.rawJsonText,
        issues: validated.issues,
        error: {
          code: 'INVALID_RESPONSE',
          message: `模型输出的 DSL 未通过 Schema / $expr 校验（共 ${validated.issues.length} 处问题），已在编辑器中保留原文供修正。`,
        },
      };
    }

    return {
      ok: true,
      scene: validated.scene,
      rawText,
      formattedJson: validated.formattedJson,
    };
  } catch (err) {
    return {
      ok: false,
      error: classifyFetchFailure(err, timeoutMs),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateSceneImageWithModel(
  config: OpenAiModelConfig,
  options: {
    prompt: string;
    mode: 'edit' | 'generate';
    baseImagePngBlob?: Blob;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<AiImageGenerateResult> {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!baseUrl || !config.model.trim() || !config.apiKey.trim()) {
    return {
      ok: false,
      error: {
        code: 'CONFIG_MISSING',
        message: '尚未配置生图模型的 Base URL、Model 或 API Key',
        hint: '请前往「设置 → Agent 接入」配置生图模型，或直接手动上传 PNG/JPG/WebP 效果图。',
      },
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let resp: Response;
    if (options.mode === 'edit' && options.baseImagePngBlob) {
      const form = new FormData();
      form.append('model', config.model.trim());
      form.append('prompt', options.prompt);
      form.append('image', options.baseImagePngBlob, 'schematic.png');
      form.append('response_format', 'b64_json');

      resp = await fetchFn(`${baseUrl}/images/edits`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: form,
      });

      if (resp.status === 404 || resp.status === 405 || resp.status === 501) {
        return {
          ok: false,
          error: {
            code: 'UNSUPPORTED_IMAGE_EDIT',
            message: `当前网关不支持 /images/edits 图生图端点（HTTP ${resp.status}）`,
            hint: '可一键降级为「纯提示词 /images/generations 文生图」或「手动上传效果图」。',
            canFallbackToTextToImage: true,
          },
        };
      }
    } else {
      resp = await fetchFn(`${baseUrl}/images/generations`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: config.model.trim(),
          prompt: options.prompt,
          n: 1,
          response_format: 'b64_json',
        }),
      });
    }

    if (resp.status === 401 || resp.status === 403) {
      return {
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: `生图模型鉴权失败（HTTP ${resp.status}），请检查 API Key。`,
        },
      };
    }

    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      return {
        ok: false,
        error: {
          code: 'HTTP_ERROR',
          message: `生图接口返回 HTTP ${resp.status}${bodyText ? `：${bodyText.slice(0, 160)}` : ''}`,
          canFallbackToTextToImage: options.mode === 'edit',
        },
      };
    }

    const payload = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = payload?.data?.[0];
    if (first?.b64_json) {
      return {
        ok: true,
        dataUrl: `data:image/png;base64,${first.b64_json}`,
        usedMode: options.mode,
      };
    }
    if (first?.url) {
      return {
        ok: true,
        dataUrl: first.url,
        usedMode: options.mode,
      };
    }
    return {
      ok: false,
      error: {
        code: 'INVALID_RESPONSE',
        message: '生图接口未返回有效图片数据（缺少 b64_json 或 url）',
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: classifyFetchFailure(err, timeoutMs),
    };
  } finally {
    clearTimeout(timer);
  }
}

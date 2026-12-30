/**
 * 远程受控 B 类（设计与仿真方案）写回辅助（ADR-0007）。
 * - 仅用于月台适配、货箱设计、智驾场景等独立自包含 JSON 方案；
 * - A 类权威主数据（车型资产 / 词表 / 公告 / 法规 / 设备名单）始终严格只读（405）。
 */

export const REMOTE_LAB_CSRF_HEADER = 'X-VPW-Client';
export const REMOTE_LAB_EXPECTED_UPDATED_AT_HEADER = 'X-VPW-Expected-Updated-At';

export type RemoteLabSyncOutcome = 'synced' | 'disabled_local' | 'offline_local';

export class RemoteLabConflictError extends Error {
  readonly serverUpdatedAt?: string;

  constructor(message: string, serverUpdatedAt?: string) {
    super(message);
    this.name = 'RemoteLabConflictError';
    this.serverUpdatedAt = serverUpdatedAt;
  }
}

export function isRemoteMobileWebMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean((window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__) &&
    !('__TAURI_INTERNALS__' in window)
  );
}

export interface RemotePutLabResult<T> {
  outcome: RemoteLabSyncOutcome;
  data?: T;
}

export async function remotePutLabJson<T>(
  relativeUrl: string,
  payload: unknown,
  options?: { expectedUpdatedAt?: string },
): Promise<RemotePutLabResult<T>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [REMOTE_LAB_CSRF_HEADER]: '1',
  };
  if (options?.expectedUpdatedAt?.trim()) {
    headers[REMOTE_LAB_EXPECTED_UPDATED_AT_HEADER] = options.expectedUpdatedAt.trim();
  }

  let res: Response;
  try {
    res = await fetch(relativeUrl, {
      method: 'PUT',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    return { outcome: 'offline_local' };
  }

  if (res.ok) {
    try {
      const data = (await res.json()) as T;
      return { outcome: 'synced', data };
    } catch {
      return { outcome: 'synced' };
    }
  }

  if (res.status === 409) {
    let msg = '桌面端已更新该方案，请刷新或另存为副本';
    let serverUpdatedAt: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; serverUpdatedAt?: string };
      if (typeof body.error === 'string' && body.error.trim()) msg = body.error;
      if (typeof body.serverUpdatedAt === 'string' && body.serverUpdatedAt.trim()) {
        serverUpdatedAt = body.serverUpdatedAt;
      }
    } catch {
      /* ignore parse failure */
    }
    throw new RemoteLabConflictError(msg, serverUpdatedAt);
  }

  if (res.status === 403) {
    return { outcome: 'disabled_local' };
  }

  return { outcome: 'offline_local' };
}

export async function remoteDeleteLabItem(relativeUrl: string): Promise<RemoteLabSyncOutcome> {
  try {
    const res = await fetch(relativeUrl, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: {
        [REMOTE_LAB_CSRF_HEADER]: '1',
      },
    });
    if (res.ok) return 'synced';
    if (res.status === 403) return 'disabled_local';
    return 'offline_local';
  } catch {
    return 'offline_local';
  }
}

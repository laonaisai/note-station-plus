import type { ServerProfile, SessionState } from '@/types/synology';

export interface ServerTabStatusLabels {
  connecting: string;
  notLoggedIn: string;
  connError: string;
}

/**
 * 构建服务器 Tab 的合并显示文本（包含名称、当前账号或连接状态）。
 */
export function formatServerTabCaption(
  profile: Pick<ServerProfile, 'alias' | 'serverUrl' | 'account'>,
  state: Pick<SessionState, 'isConnecting' | 'isLoggedIn' | 'lastError'> | undefined,
  labels: ServerTabStatusLabels
): string {
  const serverName = profile.alias || profile.serverUrl || 'Note Station';
  if (state?.isConnecting) {
    return `${serverName} · ${labels.connecting}`;
  }
  if (state?.isLoggedIn) {
    return profile.account ? `${profile.account}@${serverName}` : serverName;
  }
  if (state?.lastError) {
    return `${serverName} · ${labels.connError}`;
  }
  return `${serverName} · ${labels.notLoggedIn}`;
}

/**
 * 构建服务器 Tab 的完整悬停提示信息（包含完整账号、服务地址及详细异常原因）。
 */
export function formatServerTabTitle(
  profile: Pick<ServerProfile, 'alias' | 'serverUrl' | 'account'>,
  state: Pick<SessionState, 'isConnecting' | 'isLoggedIn' | 'lastError'> | undefined,
  labels: ServerTabStatusLabels
): string {
  const serverName = profile.alias || profile.serverUrl || 'Note Station';
  const identity = profile.account ? `${profile.account}@${serverName}` : serverName;
  const endpoint = profile.alias && profile.serverUrl ? ` (${profile.serverUrl})` : '';

  if (state?.isConnecting) {
    return `${identity}${endpoint} - ${labels.connecting}`;
  }
  if (state?.isLoggedIn) {
    return `${identity}${endpoint}`;
  }
  if (state?.lastError) {
    return `${identity}${endpoint} - ${labels.connError}: ${state.lastError}`;
  }
  return `${identity}${endpoint} - ${labels.notLoggedIn}`;
}

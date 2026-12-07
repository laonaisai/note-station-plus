import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useSessionStore } from '@/stores/sessionStore';
import { ConfigManager } from '@/services/configManager';
import { SynologyApiClient } from '@/api/SynologyApiClient';
import { ServerProfile } from '@/types/synology';

// Mock localStorage for Node test environment
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    }
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true
});

describe('SessionStore: Multi-server management, concurrency, and auto-retry', () => {
  const profile1: ServerProfile = {
    id: 'server-1',
    alias: '服务1 (家庭NAS)',
    serverUrl: 'http://172.28.10.180:5000',
    account: 'user1',
    password: 'password1',
    createdAt: 1000
  };

  const profile2: ServerProfile = {
    id: 'server-2',
    alias: '服务2 (公司群晖)',
    serverUrl: 'http://172.28.10.182:5000',
    account: 'user2',
    password: 'password2',
    createdAt: 2000
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. 并发调用 loginServer 时应自动防重，共享同一个正在执行的 Promise', async () => {
    const store = useSessionStore();
    store.profiles = [profile1, profile2];

    const client = store.getClient(profile1.id)!;
    let callCount = 0;
    vi.spyOn(client, 'login').mockImplementation(async () => {
      callCount++;
      await new Promise(resolve => setTimeout(resolve, 50));
      return 'sid_test_123';
    });

    // 同时触发两次甚至多次针对同一服务的登录
    const [res1, res2, res3] = await Promise.all([
      store.loginServer(profile1.id),
      store.loginServer(profile1.id),
      store.loginServer(profile1.id)
    ]);

    expect(res1).toBe(true);
    expect(res2).toBe(true);
    expect(res3).toBe(true);
    // 实际仅发起了一次网络请求
    expect(callCount).toBe(1);
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
    expect(store.sessionStates[profile1.id].sid).toBe('sid_test_123');
  });

  it('2. ensureConnected: 已登录服务直接返回 true，未登录服务触发登录', async () => {
    const store = useSessionStore();
    store.profiles = [profile1, profile2];

    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      sid: 'sid_already_logged_in',
      isLoggedIn: true,
      isConnecting: false
    };

    const client1 = store.getClient(profile1.id)!;
    const loginSpy1 = vi.spyOn(client1, 'login');

    const ok1 = await store.ensureConnected(profile1.id);
    expect(ok1).toBe(true);
    expect(loginSpy1).not.toHaveBeenCalled();

    const client2 = store.getClient(profile2.id)!;
    const loginSpy2 = vi.spyOn(client2, 'login').mockResolvedValue('sid_p2');

    const ok2 = await store.ensureConnected(profile2.id);
    expect(ok2).toBe(true);
    expect(loginSpy2).toHaveBeenCalledTimes(1);
    expect(store.sessionStates[profile2.id].isLoggedIn).toBe(true);
  });

  it('3. loginServer 在网络瞬断或休眠唤醒失败时能自动重试', async () => {
    const store = useSessionStore();
    store.profiles = [profile1];

    const client = store.getClient(profile1.id)!;
    let attempts = 0;

    vi.spyOn(client, 'login').mockImplementation(async () => {
      attempts++;
      if (attempts < 2) {
        throw new Error('connect ETIMEDOUT 172.28.10.180:5000');
      }
      return 'sid_retry_success';
    });

    const success = await store.loginServer(profile1.id);
    expect(success).toBe(true);
    expect(attempts).toBe(2);
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
  });

  it('4. loginServer 遇到明确密码错误或鉴权失败时不进行无意义重试', async () => {
    const store = useSessionStore();
    store.profiles = [profile1];

    const client = store.getClient(profile1.id)!;
    let attempts = 0;

    vi.spyOn(client, 'login').mockImplementation(async () => {
      attempts++;
      throw new Error('用户名或密码错误');
    });

    const success = await store.loginServer(profile1.id);
    expect(success).toBe(false);
    expect(attempts).toBe(1); // 立即终止，保护群晖不被触发防暴力破解锁定
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(false);
    expect(store.sessionStates[profile1.id].lastError).toContain('用户名或密码错误');
  });

  it('5. store.init 能优先连接主服务并在后台静默预连接其他服务', async () => {
    ConfigManager.saveProfiles([profile1, profile2]);
    ConfigManager.setActiveProfileId(profile1.id);

    const store = useSessionStore();
    const loginCalls: string[] = [];
    vi.spyOn(SynologyApiClient.prototype, 'login').mockImplementation(async function (this: any) {
      loginCalls.push(this.profile.id);
      return `sid_${this.profile.id}`;
    });

    await store.init();

    expect(store.activeProfileId).toBe(profile1.id);
    expect(loginCalls).toContain(profile1.id);

    // 等待微任务/异步任务使后台预连接完成
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(loginCalls).toContain(profile2.id);
    expect(store.sessionStates[profile2.id].isLoggedIn).toBe(true);
  });

  it('6. setActiveProfile 点击当前已断开的服务应尝试重新连接', async () => {
    const store = useSessionStore();
    store.profiles = [profile1];
    store.activeProfileId = profile1.id;
    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      isLoggedIn: false,
      isConnecting: false,
      lastError: '网络中断'
    };

    const client = store.getClient(profile1.id)!;
    const loginSpy = vi.spyOn(client, 'login').mockResolvedValue('sid_reconnected');

    await store.setActiveProfile(profile1.id);

    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
  });

  it('7. checkConnections 检测到已登录服务器断网或超时时，及时将状态置为断开以更新状态圆点', async () => {
    const store = useSessionStore();
    store.profiles = [profile1, profile2];

    const client1 = store.getClient(profile1.id)!;
    const client2 = store.getClient(profile2.id)!;

    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      sid: 'sid_1',
      isLoggedIn: true,
      isConnecting: false
    };
    store.sessionStates[profile2.id] = {
      serverId: profile2.id,
      sid: 'sid_2',
      isLoggedIn: true,
      isConnecting: false
    };

    vi.spyOn(client1, 'checkSession').mockResolvedValue({ valid: true });
    vi.spyOn(client2, 'checkSession').mockResolvedValue({
      valid: false,
      sessionExpired: false,
      error: 'timeout of 8000ms exceeded'
    });

    await store.checkConnections();

    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
    expect(store.sessionStates[profile2.id].isLoggedIn).toBe(false);
    expect(store.sessionStates[profile2.id].lastError).toContain('timeout');
  });

  it('8. checkConnections 检测到会话过期时自动静默重登刷新凭据', async () => {
    const store = useSessionStore();
    store.profiles = [profile1];

    const client1 = store.getClient(profile1.id)!;
    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      sid: 'sid_old',
      isLoggedIn: true,
      isConnecting: false
    };

    vi.spyOn(client1, 'checkSession').mockResolvedValue({
      valid: false,
      sessionExpired: true,
      error: '登录凭证已失效，请重新登录'
    });
    const loginSpy = vi.spyOn(client1, 'login').mockResolvedValue('sid_refreshed');

    await store.checkConnections();

    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
    expect(store.sessionStates[profile1.id].sid).toBe('sid_refreshed');
  });

  it('9. checkConnections 检测到离线服务恢复可达时自动重连，并跳过密码错误服务', async () => {
    const store = useSessionStore();
    store.profiles = [profile1, profile2];

    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      isLoggedIn: false,
      isConnecting: false,
      lastError: 'connect ECONNREFUSED'
    };
    store.sessionStates[profile2.id] = {
      serverId: profile2.id,
      isLoggedIn: false,
      isConnecting: false,
      lastError: '用户名或密码错误'
    };

    const client1 = store.getClient(profile1.id)!;
    const client2 = store.getClient(profile2.id)!;

    vi.spyOn(client1, 'pingServer').mockResolvedValue(true);
    const loginSpy1 = vi.spyOn(client1, 'login').mockResolvedValue('sid_recovered');
    const pingSpy2 = vi.spyOn(client2, 'pingServer');
    const loginSpy2 = vi.spyOn(client2, 'login');

    await store.checkConnections();

    expect(loginSpy1).toHaveBeenCalledTimes(1);
    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(true);
    expect(pingSpy2).not.toHaveBeenCalled();
    expect(loginSpy2).not.toHaveBeenCalled();
  });

  it('10. startHealthCheck / stopHealthCheck 能够按周期触发健康检测并在停止后清理定时器', async () => {
    vi.useFakeTimers();
    try {
      const store = useSessionStore();
      store.profiles = [profile1];
      store.sessionStates[profile1.id] = {
        serverId: profile1.id,
        sid: 'sid_1',
        isLoggedIn: true,
        isConnecting: false
      };

      const client1 = store.getClient(profile1.id)!;
      const checkSpy = vi.spyOn(client1, 'checkSession').mockResolvedValue({ valid: true });

      store.startHealthCheck(15000);
      await vi.advanceTimersByTimeAsync(15000);
      expect(checkSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(15000);
      expect(checkSpy).toHaveBeenCalledTimes(2);

      store.stopHealthCheck();
      await vi.advanceTimersByTimeAsync(30000);
      expect(checkSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('11. markNetworkOffline 立即将在线会话标记为离线断开', () => {
    const store = useSessionStore();
    store.profiles = [profile1, profile2];
    store.sessionStates[profile1.id] = {
      serverId: profile1.id,
      sid: 'sid_1',
      isLoggedIn: true,
      isConnecting: false
    };
    store.sessionStates[profile2.id] = {
      serverId: profile2.id,
      isLoggedIn: false,
      isConnecting: false,
      lastError: '原异常'
    };

    store.markNetworkOffline();

    expect(store.sessionStates[profile1.id].isLoggedIn).toBe(false);
    expect(store.sessionStates[profile1.id].lastError).toBe('网络已断开');
    expect(store.sessionStates[profile2.id].lastError).toBe('原异常');
  });
});

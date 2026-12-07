import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { formatServerTabCaption, formatServerTabTitle } from '@/utils/serverTabCaption';

const labels = {
  connecting: '正在连接...',
  notLoggedIn: '未登录',
  connError: '连接异常'
};

describe('TabBar: 服务器 Tab 合并信息展示与重连按钮布局测试', () => {
  it('1. formatServerTabCaption 在已登录时将账号与服务器别名合并为 account@alias', () => {
    const caption = formatServerTabCaption(
      { alias: '家里NAS', serverUrl: 'https://home.nas:5001', account: 'lianggb' },
      { isConnecting: false, isLoggedIn: true },
      labels
    );
    expect(caption).toBe('lianggb@家里NAS');
  });

  it('2. formatServerTabCaption 在正在连接、连接异常及未登录状态时显示服务器名与状态', () => {
    const profile = { alias: '办公NAS', serverUrl: 'https://work.nas:5001', account: 'admin' };

    expect(
      formatServerTabCaption(profile, { isConnecting: true, isLoggedIn: false }, labels)
    ).toBe('办公NAS · 正在连接...');

    expect(
      formatServerTabCaption(
        profile,
        { isConnecting: false, isLoggedIn: false, lastError: '请求超时' },
        labels
      )
    ).toBe('办公NAS · 连接异常');

    expect(
      formatServerTabCaption(profile, { isConnecting: false, isLoggedIn: false }, labels)
    ).toBe('办公NAS · 未登录');

    expect(formatServerTabCaption(profile, undefined, labels)).toBe('办公NAS · 未登录');
  });

  it('3. formatServerTabCaption 在别名或账号为空时具备合理回退', () => {
    expect(
      formatServerTabCaption(
        { alias: '', serverUrl: 'https://192.168.1.180:5001', account: 'user' },
        { isConnecting: false, isLoggedIn: true },
        labels
      )
    ).toBe('user@https://192.168.1.180:5001');

    expect(
      formatServerTabCaption(
        { alias: '主力NAS', serverUrl: 'https://192.168.1.180:5001', account: '' },
        { isConnecting: false, isLoggedIn: true },
        labels
      )
    ).toBe('主力NAS');
  });

  it('4. formatServerTabTitle 在悬停提示中保留完整账号、服务地址与详细异常', () => {
    const profile = { alias: '办公NAS', serverUrl: 'https://work.nas:5001', account: 'admin' };

    expect(
      formatServerTabTitle(profile, { isConnecting: false, isLoggedIn: true }, labels)
    ).toBe('admin@办公NAS (https://work.nas:5001)');

    expect(
      formatServerTabTitle(
        profile,
        { isConnecting: false, isLoggedIn: false, lastError: 'ETIMEDOUT' },
        labels
      )
    ).toBe('admin@办公NAS (https://work.nas:5001) - 连接异常: ETIMEDOUT');
  });

  it('5. TabBar.vue 已移除右侧独立状态 label 与重连按钮，并将其整合到对应服务器 Tab 中', () => {
    const tabBarPath = path.resolve(__dirname, '../../src/components/TabBar.vue');
    const content = fs.readFileSync(tabBarPath, 'utf-8');

    expect(content).not.toContain('currentStatusText');
    expect(content).not.toContain('reconnectActive');
    expect(content).toContain('getTabCaption(profile)');
    expect(content).toContain('getTabTitle(profile)');
    expect(content).toContain('reconnectProfile(profile.id)');
  });
});

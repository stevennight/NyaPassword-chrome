import { describe, expect, it } from 'vitest';
import {
  addBoundUrl,
  canBindSite,
  canManualFill,
  defaultBindMatch,
  isSecureWebOrigin,
  parseBindMatch,
  sameSiteFrames,
  supportsDomainBind,
  webOrigin,
} from './bind';

describe('bind match helpers', () => {
  it('validates bind match modes strictly', () => {
    expect(parseBindMatch('domain')).toBe('domain');
    expect(parseBindMatch('host')).toBe('host');
    expect(parseBindMatch('regex')).toBeNull();
    expect(parseBindMatch('')).toBeNull();
    expect(parseBindMatch(undefined)).toBeNull();
  });

  it('extracts normalized http(s) origins only', () => {
    expect(webOrigin('https://Sub.Example.com:8443/login?a=1')).toBe('https://sub.example.com:8443');
    expect(webOrigin('http://127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080');
    expect(webOrigin('chrome://extensions')).toBeNull();
    expect(webOrigin('file:///tmp/a.html')).toBeNull();
    expect(webOrigin('not a url')).toBeNull();
  });

  it('detects secure web origins', () => {
    expect(isSecureWebOrigin('https://example.com')).toBe(true);
    expect(isSecureWebOrigin('http://localhost:3000')).toBe(true);
    expect(isSecureWebOrigin('http://127.0.0.1:8080')).toBe(true);
    expect(isSecureWebOrigin('http://[::1]:8080')).toBe(true);
    expect(isSecureWebOrigin('http://example.com')).toBe(false);
    expect(isSecureWebOrigin('http://192.168.1.10')).toBe(false);
  });

  it('offers domain binding only for real domains, not IPs or single-label hosts', () => {
    expect(supportsDomainBind('https://app.example.com:8443/login')).toBe(true);
    expect(supportsDomainBind('https://example.com')).toBe(true);
    expect(defaultBindMatch('https://app.example.com')).toBe('domain');

    expect(supportsDomainBind('http://localhost:3000')).toBe(false);
    expect(supportsDomainBind('http://nas/login')).toBe(false);
    expect(supportsDomainBind('http://192.168.1.1:8080')).toBe(false);
    expect(supportsDomainBind('http://[::1]:8080')).toBe(false);
    expect(defaultBindMatch('http://192.168.1.1:8080')).toBe('host');
  });
});

describe('eligibility checks', () => {
  it('allows manual fill only for active login items', () => {
    expect(canManualFill({ template: 'login', deleted: false })).toBe(true);
    expect(canManualFill({ template: 'login', deleted: true })).toBe(false);
    expect(canManualFill({ template: 'credit_card', deleted: false })).toBe(false);
    expect(canManualFill({ template: 'note', deleted: false })).toBe(false);
  });

  it('refuses binding for read-only, deleted, or non-login items', () => {
    expect(canBindSite({ template: 'login', deleted: false, read_only: false })).toBe(true);
    expect(canBindSite({ template: 'login', deleted: false, read_only: true })).toBe(false);
    expect(canBindSite({ template: 'login', deleted: true, read_only: false })).toBe(false);
    expect(canBindSite({ template: 'identity', deleted: false, read_only: false })).toBe(false);
  });
});

describe('addBoundUrl', () => {
  it('appends a normalized origin with the chosen match mode', () => {
    const res = addBoundUrl([], 'https://Auth.Example.com:8443/signin', 'host', () => 'u_1');
    expect(res.added).toBe(true);
    expect(res.urls).toEqual([{ id: 'u_1', url: 'https://auth.example.com:8443', match: 'host' }]);
  });

  it('deduplicates identical origin and match mode', () => {
    const existing = [{ id: 'u_0', url: 'https://Example.COM/login', match: 'domain' }];
    const res = addBoundUrl(existing, 'https://example.com/other', 'domain', () => 'u_1');
    expect(res.added).toBe(false);
    expect(res.urls).toEqual(existing);
  });

  it('allows adding a different match mode or port for the same host', () => {
    const existing = [{ id: 'u_0', url: 'https://app.example.com', match: 'host' }];
    const byDomain = addBoundUrl(existing, 'https://app.example.com/login', 'domain', () => 'u_1');
    expect(byDomain.added).toBe(true);
    expect(byDomain.urls).toHaveLength(2);

    const otherPort = addBoundUrl(existing, 'https://app.example.com:8443/login', 'host', () => 'u_2');
    expect(otherPort.added).toBe(true);
    expect(otherPort.urls[1]).toEqual({ id: 'u_2', url: 'https://app.example.com:8443', match: 'host' });
  });

  it('rejects non-web URLs', () => {
    expect(() => addBoundUrl([], 'chrome://settings', 'domain', () => 'u_1')).toThrow();
  });
});

describe('sameSiteFrames', () => {
  const siteOf = (u: string) => new URL(u).hostname.split('.').slice(-2).join('.');

  it('selects only web frames on the same site as the tab', () => {
    const frames = [
      { frameId: 0, url: 'https://www.example.com/login' },
      { frameId: 1, url: 'https://auth.example.com/box' },
      { frameId: 2, url: 'https://ads.thirdparty.net/frame' },
      { frameId: 3, url: 'about:blank' },
    ];
    expect(sameSiteFrames(frames, 'https://www.example.com/login', siteOf)).toEqual([0, 1]);
  });

  it('returns empty for non-web tabs', () => {
    expect(sameSiteFrames([{ frameId: 0, url: 'chrome://newtab' }], 'chrome://newtab', siteOf)).toEqual([]);
  });
});

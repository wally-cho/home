import { afterEach, describe, expect, it, vi } from 'vitest';
import { googleRedirectUri, siteUrl } from '@/lib/google';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('siteUrl', () => {
  it('builds the public https URL from AUTH_URL, not from the request', () => {
    vi.stubEnv('AUTH_URL', 'https://home.example.test');
    expect(siteUrl('/schedule/settings')).toBe('https://home.example.test/schedule/settings');
  });

  it('throws when AUTH_URL is missing', () => {
    vi.stubEnv('AUTH_URL', '');
    expect(() => siteUrl('/x')).toThrow('AUTH_URL');
  });

  it('gives the Google callback path for the redirect URI', () => {
    vi.stubEnv('AUTH_URL', 'https://home.example.test');
    expect(googleRedirectUri()).toBe('https://home.example.test/api/calendar/google/callback');
  });
});

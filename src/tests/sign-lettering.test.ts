import { describe, expect, it } from 'vitest';
import { signLetteringClass } from '../components/common/signLettering';

describe('sign lettering', () => {
  it('keeps a name in one typeface', () => {
    expect(signLetteringClass('노르웨이')).toBeUndefined();
    expect(signLetteringClass('Sao Paulo')).toBeUndefined();
    expect(signLetteringClass('São Paulo')).toBe('is-plain-lettering');
    expect(signLetteringClass('헌꽌현')).toBe('is-plain-lettering');
    expect(signLetteringClass('Sơn La')).toBe('is-plain-lettering');
    expect(signLetteringClass('広島市')).toBe('is-plain-lettering');
  });
});

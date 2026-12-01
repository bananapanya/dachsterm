import { describe, expect, it } from 'vitest';
import { permissionNotice } from './osPermission';

describe('permissionNotice', () => {
  it('says nothing while notifications can show or the OS was not read', () => {
    expect(permissionNotice('allowed', false)).toBeNull();
    expect(permissionNotice('unknown', false)).toBeNull();
  });

  it('sends a refusal to the OS settings, since asking again does nothing after one', () => {
    expect(permissionNotice('denied', false)?.action?.kind).toBe('settings');
  });

  it('offers to ask before an answer, and says where the question went while asking', () => {
    expect(permissionNotice('notAsked', false)?.action).toEqual({
      kind: 'request',
      label: '알림 허용 요청',
    });
    const asking = permissionNotice('notAsked', true);
    expect(asking?.action).toBeNull();
    expect(asking?.text).toContain('알림 센터');
  });
});

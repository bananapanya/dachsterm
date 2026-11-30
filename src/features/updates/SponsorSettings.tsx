import { useState } from 'react';
import { SettingGroup } from '../../components/SettingRows';
import { call, desktop, errorText } from '../../lib/ipc';

export const sponsorUrl = 'https://github.com/sponsors/splatoon-git';

/** Settings → 업데이트: where to support development. Nothing in the app depends on it. */
export function SponsorSettings() {
  const [error, setError] = useState('');
  const open = () => {
    setError('');
    void call('url_open', { url: sponsorUrl }).catch((e) => setError(errorText(e)));
  };
  return (
    <SettingGroup
      title="후원"
      note="DachsTerm은 무료입니다. 후원 여부와 관계없이 모든 기능을 똑같이 쓸 수 있습니다."
    >
      {/* Not a SettingRow: its <label> would rename the button to the row label. */}
      <div className="form-actions">
        <button type="button" disabled={!desktop} onClick={open}>
          후원 페이지 열기
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </SettingGroup>
  );
}

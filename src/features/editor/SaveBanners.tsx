import { richText, tr } from '../../lib/i18n';
import type { useFileSave } from './fileSave';

/** What a tab that edits a file says about its line breaks and its last save. */
export function SaveBanners({
  saving,
  mixedLineBreaks,
}: {
  saving: ReturnType<typeof useFileSave>;
  mixedLineBreaks: boolean;
}) {
  return (
    <>
      {mixedLineBreaks && (
        <p className="file-tab-banner" role="status">
          {tr('editor.saveBanners.mixedLineEndingsWillBe')}
        </p>
      )}
      {saving.saving && (
        <p className="file-tab-banner" role="status">
          {tr('editor.saveBanners.saving')}
        </p>
      )}
      {saving.error && (
        <p className="file-tab-banner" role="alert">
          {richText('editor.saveBanners.failedToSave', { error: saving.error })}
        </p>
      )}
      {saving.notice && (
        <p className="file-tab-banner" role="status">
          {saving.notice}
        </p>
      )}
    </>
  );
}

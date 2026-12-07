import { useSyncExternalStore } from 'react';
import { useTranslation } from '../../lib/i18n';
import { getCurrentTheme, subscribeTheme } from '../../themes/store';
import {
  editorFontSizes,
  getEditorView,
  setEditorView,
  subscribeEditorView,
} from '../editor/editorView';
import { apiEditorFontSize } from './ApiEditors';
import './editorFontSize.css';

export function EditorFontSize() {
  const t = useTranslation();
  const { fontSize } = useSyncExternalStore(subscribeEditorView, getEditorView);
  const theme = useSyncExternalStore(subscribeTheme, getCurrentTheme);
  const defaultSize = Number.parseFloat(theme.foundations.font[apiEditorFontSize]);
  return (
    <label className="api-editor-font-size" title={t('api.request.fontSize')}>
      <span>{t('api.request.fontSize')}</span>
      <select
        aria-label={t('api.request.fontSize')}
        value={fontSize ?? ''}
        onChange={(e) =>
          setEditorView({ fontSize: e.target.value ? Number(e.target.value) : null })
        }
      >
        <option value="">{t('api.request.defaultFont', { size: defaultSize })}</option>
        {editorFontSizes.map((size) => (
          <option key={size} value={size}>
            {size} px
          </option>
        ))}
      </select>
    </label>
  );
}

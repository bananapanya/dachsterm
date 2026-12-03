import type { Dispatch, SetStateAction } from 'react';
import { tr } from '../../lib/i18n';
export function ArchiveFields({
  operation,
  value,
  setValue,
  archiveFormat,
  setArchiveFormat,
  archiveEncoding,
  setArchiveEncoding,
  archiveLimit,
  setArchiveLimit,
}: {
  operation: 'compress' | 'extract';
  value: string;
  setValue: Dispatch<SetStateAction<string>>;
  archiveFormat: string;
  setArchiveFormat: (v: string) => void;
  archiveEncoding: string;
  setArchiveEncoding: (v: string) => void;
  archiveLimit: number;
  setArchiveLimit: (v: number) => void;
}) {
  return (
    <>
      <label>
        {operation === 'compress'
          ? tr('sftp.filePanel.pathForNewCompressedFile')
          : tr('sftp.filePanel.pathForNewExtractionFolder')}
        <input required value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
      {operation === 'compress' ? (
        <label>
          {tr('sftp.filePanel.compressionFormat')}
          <select
            value={archiveFormat}
            onChange={(e) => {
              setArchiveFormat(e.target.value);
              setValue((v) => v.replace(/\.(zip|tar\.gz|tar)$/, '') + '.' + e.target.value);
            }}
          >
            <option value="zip">{tr('sftp.filePanel.zipFilenameUtf8')}</option>
            <option value="tar">TAR</option>
            <option value="tar.gz">TAR.GZ</option>
          </select>
        </label>
      ) : (
        <label>
          {tr('sftp.filePanel.zipFilenameEncoding')}
          <select value={archiveEncoding} onChange={(e) => setArchiveEncoding(e.target.value)}>
            <option value="auto">{tr('sftp.filePanel.autoUtf8FlagCp437')}</option>
            <option value="cp949">{tr('sftp.filePanel.cp949Korean')}</option>
            <option value="cp932">{tr('sftp.filePanel.cp932Japanese')}</option>
            <option value="gbk">{tr('sftp.filePanel.gbkSimplifiedChinese')}</option>
            <option value="big5">{tr('sftp.filePanel.big5TraditionalChinese')}</option>
            <option value="cp437">CP437</option>
          </select>
        </label>
      )}
      <label>
        {tr('sftp.filePanel.originalDecompressedFileSizeLimit')}
        <input
          type="number"
          min={1}
          max={16384}
          required
          value={archiveLimit}
          onChange={(e) => setArchiveLimit(Number(e.target.value))}
        />
      </label>
      <p className="field-help">{tr('sftp.filePanel.usesServersPython3And')}</p>
    </>
  );
}

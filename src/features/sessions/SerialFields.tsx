import { tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, desktop, errorText, type Profile, type SerialSettings } from '../../lib/ipc';
import { defaultSerial } from './protocol';

type PortInfo = { name: string; description: string | null };

/** Speeds consoles commonly use. Another speed can still be typed. */
const speeds = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

/**
 * A serial session's device and line settings (CG.5). The list shows what this PC has now; a
 * name from another PC or an unlisted device can be typed.
 */
export function SerialFields({
  profile,
  change,
}: {
  profile: Profile;
  change: (update: (p: Profile) => Profile) => void;
}) {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [note, setNote] = useState('');
  const settings = profile.serial ?? defaultSerial;
  const set = (patch: Partial<SerialSettings>) =>
    change((p) => ({ ...p, serial: { ...(p.serial ?? defaultSerial), ...patch } }));
  const load = () => {
    if (!desktop) return;
    call<PortInfo[]>('serial_ports')
      .then((list) => {
        setPorts(list);
        setNote(list.length ? '' : tr('sessions.serialFields.noConnectedSerialDeviceFound'));
      })
      .catch((e) => setNote(errorText(e)));
  };
  useEffect(load, []);
  return (
    <>
      <label className="wide">
        {tr('sessions.serialFields.device')}
        <span className="serial-device">
          <input
            required
            list="serial-ports"
            spellCheck={false}
            maxLength={140}
            placeholder={tr('sessions.serialFields.com3OrDevCuUsbserial')}
            value={profile.host}
            onChange={(e) => change((p) => ({ ...p, host: e.target.value.trim() }))}
          />
          <button type="button" onClick={load}>
            {tr('sessions.serialFields.findAgain')}
          </button>
        </span>
        <datalist id="serial-ports">
          {ports.map((p) => (
            <option key={p.name} value={p.name}>
              {p.description ?? ''}
            </option>
          ))}
        </datalist>
        {note && <small>{note}</small>}
      </label>
      <label>
        {tr('sessions.serialFields.baudRate')}
        <input
          required
          type="number"
          list="serial-speeds"
          min={50}
          max={4000000}
          value={settings.baud}
          onChange={(e) => set({ baud: Number(e.target.value) })}
        />
        <datalist id="serial-speeds">
          {speeds.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </label>
      <label>
        {tr('sessions.serialFields.dataBits')}
        <select
          value={settings.dataBits}
          onChange={(e) => set({ dataBits: Number(e.target.value) as SerialSettings['dataBits'] })}
        >
          {[8, 7, 6, 5].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        {tr('sessions.serialFields.parity')}
        <select
          value={settings.parity}
          onChange={(e) => set({ parity: e.target.value as SerialSettings['parity'] })}
        >
          <option value="none">{tr('common.none')}</option>
          <option value="even">{tr('sessions.serialFields.even')}</option>
          <option value="odd">{tr('sessions.serialFields.odd')}</option>
        </select>
      </label>
      <label>
        {tr('sessions.serialFields.stopBits')}
        <select
          value={settings.stopBits}
          onChange={(e) => set({ stopBits: Number(e.target.value) as SerialSettings['stopBits'] })}
        >
          <option>1</option>
          <option>2</option>
        </select>
      </label>
      <label className="wide">
        {tr('sessions.serialFields.flowControl')}
        <select
          value={settings.flow}
          onChange={(e) => set({ flow: e.target.value as SerialSettings['flow'] })}
        >
          <option value="none">{tr('common.none')}</option>
          <option value="software">{tr('sessions.serialFields.softwareXonXoff')}</option>
          <option value="hardware">{tr('sessions.serialFields.hardwareRtsCts')}</option>
        </select>
      </label>
    </>
  );
}

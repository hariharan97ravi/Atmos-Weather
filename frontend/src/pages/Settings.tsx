/** Units, motion level and pausing, plus credits and the privacy note. Changes save as they are made. */
import { useEffect, useId, useRef } from 'react';
import { Credits } from '../components/Credits';
import type { MotionSetting, Settings as SettingsValue, UnitsSetting } from '../lib/settings';
import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import './settings.css';

interface Props {
  settings: SettingsValue;
  onChange: (patch: Partial<SettingsValue>) => void;
  /** What "auto" currently means on this device. */
  autoUnits: UnitSystem;
  autoTier: Tier;
  reducedMotion: boolean;
  onClose: () => void;
}

interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

function Choice<T extends string>({
  legend,
  name,
  options,
  value,
  onPick,
  note,
}: {
  legend: string;
  name: string;
  options: Option<T>[];
  value: T;
  onPick: (value: T) => void;
  note?: string;
}) {
  const noteId = useId();
  return (
    <fieldset className="atm-choice" aria-describedby={note ? noteId : undefined}>
      <legend>{legend}</legend>
      <div className="atm-choice-options">
        {options.map((option) => (
          <label key={option.value} className="atm-choice-option">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onPick(option.value)}
            />
            <span>
              {option.label}
              {option.hint && <span className="atm-choice-hint"> {option.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      {note && (
        <p id={noteId} className="atm-settings-note">
          {note}
        </p>
      )}
    </fieldset>
  );
}

const NAMES: Record<Tier | UnitSystem, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  metric: 'Metric',
  imperial: 'Imperial',
};

export function Settings({ settings, onChange, autoUnits, autoTier, reducedMotion, onClose }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);

  const units: Option<UnitsSetting>[] = [
    { value: 'auto', label: 'Automatic', hint: `(${NAMES[autoUnits]})` },
    { value: 'metric', label: 'Metric', hint: '°C, km/h, mm' },
    { value: 'imperial', label: 'Imperial', hint: '°F, mph, in' },
  ];
  const motion: Option<MotionSetting>[] = [
    { value: 'auto', label: 'Automatic', hint: `(${NAMES[autoTier]})` },
    { value: 'high', label: 'High', hint: 'Full scenes and parallax' },
    { value: 'medium', label: 'Medium', hint: 'Lighter effects' },
    { value: 'low', label: 'Low', hint: 'Still scenes, saves battery' },
  ];

  return (
    <div className="atm-settings">
      <div className="atm-settings-inner">
        <div className="atm-settings-head">
          <h1 ref={headingRef} tabIndex={-1}>
            Settings
          </h1>
          <button type="button" className="atm-settings-done" onClick={onClose}>
            Done
          </button>
        </div>
        <Choice
          legend="Units"
          name="units"
          options={units}
          value={settings.units}
          onPick={(value) => onChange({ units: value })}
        />
        <Choice
          legend="Motion"
          name="motion"
          options={motion}
          value={settings.motion}
          onPick={(value) => onChange({ motion: value })}
          note={reducedMotion ? 'Your device asks for reduced motion, so Atmos keeps motion low.' : undefined}
        />
        <div className="atm-choice">
          <div className="atm-choice-options">
            <label className="atm-choice-option">
              <input type="checkbox" checked={settings.paused} onChange={(event) => onChange({ paused: event.target.checked })} />
              <span>
                Pause animations
                <span className="atm-choice-hint"> Art, weather and tiles hold still</span>
              </span>
            </label>
          </div>
        </div>
        <Credits />
      </div>
    </div>
  );
}

import { useSyncExternalStore } from 'react';
import { sound } from '../lib/sound';

/** 로고 옆의 효과음 켜고 끄기 버튼. 켜져 있고 소리를 낼 준비가 되면 막대가 움직입니다. */
export function SoundToggle() {
  const enabled = useSyncExternalStore(sound.subscribe, sound.isEnabled);
  const ready = useSyncExternalStore(sound.subscribe, sound.isReady);
  return (
    <button
      type="button"
      data-sound="none"
      aria-pressed={enabled}
      aria-label={enabled ? '효과음 끄기' : '효과음 켜기'}
      title={enabled ? '효과음 켜짐' : '효과음 꺼짐'}
      onClick={() => sound.setEnabled(!enabled)}
      className={`sound-control ${enabled ? 'is-on' : ''} ${enabled && ready ? 'is-live' : ''}`}
    >
      <span className="sound-bars" aria-hidden>
        <i />
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}

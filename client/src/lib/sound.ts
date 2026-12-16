// 짧은 효과음입니다. 소리 파일을 내려받지 않고 브라우저(Web Audio)에서 바로 합성합니다.
// qook-vqd의 lib/interaction-sound.ts(같은 qooklab 프로젝트)를 바탕으로, 채팅 앱에 필요한
// 소리(보내기, 답변 도착, 환승, 오류)를 더했습니다. 배경음은 없고, 무엇을 했을 때만 납니다.

export type SoundCue = 'press' | 'toggle' | 'navigate' | 'send' | 'arrive' | 'transfer' | 'error';

interface Note {
  /** 시작 주파수(Hz) */
  f: number;
  /** 끝 주파수. 없으면 살짝 내려가며 끝납니다. */
  to?: number;
  /** 시작 시각(초) */
  at: number;
  /** 길이(초) */
  dur: number;
  gain: number;
  type?: OscillatorType;
}

const CUES: Record<SoundCue, Note[]> = {
  // 버튼을 눌렀을 때: 짧고 낮은 딸깍
  press: [{ f: 480, at: 0, dur: 0.085, gain: 0.06 }],
  // 켜고 끌 때: 위로 두 음
  toggle: [
    { f: 660, at: 0, dur: 0.085, gain: 0.06 },
    { f: 880, at: 0.045, dur: 0.085, gain: 0.06 },
  ],
  // 화면을 옮길 때: 낮은 두 음
  navigate: [
    { f: 330, at: 0, dur: 0.09, gain: 0.06 },
    { f: 495, at: 0.05, dur: 0.09, gain: 0.06 },
  ],
  // 질문을 보낼 때: 위로 미끄러지는 음
  send: [{ f: 420, to: 840, at: 0, dur: 0.13, gain: 0.055 }],
  // 답변이 다 왔을 때: 부드럽게 올라가는 두 음
  arrive: [
    { f: 784, at: 0, dur: 0.14, gain: 0.045 },
    { f: 1046, at: 0.09, dur: 0.2, gain: 0.045 },
  ],
  // 다른 서비스로 갈아탄 뒤 답이 왔을 때: 한 번 내려갔다 올라오는 세 음
  transfer: [
    { f: 620, at: 0, dur: 0.09, gain: 0.05 },
    { f: 465, at: 0.08, dur: 0.09, gain: 0.05 },
    { f: 930, at: 0.17, dur: 0.2, gain: 0.045 },
  ],
  // 실패했을 때: 낮게 내려가는 두 음
  error: [
    { f: 233, at: 0, dur: 0.16, gain: 0.07, type: 'triangle' },
    { f: 174, at: 0.12, dur: 0.22, gain: 0.07, type: 'triangle' },
  ],
};

const STORAGE_KEY = 'qook.sound';

class InteractionSound {
  private context: AudioContext | null = null;
  private enabled = true;
  private ready = false;
  private readonly listeners = new Set<() => void>();

  constructor() {
    try {
      this.enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
    } catch {
      this.enabled = true;
    }
  }

  isEnabled = (): boolean => this.enabled;
  isReady = (): boolean => this.ready;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private setReady(value: boolean): void {
    if (this.ready === value) return;
    this.ready = value;
    this.emit();
  }

  /** 브라우저는 사용자가 한 번 누른 뒤에야 소리를 허락합니다. 첫 클릭이나 키 입력 때 부릅니다. */
  async unlock(): Promise<boolean> {
    if (!this.enabled || typeof window === 'undefined' || !window.AudioContext) return false;
    try {
      this.context ||= new window.AudioContext();
      if (this.context.state === 'suspended') await this.context.resume();
      this.setReady(this.context.state === 'running');
    } catch {
      this.setReady(false);
    }
    return this.ready;
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    try {
      localStorage.setItem(STORAGE_KEY, value ? 'on' : 'off');
    } catch {
      /* 저장할 수 없는 환경이면 이번에만 적용 */
    }
    if (value) {
      void this.unlock().then((ok) => ok && this.play('toggle'));
    } else {
      this.suspend();
    }
    this.emit();
  }

  play(cue: SoundCue): void {
    const ctx = this.context;
    if (!this.enabled || !ctx || ctx.state !== 'running') return;
    for (const n of CUES[cue]) {
      const start = ctx.currentTime + n.at;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type ?? 'sine';
      osc.frequency.setValueAtTime(n.f, start);
      osc.frequency.exponentialRampToValueAtTime(n.to ?? n.f * 0.72, start + n.dur);
      // 아주 짧게 올렸다가 내려서 딱딱 끊기는 잡음이 나지 않게 합니다.
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(n.gain, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(start);
      osc.stop(start + n.dur + 0.02);
    }
  }

  suspend(): void {
    void this.context?.suspend().catch(() => undefined);
    this.setReady(false);
  }
}

export const sound = new InteractionSound();

/**
 * 화면 전체에 한 번 걸어 두는 연결입니다.
 *   - 첫 클릭·키 입력 때 소리를 켤 준비를 합니다.
 *   - 버튼, 링크, 선택 상자를 누르면 'press' 소리를 냅니다.
 *     data-sound="none"인 요소는 건너뜁니다(보내기처럼 자기 소리가 따로 있는 버튼).
 *   - 다른 탭으로 가면 소리를 멈춥니다.
 */
export function attachSound(): () => void {
  const onPointerDown = (e: PointerEvent) => {
    if (e.isTrusted) void sound.unlock();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isTrusted && (e.key === 'Enter' || e.key === ' ')) void sound.unlock();
  };
  const onClick = (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target.closest('button, a[href], summary') : null;
    if (!target || target.closest('[data-sound="none"]') || (target as HTMLButtonElement).disabled) return;
    sound.play('press');
  };
  const onChange = (e: Event) => {
    if (e.target instanceof HTMLSelectElement) sound.play('toggle');
  };
  const onVisibility = () => {
    if (document.hidden) sound.suspend();
  };
  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('click', onClick);
    document.removeEventListener('change', onChange);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

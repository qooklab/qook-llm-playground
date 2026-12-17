// 말로 질문하기. 두 가지 방식을 씁니다.
//   1) 브라우저 음성 인식: 키도 사용량도 필요 없고, 말하는 동안 글자가 바로 보입니다. (크롬, 안드로이드)
//   2) 녹음해서 서버로 보내기: 브라우저 음성 인식이 없거나 실패한 기기에서 씁니다. 서버가 Groq Whisper로 글자로 바꿉니다.

import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribe } from './api';

export type VoiceState = 'idle' | 'listening' | 'transcribing';

/** 브라우저 음성 인식에서 쓰는 부분만 적은 타입 (표준 타입이 아직 TS 기본 목록에 없습니다) */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognitionCtor(): (new () => Recognition) | undefined {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** 녹음 길이 제한. 넘으면 알아서 멈추고 글자로 바꿉니다. */
const MAX_RECORD_MS = 60_000;

/** 브라우저 음성 인식이 이 기기에서 안 된다고 확인되면 true. 그 뒤로는 녹음 방식을 씁니다. */
let browserRecognitionBroken = false;

interface Options {
  /** 서버가 녹음을 글자로 바꿔 줄 수 있는지 (/api/status의 speech) */
  serverSpeech: boolean;
  /** 들은 글자. final이 false면 아직 바뀔 수 있는 중간 결과입니다. */
  onResult: (text: string, final: boolean) => void;
}

export function useVoice({ serverSpeech, onResult }: Options) {
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  /** 듣기를 멈춥니다. discard가 true면 들은 것을 버립니다 (화면을 떠날 때). */
  const stopRef = useRef<((discard?: boolean) => void) | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const recorderOk = serverSpeech && canRecord();
  const available = !!recognitionCtor() || recorderOk;

  useEffect(() => () => stopRef.current?.(true), []);

  const startRecorder = useCallback(async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('마이크를 쓸 수 없습니다. 브라우저 주소창에서 마이크 권한을 허용해 주세요.');
      return;
    }
    // 아이폰은 webm을 녹음하지 못해 mp4를 씁니다.
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const parts: Blob[] = [];
    let cancelled = false;
    const timer = window.setTimeout(() => recorder.state !== 'inactive' && recorder.stop(), MAX_RECORD_MS);
    recorder.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
    recorder.onstop = async () => {
      window.clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      stopRef.current = null;
      if (cancelled || parts.length === 0) {
        setState('idle');
        return;
      }
      setState('transcribing');
      try {
        const text = await transcribe(new Blob(parts, { type: recorder.mimeType || mimeType || 'audio/webm' }));
        if (text) onResultRef.current(text, true);
        else setError('말소리를 알아듣지 못했습니다. 조금 더 크게, 가까이에서 말해 주세요.');
      } catch (err) {
        setError(err instanceof Error ? err.message : '녹음을 글자로 바꾸지 못했습니다.');
      }
      setState('idle');
    };
    stopRef.current = (discard) => {
      cancelled = Boolean(discard);
      if (recorder.state !== 'inactive') recorder.stop();
    };
    recorder.start();
    setState('listening');
  }, []);

  const startRecognition = useCallback(() => {
    const Ctor = recognitionCtor()!;
    const rec = new Ctor();
    rec.lang = 'ko-KR';
    rec.interimResults = true;
    // 말을 멈추면 알아서 끝납니다. (안드로이드 크롬은 continuous에서 같은 말을 여러 번 돌려주는 문제가 있습니다.)
    rec.continuous = false;
    rec.onresult = (e) => {
      let text = '';
      let final = true;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (!e.results[i].isFinal) final = false;
      }
      if (text.trim()) onResultRef.current(text.trim(), final);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'audio-capture') {
        setError('마이크를 쓸 수 없습니다. 브라우저 주소창에서 마이크 권한을 허용해 주세요.');
      } else if (e.error === 'no-speech' || e.error === 'aborted') {
        /* 아무 말도 안 했거나 직접 멈춘 경우: 조용히 끝냅니다 */
      } else if (recorderOk) {
        // 이 브라우저는 음성 인식 서비스에 연결하지 못합니다. 다음부터는 녹음 방식을 씁니다.
        browserRecognitionBroken = true;
        setError('이 브라우저의 음성 인식이 동작하지 않아 녹음 방식으로 바꿨습니다. 마이크 버튼을 다시 눌러 주세요.');
      } else {
        setError('이 브라우저에서는 음성 인식을 쓸 수 없습니다.');
      }
    };
    rec.onend = () => {
      stopRef.current = null;
      setState('idle');
    };
    stopRef.current = (discard) => (discard ? rec.abort() : rec.stop());
    try {
      rec.start();
      setState('listening');
    } catch {
      setError('음성 인식을 시작하지 못했습니다. 잠시 뒤에 다시 눌러 주세요.');
    }
  }, [recorderOk]);

  const toggle = useCallback(() => {
    if (state === 'transcribing') return;
    if (state === 'listening') {
      stopRef.current?.();
      return;
    }
    setError(null);
    if (recognitionCtor() && !browserRecognitionBroken) startRecognition();
    else if (recorderOk) void startRecorder();
  }, [state, recorderOk, startRecognition, startRecorder]);

  return { available, state, error, toggle, clearError: () => setError(null) };
}

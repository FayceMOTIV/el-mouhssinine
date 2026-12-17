import { Alert } from 'react-native';
import type { ReactNativeTts } from 'react-native-tts';
import { getLanguage, translations } from '../i18n';
import { logger } from '../utils';

let engine: ReactNativeTts | undefined;
let initialized = false;
let unavailable = false;
let initializing: Promise<boolean> | undefined;
let listenersAdded = false;
let speechRequest = 0;

const showUnavailable = async () => {
  const language = await getLanguage().catch(() => 'fr' as const);
  const messages = translations[language] ?? translations.fr;
  Alert.alert(messages.voiceUnavailable, messages.voiceInstructions);
};

// Le moteur Android se connecte de façon asynchrone. Ne jamais bloquer
// l'ouverture de l'application sur un service vocal facultatif.
async function configureVoice(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const tts: ReactNativeTts = require('react-native-tts').default;
    engine = tts;
    await Promise.race([
      tts.getInitStatus(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('TTS timeout')), 8000);
      }),
    ]);
    if (!listenersAdded) {
      tts.addEventListener('tts-error', () => {
        initialized = false;
        unavailable = true;
        void showUnavailable();
      });
      listenersAdded = true;
    }

    try {
      await tts.setDefaultLanguage('ar-SA');
    } catch {
      await tts.setDefaultLanguage('ar');
    }
    await tts.setDefaultRate(0.4, false);
    await tts.setDefaultPitch(1.0);
    initialized = true;
    unavailable = false;
    return true;
  } catch (error) {
    unavailable = true;
    logger.warn('[TTS] Voix arabe indisponible', error);
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function initTTS(): Promise<boolean> {
  if (initialized) return Promise.resolve(true);
  if (!initializing) {
    initializing = configureVoice().finally(() => {
      initializing = undefined;
    });
  }
  return initializing;
}

export const speakArabic = async (text: string): Promise<void> => {
  const request = ++speechRequest;
  const ready = await initTTS();
  if (request !== speechRequest) return;
  if (!ready || !engine) {
    await showUnavailable();
    return;
  }
  try {
    await engine.stop();
    if (request === speechRequest) await engine.speak(text);
  } catch (error) {
    initialized = false;
    unavailable = true;
    logger.warn('[TTS] Lecture impossible', error);
    await showUnavailable();
  }
};

// Autoriser un premier essai avant que le moteur ait été interrogé.
export const isTtsAvailable = (): boolean => !unavailable;

export const stopSpeaking = async (): Promise<void> => {
  speechRequest++;
  if (!initialized || !engine) return;
  try {
    await engine.stop();
  } catch (error) {
    logger.warn('[TTS] Arrêt impossible', error);
  }
};

export default { speakArabic, isTtsAvailable, stopSpeaking };

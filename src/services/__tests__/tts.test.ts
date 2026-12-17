/**
 * Tests pour le service Text-to-Speech
 */

import Tts from 'react-native-tts';

describe('TTS Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('isTtsAvailable', () => {
    it('devrait retourner true', () => {
      // Utilise isolateModules car le module a un etat interne (ttsInitialized)
      jest.isolateModules(() => {
        const { isTtsAvailable } = require('../tts');
        expect(isTtsAvailable()).toBe(true);
      });
    });
  });

  describe('initTTS', () => {
    it('devrait initialiser le TTS avec la langue arabe', done => {
      jest.isolateModules(() => {
        const { initTTS } = require('../tts');
        initTTS().then((result: boolean) => {
          expect(result).toBe(true);
          expect(Tts.setDefaultLanguage).toHaveBeenCalledWith('ar-SA');
          expect(Tts.setDefaultRate).toHaveBeenCalledWith(0.4, false);
          expect(Tts.setDefaultPitch).toHaveBeenCalledWith(1.0);
          done();
        });
      });
    });
  });

  describe('speakArabic', () => {
    it('devrait parler le texte en arabe', done => {
      jest.isolateModules(() => {
        const { speakArabic } = require('../tts');
        speakArabic('بسم الله').then(() => {
          expect(Tts.stop).toHaveBeenCalled();
          expect(Tts.speak).toHaveBeenCalled();
          done();
        });
      });
    });
  });

  describe('stopSpeaking', () => {
    it('devrait arreter la lecture', done => {
      jest.isolateModules(() => {
        const { initTTS, stopSpeaking } = require('../tts');
        initTTS().then(() => {
          stopSpeaking().then(() => {
            expect(Tts.stop).toHaveBeenCalled();
            done();
          });
        });
      });
    });

    it('devrait gerer les erreurs silencieusement', done => {
      (Tts.stop as jest.Mock).mockRejectedValueOnce(new Error('No speech'));
      jest.isolateModules(() => {
        const { stopSpeaking } = require('../tts');
        stopSpeaking().then(() => {
          // Pas d'exception = succes
          done();
        });
      });
    });
  });
});

describe('Disponibilité réelle du moteur vocal', () => {
  beforeEach(() => jest.clearAllMocks());

  it('attend le moteur une seule fois, même pour deux demandes simultanées', async () => {
    await jest.isolateModulesAsync(async () => {
      const { initTTS } = require('../tts');
      expect(await Promise.all([initTTS(), initTTS()])).toEqual([true, true]);
      expect(Tts.getInitStatus).toHaveBeenCalledTimes(1);
      expect(Tts.setDefaultRate).toHaveBeenCalledTimes(1);
    });
  });

  it('ne lance pas de lecture sans moteur et permet un nouvel essai', async () => {
    await jest.isolateModulesAsync(async () => {
      const { initTTS, isTtsAvailable } = require('../tts');
      (Tts.getInitStatus as jest.Mock).mockRejectedValueOnce({
        code: 'no_engine',
      });
      expect(await initTTS()).toBe(false);
      expect(isTtsAvailable()).toBe(false);
      expect(Tts.setDefaultRate).not.toHaveBeenCalled();
      expect(await initTTS()).toBe(true);
      expect(isTtsAvailable()).toBe(true);
    });
  });

  it('utilise ar si la voix régionale est absente', async () => {
    await jest.isolateModulesAsync(async () => {
      const { initTTS } = require('../tts');
      (Tts.setDefaultLanguage as jest.Mock).mockRejectedValueOnce({
        code: 'lang_missing_data',
      });
      expect(await initTTS()).toBe(true);
      expect(Tts.setDefaultLanguage).toHaveBeenLastCalledWith('ar');
    });
  });
});

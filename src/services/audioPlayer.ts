import { AppState, Platform } from 'react-native';
import { logger } from '../utils';

let TrackPlayer: any = null;
let TrackPlayerEnums: any = {};

try {
  const mod = require('react-native-track-player');
  TrackPlayer = mod.default;
  TrackPlayerEnums = mod;
} catch (e) {
  logger.error('[AudioPlayer] Failed to load track-player:', e);
}

const { Capability, State, AppKilledPlaybackBehavior, IOSCategoryMode, IOSCategory, IOSCategoryOptions } = TrackPlayerEnums;

let isSetup = false;
let setupPromise: Promise<void> | null = null;

// Build 249 - Fix: deadlock setupPromise + iOS audio category explicite
export const setupPlayer = async (): Promise<boolean> => {
  if (!TrackPlayer) return false;
  if (isSetup) return true;

  // Partager aussi l'échec. Seul un nouvel appel doit pouvoir réessayer.
  if (setupPromise) {
    await setupPromise;
    return isSetup;
  }

  setupPromise = (async () => {
    try {
      // Vérifier si le player est déjà initialisé
      try {
        await TrackPlayer.getActiveTrackIndex();
        isSetup = true;
        logger.log('[AudioPlayer] Player déjà initialisé');
        return;
      } catch {
        // Le player n'est pas encore initialisé, continuer
      }

      // Le contrôle asynchrone ci-dessus peut se terminer après verrouillage.
      // Seul le démarrage à froid exige que l'app Android soit visible.
      if (Platform.OS === 'android' && AppState.currentState !== 'active') {
        return;
      }

      await TrackPlayer.setupPlayer({
        waitForBuffer: true,
        autoHandleInterruptions: true,
        // iOS: catégorie Playback pour que l'audio joue même en mode silencieux
        iosCategory: IOSCategory.Playback,
        iosCategoryMode: IOSCategoryMode.SpokenAudio,
        iosCategoryOptions: [
          IOSCategoryOptions.AllowAirPlay,
          IOSCategoryOptions.AllowBluetooth,
        ],
      });

      await TrackPlayer.updateOptions({
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.Stop,
          Capability.SeekTo,
          Capability.SkipToNext,
          Capability.SkipToPrevious,
        ],
        compactCapabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SkipToNext,
        ],
        android: {
          appKilledPlaybackBehavior:
            AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
        },
      });

      isSetup = true;
      logger.log('[AudioPlayer] Player configuré avec succès');
    } catch (error) {
      const err = error as Error & { code?: string };
      if (err?.code === 'android_cannot_setup_player_in_background') {
        return;
      }
      // Erreur "player already initialized" = OK
      if (err?.message?.includes('already been initialized')) {
        isSetup = true;
        logger.log('[AudioPlayer] Player était déjà initialisé');
      } else {
        logger.error('[AudioPlayer] Erreur setup:', error);
        // Ne pas throw - laisser le player dans un état non-initialisé
        // useQuranPlayer gérera isPlayerReady=false
        return;
      }
    }
  })();

  try {
    await setupPromise;
  } finally {
    // TOUJOURS nettoyer setupPromise, même en cas d'erreur
    // pour éviter un deadlock permanent
    setupPromise = null;
  }
  return isSetup;
};

export const playAudio = async (
  url: string,
  title: string,
  artist: string = 'Coran',
) => {
  if (!TrackPlayer) return;
  try {
    if (!(await setupPlayer())) return;

    // Reset et ajouter la nouvelle piste
    await TrackPlayer.reset();
    await TrackPlayer.add({
      id: 'current',
      url: url,
      title: title,
      artist: artist,
    });

    // Petit délai pour s'assurer que la piste est chargée
    await new Promise<void>(resolve => setTimeout(resolve, 100));

    await TrackPlayer.play();
    logger.log('[AudioPlayer] Lecture démarrée:', title);
  } catch (error) {
    logger.error('[AudioPlayer] Erreur playAudio:', error);
    throw error;
  }
};

export const pauseAudio = async () => {
  if (!TrackPlayer) return;
  await TrackPlayer.pause();
};

export const stopAudio = async () => {
  if (!TrackPlayer) return;
  try {
    await TrackPlayer.stop();
    await TrackPlayer.reset();
  } catch (error) {
    logger.error('Error stopping audio:', error);
  }
};

export const getIsPlaying = async () => {
  if (!TrackPlayer) return false;
  try {
    const state = await TrackPlayer.getPlaybackState();
    return state.state === State?.Playing;
  } catch {
    return false;
  }
};

/**
 * Réinitialise l'état du player pour éviter les crashs "already initialized"
 * lors du retour sur l'écran Coran après navigation.
 * Appeler dans le cleanup de useEffect du composant Coran.
 */
export const resetPlayer = async () => {
  if (!TrackPlayer) return;
  try {
    await TrackPlayer.reset();
  } catch {
    // Ignorer si le player n'est pas initialisé
  }
  // NE PAS remettre isSetup=false : TrackPlayer.reset() ne détruit pas
  // le player natif, il vide seulement la queue. Le player reste initialisé.
  // Mettre isSetup=false causerait un double setupPlayer() → crash.
};

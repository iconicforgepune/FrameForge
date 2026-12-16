import { StudioProject } from '../types/studio';
import { renderProceduralTemplate } from './canvasEngine';

const DB_NAME = 'frameforge_studio_db';
const STORE_NAME = 'projects';
const ACTIVE_KEY = 'active_project_v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToDb(project: StudioProject): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(project, ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal in private browsing contexts
  }
}

export async function loadProjectFromDb(): Promise<StudioProject | null> {
  try {
    const db = await openDb();
    const project = await new Promise<StudioProject | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
      req.onsuccess = () => resolve((req.result as StudioProject) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return project;
  } catch {
    return null;
  }
}

export function createDefaultFullVideoState(
  width = 1080,
  height = 1920,
  fps = 24,
) {
  return {
    scriptText: '',
    targetDurationSec: 30,
    aspectPreset: (width > height ? '16:9' : width === height ? '1:1' : '9:16') as '9:16' | '16:9' | '1:1',
    width,
    height,
    fps,
    styleBible: {
      characters: '',
      clothing: '',
      locations: '',
      visualStyle: 'Crisp high-contrast 2D illustrated motion art with cinematic rim lighting',
      colorPalette: ['#0B0D11', '#1E2432', '#F59E0B', '#F3F4F6'],
    },
    voiceoverTrack: null,
    bgmTrack: null,
    bgmVolume: 0.25,
    scenes: [],
  };
}

export function createStarterProject(): StudioProject {
  const width = 1080;
  const height = 1920;
  const starterFrames = renderProceduralTemplate({
    preset: 'kinetic-type',
    headline: 'FRAMEFORGE',
    subtitle: 'Create · Animate · Export',
    bgColor: '#13161E',
    accentColor: '#F59E0B',
    frameCount: 6,
    width,
    height,
  });

  return {
    id: `proj_${Date.now().toString(36)}`,
    name: 'Reels Motion Sequence',
    aspectPreset: '9:16',
    width,
    height,
    fps: 12,
    styleLock: {
      enabled: false,
      referenceFrameId: null,
      stylePrompt: 'Crisp high-contrast vector motion art, obsidian dark backdrop, warm amber highlights',
    },
    audioTrack: null,
    frames: starterFrames,
    fullVideo: createDefaultFullVideoState(width, height, 24),
    updatedAt: Date.now(),
  };
}

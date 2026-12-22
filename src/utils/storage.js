import { storageService } from '../platform/platformAdapter';

export async function getItem(key, defaultValue = null) {
  try {
    const value = storageService.getItem(key);
    return value !== null ? value : defaultValue;
  } catch {
    return defaultValue;
  }
}

export async function setItem(key, value) {
  try {
    storageService.setItem(key, String(value));
  } catch (e) {
    console.warn('Storage write failed:', e);
  }
}

export async function getJSON(key, defaultValue = []) {
  try {
    const value = storageService.getItem(key);
    return value ? JSON.parse(value) : defaultValue;
  } catch {
    return defaultValue;
  }
}

export async function setJSON(key, value) {
  try {
    if (value === null || value === undefined) {
      storageService.removeItem(key);
      return;
    }
    storageService.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Storage write failed:', e);
  }
}

export async function removeItem(key) {
  try {
    storageService.removeItem(key);
  } catch (e) {
    console.warn('Storage remove failed:', e);
  }
}

export async function getItem(key, defaultValue = null) {
  try {
    const value = window.localStorage.getItem(key);
    return value !== null ? value : defaultValue;
  } catch {
    return defaultValue;
  }
}

export async function setItem(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch (e) {
    console.warn('Storage write failed:', e);
  }
}

export async function getJSON(key, defaultValue = []) {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) : defaultValue;
  } catch {
    return defaultValue;
  }
}

export async function setJSON(key, value) {
  try {
    if (value === null || value === undefined) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn('Storage write failed:', e);
  }
}

export async function removeItem(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (e) {
    console.warn('Storage remove failed:', e);
  }
}

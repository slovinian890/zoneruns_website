/* Attack alerts from an open tab. Nothing is sent to another server: the page hears it from the database and tells the browser. */
import { store as saved } from './util.js';

const can = () => 'Notification' in window;
export const alertsOn = () => can() && Notification.permission === 'granted' && saved.get('alerts', false) === true;
/** Asks the browser only after a click on the switch. → true when alerts are on. */
export const askForAlerts = async (on) => {
  if (!on || !can()) { saved.set('alerts', false); return false; }
  const ok = (Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()) === 'granted';
  saved.set('alerts', ok);
  return ok;
};
export const tell = (title, body, onclick) => {
  if (!alertsOn() || document.visibilityState === 'visible') return;
  try { const n = new Notification(title, { body, icon: 'assets/icon-512.png', tag: 'zoneruns-attack' }); n.onclick = () => { window.focus(); onclick(); n.close(); }; } catch { /* phones only allow this from a service worker */ }
};

/**
 * Vérification des mises à jour : demande seulement à GitHub le numéro de la dernière version publiée
 * (aucune donnée personnelle n'est envoyée). Si elle est plus récente, une notification propose
 * d'ouvrir la page de téléchargement. Une fois par jour, et à la demande depuis les Paramètres.
 */
import { Notification, app, net, shell } from 'electron';
import { RELEASE, compareVersions, downloadPage, releasePage } from '../shared/release.js';

const DAY = 24 * 60 * 60 * 1000;

export async function checkForUpdate() {
  if (!RELEASE.owner) return { enabled: false };
  const res = await net.fetch(`https://api.github.com/repos/${RELEASE.owner}/${RELEASE.repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Tempik' },
  });
  if (!res.ok) throw new Error('Impossible de joindre le serveur des mises à jour.');
  const data = await res.json();
  const latest = String(data.tag_name || '').replace(/^v/i, '');
  return {
    enabled: true,
    current: app.getVersion(),
    latest,
    available: compareVersions(latest, app.getVersion()) > 0,
    url: downloadPage() || data.html_url || releasePage(),
  };
}

export function startUpdateChecks({ service }) {
  const notified = new Set();
  async function run() {
    if (!service.getState().settings.checkUpdates) return;
    try {
      const info = await checkForUpdate();
      if (!info.available || notified.has(info.latest) || !Notification.isSupported()) return;
      notified.add(info.latest);
      const n = new Notification({ title: `Tempik ${info.latest} est disponible`, body: 'Clique ici pour la télécharger. Tes données sont conservées.' });
      n.on('click', () => shell.openExternal(info.url));
      n.show();
    } catch {
      // hors ligne : on réessaiera plus tard
    }
  }
  setTimeout(run, 30 * 1000);
  setInterval(run, DAY);
}

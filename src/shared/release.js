/**
 * Où sont publiées les versions de Tempik (GitHub Releases).
 * Tant que `owner` est vide, la vérification des mises à jour est désactivée.
 */
export const RELEASE = Object.freeze({
  owner: 'marine-rle',
  repo: 'tempik',
});

export const releasePage = () => (RELEASE.owner ? `https://github.com/${RELEASE.owner}/${RELEASE.repo}/releases/latest` : '');
export const downloadPage = () => (RELEASE.owner ? `https://${RELEASE.owner.toLowerCase()}.github.io/${RELEASE.repo}/` : '');

/** Compare deux versions « 2.1.0 » / « v2.1.0 » : > 0 si a est plus récente. */
export function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}
